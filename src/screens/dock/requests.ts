import { Page } from "@adeptus/core/web"
import { fixable } from "../../model/groups"
import { Button, buttonLink, codeBlock, type Held, keycap, notice, Press, TextInput } from "../../design"
import type { Pane, ReadThread, SideTurn, Turn } from "../../model/turn"
import { type Ask, defaultEffort, type Limits, type Providers, type ThreadSummary } from "../../model/threads"
import { Dictation } from "../voice/voice"
import type { Addressing } from "../composer/composer"
import { modelPicker } from "../composer/models"
import { Picks, runsNext } from "../composer/picks"
import type { Intent } from "../parts/actions"
import { threadField } from "../parts/forms"
import type { Answers } from "../parts/guard"
import { stateTile, type TileKind } from "../parts/marks"
import { linked, parted, unbroken } from "../parts/words"
import { heldBy, mergeSteps, mergingOf } from "./merging"

/** The key that presses an answer. While the keys are `quiet`, no screen reader names it. */
const pressedBy = (digit: number, quiet: boolean) => ({ "data-digit": String(digit), ...(!quiet && { "aria-keyshortcuts": String(digit) }) })

/** Makes a text field the one that a pane's focus goes to. */
type Field = ReturnType<Held["ref"]>
/** The dock's last row: words of one's own. */
const ownWords = (ui: Page.TemplateUI, { id, placeholder, busy, intent, field }: { readonly field: Field; readonly id: string; readonly placeholder: string; readonly busy: boolean; readonly intent: Intent<"answer" | "reply" | "replyBeside"> }) =>
  ui.el("div", { class: "own" },
    TextInput(ui, { id, label: placeholder, look: "flat", attrs: { ref: field, name: "prompt", required: true, autocomplete: "off", placeholder } }),
    Button(ui, { id: id + "-send", submit: true, look: "text", text: "Send", busy, attrs: intent }))

/** What the dock says about its thread, beside the tile of its state. */
export const dockHead = (ui: Page.TemplateUI, kind: TileKind, title: string, about: string, ...end: ReadonlyArray<Page.TemplateNode>) =>
  ui.el("div", { class: "dock-head" }, stateTile(ui, kind),
    ui.el("div", {}, ui.el("h3", {}, title), ...(about ? [ui.el("p", {}, ...linked(ui, about))] : [])), ...end)

/** `pane` is where the commander is, if it is on screen too. */
export interface Lead { readonly thread: ThreadSummary; readonly href: Addressing["href"]; readonly pane: Pane | undefined }
export interface DockProps {
  readonly pane: Pane
  readonly thread: ReadThread
  readonly providers: Providers
  readonly limits: Limits | undefined
  readonly answer: Intent<"answer">
  readonly retry: Intent<"retry">
  readonly reply: Intent<"reply" | "replyBeside">
  readonly stop: Intent<"stop" | "stopBeside">
  /** Opens the thread's changes. */
  readonly changes: string
  /** What the empty message box says, when it isn't clear whom it writes to. */
  readonly placeholder?: string
  /** In a helper, its commander, which alone gives it instructions, and the page to write to it on,
   * about a helper or not. */
  readonly lead?: Lead | undefined
  /** The helper that the page's address names, and the page with another one. */
  readonly about: string | undefined
  readonly address: Addressing["href"]
  /** The helper open beside this thread, which leads it. */
  readonly open?: string | undefined
}

/** What the dock says of a request, beside it. */
/** What the dock says when it holds back an Enter that may belong to the message typed before it. */
export const heldEnter = "This request is new. Press Enter again to answer it."

interface Asking {
  /** The helper that the commander asks for, if it isn't its own request. */
  readonly helper: string | undefined
  /** How many more wait after this one. */
  readonly more: number
  readonly strip: ReadonlyArray<Page.TemplateNode<Dictation | Turn | SideTurn>>
  readonly busy: boolean
  readonly said: string
  /** What it says of a press that it held back. That stands above the answers: below them, it would push
   * them up under the finger that presses again. */
  readonly early: string
  readonly field: Field
  readonly answers: Answers
  /** Holds the command that the answers are about. */
  readonly shown: Field
  readonly quiet: boolean
}

/** A question, or a command that was held back, with its answers. Every control posts `answer`, which
 * names what it answers and the thread that asked. */
export const askDock = (ui: Page.TemplateUI, { pane, answer }: DockProps, thread: ThreadSummary, ask: Ask, { helper, more, strip, busy, said, early, field, answers: { answering }, shown, quiet }: Asking) => {
  const { question, recommended, others, command } = ask
  const [title, about] = parted(question)
  const waiting = more ? [ui.el("small", { class: "more" }, `${more} more ${more === 1 ? "waits" : "wait"}`)] : []
  const form = (key: string, ...controls: ReadonlyArray<Page.TemplateNode>) =>
    ui.el("form", { key, method: "post" }, threadField(ui, thread.id), ui.el("input", { type: "hidden", name: "question", value: question }),
      ui.el("input", { type: "hidden", name: "at", value: String(thread.askedAt ?? "") }),
      ...(command === undefined ? [] : [ui.el("input", { type: "hidden", name: "command", value: command })]), ...controls)
  const answers = [recommended, ...others].map((text, index) =>
{
    const key = keycap(ui, String(index + 1))
    const button = { id: `${pane}-answer-${index}`, submit: true, busy, attrs: { ...answer, ...answering(), ...pressedBy(index + 1, quiet) } }
    return form(String(index), ui.el("input", { type: "hidden", name: "prompt", value: text }), command !== undefined
      ? Button(ui, { ...button, wide: true, text: index === 0 ? "Approve" : "Don't run it", end: [key] })
      : Press(ui, { ...button, attrs: { ...button.attrs, class: index === 0 ? "option main" : "option" },
        content: [key, ui.el("span", { class: "words" }, text), ...(index === 0 ? [ui.el("small", {}, "Recommended")] : [])] }))
  })
  // Keyed by the request, so that words written for one never stand in the next one's field.
  return ui.el("section", { class: "dock", key: `ask-${thread.id}-${thread.askedAt}`, "aria-label": command === undefined ? "Question" : "Approval", ...(quiet && { "data-quiet": "" }) },
    ...strip,
    command === undefined ? dockHead(ui, "question", title, [helper && helper + " asks this.", about].filter(Boolean).join(" "), ...waiting)
      : dockHead(ui, "approval", helper ? `Run this command for ${helper}?` : "Run this command?", question, ...waiting),
    ...(command === undefined ? [] : [codeBlock(ui, unbroken(ui, command), { ref: shown })]),
    notice(ui, early, { tone: "note", class: "early" }),
    ui.el("div", { class: command === undefined ? "options" : "decide" }, ...answers),
    // Nothing failed: it only asks for one more Enter.
    notice(ui, said, said === heldEnter ? { tone: "note" } : {}),
    form("own", ownWords(ui, { id: pane + "-own-answer", placeholder: command === undefined ? "Or write your own" : "Or say what to do instead", busy, field, intent: answer })))
}

/** A turn that failed: try again, on another model if this one ran out, or say something else. */
export const FailedDock = Page.component(
  { uses: { picks: Picks }, follows: ({ picks }) => ({ picked: picks.all }) },
  ({ reason, busy, said, early, field, answers: { answering }, ...props }: DockProps & { readonly reason: string; readonly busy: boolean; readonly said: string; readonly early: string; readonly field: Field; readonly answers: Answers }, { picks }, ui, { picked }) => {
    const { pane, thread } = props
    const { model, effort } = runsNext(picked[thread.id], thread)
    const [title, about] = parted(reason)
    return ui.el("section", { class: "dock", "aria-label": "Turn failed" },
      dockHead(ui, "failed", title.replace(/\.$/, "") || "Turn failed", about),
      retryForm(ui, pane, thread),
      ui.el("form", { method: "post" },
        threadField(ui, thread.id), ui.el("input", { type: "hidden", name: "mode", value: thread.mode }),
        ui.el("input", { type: "hidden", name: "model", value: model }), ui.el("input", { type: "hidden", name: "effort", value: effort }),
        notice(ui, early, { tone: "note", class: "early" }),
        ui.el("div", { class: "dock-acts" },
          Button(ui, { id: pane + "-retry", submit: true, icon: "sync", text: "Try again", busy, attrs: { ...props.retry, ...answering(), form: pane + "-retry-form" } }),
          modelPicker(ui, {
            at: pane + "-failed-", form: pane + "-retry-form", model, effort, providers: props.providers, limits: props.limits,
            onModel: (model) => picks.pick(thread.id, { model }, thread),
            onEffort: (effort) => picks.pick(thread.id, { effort }, thread),
          })),
        notice(ui, said),
        ownWords(ui, { id: pane + "-own-reply", placeholder: "Or write your own", busy, field, intent: props.reply })))
  },
)

/** The form behind "Try again" and "Fix it and merge", whose button stands in another one's row. */
const retryForm = (ui: Page.TemplateUI, pane: Pane, thread: ThreadSummary) =>
  ui.el("form", { id: pane + "-retry-form", method: "post", hidden: true }, threadField(ui, thread.id), ui.el("input", { type: "hidden", name: "turns", value: String(thread.turns) }))

export const heldDock = (ui: Page.TemplateUI, { pane, thread, retry, reply, changes }: DockProps, busy: boolean, said: string, early: string, field: Field, { answering }: Answers) => {
  const { detail = "" } = thread.worktree ?? {}
  const { checked, about } = heldBy(thread.worktree ?? {})
  return ui.el("section", { class: "dock", key: "held", "aria-label": "Merge" },
    dockHead(ui, "held", "Not merged", about),
    ...(checked ? [mergeSteps(ui, mergingOf(thread), false)] : []),
    retryForm(ui, pane, thread),
    ui.el("form", { method: "post" },
      threadField(ui, thread.id),
      ...(["mode", "model", "effort"] as const).map((name) => ui.el("input", { type: "hidden", name, value: thread[name] ?? defaultEffort })),
      notice(ui, early, { tone: "note", class: "early" }),
      ui.el("div", { class: "dock-acts" },
        Button(ui, { id: pane + "-fix", submit: true, look: "main", text: fixable(detail) ? "Fix it and merge" : "Try the merge again", busy, attrs: { ...retry, ...answering(), form: pane + "-retry-form" } }),
        buttonLink(ui, { href: changes, text: "View changes" })),
      notice(ui, said),
      ownWords(ui, { id: pane + "-own-fix", placeholder: "Or say what to do instead", busy, field, intent: reply })))
}
