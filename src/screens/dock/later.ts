import { Page } from "@adeptus/core/web"
import { disclosure, icon } from "../../design"
import type { Pane, ReadThread } from "../../model/turn"
import { drawChip } from "../composer/composer"
import { panes } from "../thread/panes"

/** What the person wrote for when this turn ends, or a helper is done, on top of the message box: the next one, which opens to
 * all of them. The conversation can know sooner than `thread` that one was read. */
export const Later = Page.component(
  { uses: panes, follows: (turns, { pane, thread }: { readonly pane: Pane; readonly thread: ReadThread }) => ({ said: turns[pane].of(thread.log).said }) },
  ({ pane, thread: { queued, crewed } }: { readonly pane: Pane; readonly thread: ReadThread }, _services, ui, { said }) => {
    const waits = queued.filter(({ id, soon, cut }) => !soon && !cut && !said.some((read) => read.id === id))
    // What a helper at work holds up lets the others go first.
    const isHeld = ({ done, about }: (typeof waits)[number]) => done === true && crewed.some(({ id, state }) => id === about && state === "running")
    const [next, ...others] = [...waits.filter((message) => !isHeld(message)), ...waits.filter(isHeld)]
    if (next === undefined) return ui.el("div", { class: "later", hidden: true })
    /** What a message waits for. The chip in it names the helper. */
    const until = ({ done }: typeof next) => done ? "When it's done" : "After this turn"
    const line = ({ text, about }: typeof next) => [icon(ui, "hourglass"), ui.el("span", { class: "words" }, ...drawChip(ui, about, crewed), text)]
    return disclosure(ui, { id: pane + "-later", class: "later", head: "later-line", over: true, words: [...line(next), ui.el("small", {}, until(next) + (others.length ? `, and ${others.length} more` : ""))] },
      ...(others.length ? [ui.el("ul", {}, ...others.map((message) => ui.el("li", { key: message.id }, ...line(message), ...(until(message) === until(next) ? [] : [ui.el("small", {}, until(message))]))))] : []))
  },
)
