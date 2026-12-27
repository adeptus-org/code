import { Match } from "effect"
import { Page } from "@adeptus/core/web"
import type { Mark } from "../../model/events"
import { type IconName, notMerged, tile, type TileWords } from "../../design"

const tiles = {
  question: { tone: "moss", mark: "question", label: "Question" },
  approval: { tone: "moss", mark: "terminal", label: "Approval" },
  failed: { tone: "rose", mark: "alert", label: "Turn failed" },
  held: { tone: "rose", mark: "notMerged", label: "Not merged" },
  checking: { tone: "neutral", mark: "gitMergeQueue", label: "Checking" },
  merged: { tone: "merged", mark: "gitMerge", label: "Merged" },
} as const satisfies Record<string, { readonly tone: TileWords["tone"]; readonly mark: IconName | "notMerged"; readonly label: string }>
export type TileKind = keyof typeof tiles

/** The tile of a thread's state. `named` when no word beside it says the same. */
export const stateTile = (ui: Page.TemplateUI, kind: TileKind, named = false, held?: TileWords["held"]) => {
  const { tone, mark, label } = tiles[kind]
  return tile(ui, { tone, mark: mark === "notMerged" ? notMerged(ui) : mark, label: named ? label : undefined, held })
}

/** How a stretch of work ended, or that it goes on, drawn around a point. `cut` keeps the line under it apart. */
export const markAt = (ui: Page.TemplateUI, mark: Mark, x: number, y: number, scale: number, cut = true) => {
  const circle = (part: string, r: number) => ui.svg("circle", { class: part, cx: String(x), cy: String(y), r: String(r * scale) })
  const sign = (d: string) => ui.svg("path", { class: "sign", d, transform: `translate(${x} ${y}) scale(${scale})` })
  return ui.svg("g", { "data-mark": mark }, ...(cut ? [circle("cut", mark === "point" ? 5.5 : 9.5)] : []), ...Match.value(mark).pipe(
    Match.when("point", () => [circle("disc", 3.5)]),
    Match.when("works", () => [circle("glow", 8.5), circle("disc live", 4.75)]),
    Match.when("waits", () => [circle("disc", 6.5)]),
    Match.when("fault", () => [circle("disc", 7.5), sign("M-2.4 -2.4L2.4 2.4M2.4 -2.4L-2.4 2.4")]),
    Match.when("done", () => [circle("disc", 7.5), sign("M-3.1 .2L-.9 2.5L3.3 -2.4")]),
    Match.when("stopped", () => [circle("disc", 7.5), ui.svg("rect", { class: "hole", x: "-2.6", y: "-2.6", width: "5.2", height: "5.2", rx: "1", transform: `translate(${x} ${y}) scale(${scale})` })]),
    Match.exhaustive,
  ))
}
/** The same mark beside words. */
export const markBeside = (ui: Page.TemplateUI, mark: Mark, scale = 0.86, size = 18) =>
  ui.svg("svg", { class: "state-mark", "aria-hidden": "true", width: String(size), height: String(size), viewBox: "0 0 18 18" }, markAt(ui, mark, 9, 9, scale, false))
