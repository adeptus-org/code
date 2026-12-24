import { Page } from "@adeptus/core/web"
import { spacer } from "../../design"
import type { Pane, ReadThread } from "../../model/turn"
import type { ConversationMerge, HelperName, OpenThread } from "../../model/threads"
import { counted } from "../parts/files"
import { threadHref } from "../parts/links"
import { markBeside } from "../parts/marks"
import { sentAt } from "../parts/times"
import { titleOf } from "../parts/words"
import { panes } from "./panes"

/** The merge of a conversation into the main branch, below the turn it came after: what each helper brought to it. */
const drawMerge = (ui: Page.TemplateUI, { commit, at, on, added = 0, removed = 0, packages, crew = [] }: ConversationMerge, { main, names }: MergedInto) => {
  const lines = (added: number | undefined, removed: number | undefined) => added === undefined || removed === undefined ? "" : added || removed ? ui.el("span", { class: "counts" }, ...counted(ui, added, removed)) : ui.el("small", {}, "No changes")
  return ui.el("section", { class: "results merged-card", key: "merge " + commit, "aria-label": "Merged into " + main },
    ui.el("div", { class: "merged-head" }, markBeside(ui, "done", 0.94), ui.el("strong", {}, "Merged into " + main), ui.el("code", {}, commit.slice(0, 7)),
      spacer(ui), ...(crew.length ? [] : [lines(added, removed)]), ui.el("time", {}, sentAt(at))),
    ...(crew.length ? [ui.el("ul", {}, ...crew.map(({ thread, end, added, removed }) => ui.el("li", { key: thread },
      markBeside(ui, end, 0.94), ui.el("div", {}, ui.el("a", { href: threadHref(thread) }, titleOf(names.find(({ id }) => id === thread)?.title ?? "A deleted thread"))),
      end === "done" || added || removed ? lines(added, removed) : ui.el("small", {}, end === "fault" ? "Didn't finish" : "Stopped"))))] : []),
    ...(packages ? [ui.el("p", {}, "It changed packages. Run ", ui.el("code", {}, "npm install"), " in the main folder.")] : []),
    ...(on === false ? [ui.el("p", {}, `It isn't on ${main} any more.`)] : []))
}
export interface MergedInto { readonly main: string; readonly names: ReadonlyArray<HelperName>; readonly merges: ReadonlyArray<ConversationMerge> }
export const mergedInto = ({ conversation, crewed }: OpenThread): MergedInto => ({ main: conversation?.target ?? "main", names: crewed, merges: conversation?.merges ?? [] })
/** The merges after a turn that began at `from`, and before the one that began at `to`. */
export const drawMerges = (ui: Page.TemplateUI, into: MergedInto, from: number | undefined, to: number | undefined) =>
  from === undefined ? [] : into.merges.filter(({ at }) => at >= from && (to === undefined || at < to)).map((merge) => drawMerge(ui, merge, into))
/** Those after the newest turn. */
export const NewestMerges = Page.component(
  { uses: panes, follows: (turns, { pane, thread }: { readonly pane: Pane; readonly thread: ReadThread }) => ({ prompt: turns[pane].of(thread.log).prompt, began: turns[pane].of(thread.log).began }) },
  ({ thread }: { readonly pane: Pane; readonly thread: ReadThread }, _services, ui, { prompt, began }) =>
    ui.el("div", { class: "newest-merges" }, ...drawMerges(ui, mergedInto(thread), prompt ? began : thread.began, undefined)),
)
