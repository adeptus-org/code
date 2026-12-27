import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import { type Held, IconButton } from "../../design"
import { markdown } from "../../model/markdown"
import type { Pane, ReadThread } from "../../model/turn"
import { type Landmark, Landmarks } from "../parts/landmarks"
import { sentAt } from "../parts/times"
import { turnFold, type TurnPart } from "../place/folds"
import { newestPart, panes } from "./panes"

/** The agent's first words after a message that it read in the middle of a turn. They stay right under it. */
export const drawAnswer = (ui: Page.TemplateUI, answer: string | undefined, held?: ReturnType<Held["ref"]>) =>
  ui.el("div", { class: "answer" }, ...(answer?.trim() ? [ui.el("div", { class: "reply" }, ui.el("div", { class: "part", ...(held && { ref: held }) }, ...markdown(ui, answer)))] : []))

// No aria-live on a reply: it would re-announce it on every token. The progress line
// announces when the turn ends, and aria-busy tells readers the reply is still coming.
export const drawReply = (ui: Page.TemplateUI, at: TurnPart, reply: ReadonlyArray<string>, busy: boolean, goesOn = false, held?: ReturnType<Held["ref"]>) => {
  // Once the turn ends, what the agent said on the way folds away. The answer starts at its longest
  // part, so one followed by a last tool call and a closing line still shows.
  // With `goesOn` it is only what was said between two messages, so all of it folds.
  const answer = busy ? 0 : goesOn ? reply.length : reply.reduce((best, text, index) => (text.length > reply[best]!.length ? index : best), 0)
  // Each part of the reply is Markdown, drawn again as it streams in.
  const parts = reply.map((text, index) => ui.el("div", { key: index, class: "part" }, ...markdown(ui, text)))
  const notes = parts.slice(0, answer)
  return ui.el(
    "div",
    { class: "reply", ...(held && { ref: held }), "aria-busy": busy ? "true" : "false" },
    ...(notes.length ? [turnFold(ui, { at, kind: "notes", class: "notes", words: [`${notes.length} ${notes.length === 1 ? "note" : "notes"} while working`], content: () => notes })] : []),
    ...parts.slice(answer),
  )
}

export const Reply = Page.component(
  { uses: { ...panes, landmarks: Landmarks }, follows: (turns, { pane, log }: { readonly pane: Pane; readonly log: ReadThread["log"] }) => ({ history: turns[pane].of(log).history, reply: turns[pane].of(log).reply, said: turns[pane].of(log).said, status: turns[pane].of(log).status }) },
  ({ pane, log }: { readonly pane: Pane; readonly log: ReadThread["log"] }, { landmarks }, ui, { history, reply, said, status }) =>
    drawReply(ui, newestPart(pane, log, history, said), said.length ? reply.slice(said.at(-1)!.parts + 1) : reply, status._tag === "Running" || status._tag === "Connecting", false, landmarks.ref(`reply ${pane}` satisfies Landmark)),
)

/** The same in the newest turn, for the last message that was read. */
export const Answer = Page.component(
  { uses: { ...panes, landmarks: Landmarks }, follows: (turns, { pane, log }: { readonly pane: Pane; readonly log: ReadThread["log"] }) => ({ reply: turns[pane].of(log).reply, said: turns[pane].of(log).said }) },
  ({ pane }: { readonly pane: Pane; readonly log: ReadThread["log"] }, { landmarks }, ui, { reply, said }) => drawAnswer(ui, said.length ? reply[said.at(-1)!.parts] : undefined, landmarks.ref(`answer ${pane}` satisfies Landmark)),
)

/** Under a reply that has ended: copy it, and when it came. */
const ReplyEnd = Page.component(
  { state: () => false },
  ({ id, text, at }: { readonly id: string; readonly text: string; readonly at: number | undefined }, _services, ui) => {
    const copied = ui.state.value
    const say = ui.state.set
    const copy = Effect.tryPromise(() => navigator.clipboard.writeText(text)).pipe(
      Effect.andThen(say(true)), Effect.andThen(Effect.sleep("2 seconds")), Effect.andThen(say(false)), Effect.ignore)
    return ui.el("div", { class: "reply-end" },
      IconButton(ui, { id, class: "js-only", icon: copied ? "check" : "copy", size: 14, label: copied ? "Copied" : "Copy reply", attrs: { on: { click: () => copy } } }),
      sentAt(at))
  },
)
const endOf = (began: number | undefined, elapsed: number) => (began === undefined ? undefined : began + elapsed * 1000)

/** The end of the newest turn's reply. */
export const NewestEnd = Page.component(
  { uses: panes, follows: (turns, { pane, log }: { readonly pane: Pane; readonly log: ReadThread["log"] }) => ({ status: turns[pane].of(log).status, all: turns[pane].of(log).reply, said: turns[pane].of(log).said, began: turns[pane].of(log).began, elapsed: turns[pane].of(log).elapsed, history: turns[pane].of(log).history }) },
  ({ pane }: { readonly pane: Pane; readonly log: ReadThread["log"] }, _services, ui, { status, all, said, began, elapsed, history }) => {
    const reply = all.slice(said.at(-1)?.parts ?? 0)
    return ui.el("div", {}, ui.when((status._tag === "Done" || status._tag === "Failed") && reply.join("").trim() !== "", () =>
      ReplyEnd(ui, { key: history.length, id: `${pane}-copy-${history.length}`, text: reply.join("\n\n").trim(), at: endOf(began, elapsed) })))
  },
)
