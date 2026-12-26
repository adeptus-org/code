import { Page } from "@adeptus/core/web"
import { icon } from "../../design"
import type { Pane, ReadThread } from "../../model/turn"
import { drawChip } from "../composer/composer"
import { panes } from "../thread/panes"

/** What the person wrote for when this turn ends, on top of the message box: the next one, which opens to all of them. The
 * conversation can know sooner than `thread` that one was read. */
export const Later = Page.component(
  { uses: panes, follows: (turns, { pane, thread }: { readonly pane: Pane; readonly thread: ReadThread }) => ({ said: turns[pane].of(thread.log).said }) },
  ({ thread: { queued, crewed } }: { readonly pane: Pane; readonly thread: ReadThread }, _services, ui, { said }) => {
    const [next, ...others] = queued.filter(({ id, soon }) => !soon && !said.some((read) => read.id === id))
    if (next === undefined) return ui.el("div", { class: "later", hidden: true })
    const line = ({ text, about }: typeof next) => [icon(ui, "hourglass"), ui.el("span", { class: "words" }, ...drawChip(ui, about, crewed), text)]
    return ui.el("details", { class: "later" },
      ui.el("summary", {}, ...line(next), ui.el("small", {}, "After this turn" + (others.length ? `, and ${others.length} more` : ""))),
      ...(others.length ? [ui.el("ul", {}, ...others.map((message) => ui.el("li", { key: message.id }, ...line(message))))] : []))
  },
)
