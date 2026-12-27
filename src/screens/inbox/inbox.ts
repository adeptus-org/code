import { Effect } from "effect"
import { Route } from "@adeptus/core"
import { Page, RouterStatus } from "@adeptus/core/web"
import { Button, codeBlock, type Held, held, notice, type Spot, TextInput } from "../../design"
import { needsYou, type ThreadSummary, Workspace } from "../../model/threads"
import { answer, type Intent } from "../parts/actions"
import { focusHere, keepFocus } from "../parts/focus"
import { refusalOf, threadField } from "../parts/forms"
import { type Answers, answersOf, heldPress, isHeld, standsIn } from "../parts/guard"
import { threadHref } from "../parts/links"
import { titleOf } from "../parts/words"

/** Tells the guard where the inbox's answers stand. */
const inboxStands = Page.ref<HTMLElement, { readonly answers: Answers; readonly list: Held }>()((scroller, { answers, list }, _, signal) => Effect.sync(() => { standsIn(list.find()!, scroller, answers, signal) }))

/** One thread that waits for the user, with the answers its agent offers. */
const InboxItem = Page.component(
  {
    uses: { status: RouterStatus },
    follows: ({ status }) => ({ run: status.form(answer) }),
  },
  ({ thread, href, intent, held, hold, answers }: {
    readonly answers: Answers
    readonly thread: ThreadSummary; readonly href: string; readonly intent: Intent<"answer">
    /** What the item asked that held back a press last. */
    readonly held: string
    readonly hold: (asks: string) => Effect.Effect<void>
  }, _services, ui, { run }) => {
    const { question, recommended, others, command } = thread.ask ?? { question: "", recommended: "Try again from where you stopped.", others: [], command: undefined }
    const mine = run._tag !== "Idle" && run.input.thread === thread.id
    const said = mine ? refusalOf(run) : ""
    // An answer starts a turn, and a thread runs one at a time.
    const busy = thread.state === "running" || (mine && run._tag === "Pending")
    const asks = `${thread.id} ${thread.turns} ${thread.askedAt} ${JSON.stringify(thread.ask)}`
    const early = !said && !busy && held === asks
    const form = (key: string, ...controls: ReadonlyArray<Page.TemplateNode>) =>
      ui.el("form", { key, method: "post", class: "answer" }, threadField(ui, thread.id), ui.el("input", { type: "hidden", name: "question", value: question }),
        ...(command === undefined ? [] : [ui.el("input", { type: "hidden", name: "command", value: command })]), ...controls)
    const button = (key: string, look: "main" | "plain", text: string, attrs = {}) => Button(ui, { id: `answer-${thread.id}-${key}`, submit: true, look, text, disabled: busy, attrs: { ...intent, ...attrs } })
    const offer = (key: string, look: "main" | "plain", text: string) =>
      form(key, ui.el("input", { type: "hidden", name: "prompt", value: text }), button(key, look, text, answers.answering(`${thread.turns} ${thread.askedAt}`)))
    return ui.el("section", { class: "plan ask", "aria-labelledby": "ask-" + thread.id, on: { click: (event: Event) => isHeld(event) ? hold(asks) : undefined } },
      ui.el("h2", { id: "ask-" + thread.id }, ui.el("a", { href }, titleOf(thread.title)), ui.el("span", { class: "plan-state" }, command !== undefined ? "Approval" : thread.ask ? "Question" : "Turn failed")),
      ui.el("p", { class: "ask-text" }, question || thread.preview || "The agent stopped with an error. Open the thread to see it."),
      ...(command === undefined ? [] : [codeBlock(ui, command)]),
      ...(thread.state === "running" ? [ui.el("p", { role: "status" }, "Still working. You can answer when this turn ends.")] : []),
      // The server can't know whether to recommend a command it held back.
      ...(command === undefined ? [ui.el("p", { class: "ask-label" }, "Recommended")] : []),
      offer("recommended", command === undefined ? "main" : "plain", recommended),
      ...others.map((text, index) => offer("other-" + index, "plain", text)),
      form("own",
        TextInput(ui, { id: "answer-" + thread.id, look: "boxed", label: (command === undefined ? "Your answer to " : "What to do instead, for ") + titleOf(thread.title), attrs: {
          name: "prompt", required: true, autocomplete: "off",
          // Nothing but the button's own words approves a command.
          placeholder: command === undefined ? "Or write your own" : "Or say what to do",
        } }),
        button("send", "plain", "Send")),
      notice(ui, early ? heldPress : said, early ? { tone: "note" } : {}),
    )
  },
)

interface InboxProps { readonly items: ReadonlyArray<ThreadSummary>; readonly intent: Intent<"answer">; readonly answers: Answers }
/** The inbox. It says of one item at most that it held back a press, until an answer is sent. */
const InboxList = Page.component({ state: ({ list }: InboxProps & { readonly list: Spot }) => ({ early: "", focus: keepFocus(list) }) }, ({ items, intent, answers }: InboxProps & { readonly list: Spot }, _services, ui) => {
  const { early, focus } = ui.state.value
  const hold = (early: string) => ui.state.set({ early, focus })
  return ui.el("div", { class: "welcome plans inbox", ref: focus.around.ref, on: { ...focus.around.on, submit: () => hold("") } },
    ui.el("h1", { ...focusHere, ref: focus.parts.ref() }, "Inbox"),
    ui.el("p", { role: "status" }, items.length ? `${items.length} ${items.length === 1 ? "thread needs" : "threads need"} you.` : "Nothing needs you right now."),
    ...items.map((thread) => InboxItem(ui, { key: thread.id, thread, href: threadHref(thread.id), intent, answers, held: early, hold })))
})

const Inbox = Page.component({ state: () => ({ answers: answersOf(), list: held() }) }, (props: Omit<InboxProps, "answers">, _services, ui) => {
  const { answers, list } = ui.state.value
  return ui.el("div", { class: "thread fresh", ref: inboxStands({ answers, list }), on: answers.on }, InboxList(ui, { ...props, answers, list: list.spot() }))
})

/** Everything that waits for the user, in one list. */
export const inboxPage = Page.define({
  path: "/inbox",
  query: () => Route.query(Workspace, {}),
  actions: { answer },
  head: () => ({ title: "Inbox · Adeptus Code" }),
  view: (page, ui) =>
    Inbox(ui, { items: needsYou(page.data.threads), intent: page.intent("answer") }),
})
