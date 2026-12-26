import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import { disclosure, IconButton } from "../../design"
import { markdown } from "../../model/markdown"
import type { Pane, ReadThread } from "../../model/turn"
import { sentAt } from "../parts/times"
import { panes } from "./panes"

// No aria-live on a reply: it would re-announce it on every token. The progress line
// announces when the turn ends, and aria-busy tells readers the reply is still coming.
export const drawReply = (ui: Page.TemplateUI, reply: ReadonlyArray<string>, busy: boolean) => {
  // Once the turn ends, what the agent said on the way folds away. The answer starts at its longest
  // part, so one followed by a last tool call and a closing line still shows.
  const answer = busy ? 0 : reply.reduce((best, text, index) => (text.length > reply[best]!.length ? index : best), 0)
  // Each part of the reply is Markdown, drawn again as it streams in.
  const parts = reply.map((text, index) => ui.el("div", { key: index, class: "part" }, ...markdown(ui, text)))
  const notes = parts.slice(0, answer)
  return ui.el(
    "div",
    { class: "reply", "aria-busy": busy ? "true" : "false" },
    ...(notes.length ? [disclosure(ui, { look: "line", class: "notes", words: [`${notes.length} ${notes.length === 1 ? "note" : "notes"} while working`] }, ...notes)] : []),
    ...parts.slice(answer),
  )
}

export const Reply = Page.component(
  { uses: panes, follows: (turns, { pane, log }: { readonly pane: Pane; readonly log: ReadThread["log"] }) => ({ reply: turns[pane].of(log).reply, said: turns[pane].of(log).said, status: turns[pane].of(log).status }) },
  (_: { readonly pane: Pane; readonly log: ReadThread["log"] }, _services, ui, { reply, said, status }) =>
    drawReply(ui, reply.slice(said.at(-1)?.parts ?? 0), status._tag === "Running" || status._tag === "Connecting"),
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
