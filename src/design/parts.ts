import type { Page } from "@adeptus/core/web"
import { icon, type IconName } from "./icons"

// A button's content, wrapped so that its padding follows what sits at each end. See parts.css.
export const ico = (ui: Page.TemplateUI, name: IconName, size = 16) => ui.el("span", { class: "ico" }, icon(ui, name, { size }))
export const tx = (ui: Page.TemplateUI, ...content: ReadonlyArray<Page.TemplateNode | string>) => ui.el("span", { class: "tx" }, ...content)

/** A branch with a cross: work that is still on its own branch. */
export const notMerged = (ui: Page.TemplateUI, label?: string) =>
  ui.el("span", { class: "not-merged", ...(label === undefined ? { "aria-hidden": "true" } : { role: "img", "aria-label": label }) },
    icon(ui, "gitBranch", { size: 14 }), ui.el("span", {}, icon(ui, "xCircleFill", { size: 9 })))

const tiles = {
  question: { tone: "moss", name: "question", label: "Question" },
  approval: { tone: "moss", name: "terminal", label: "Approval" },
  failed: { tone: "rose", name: "alert", label: "Turn failed" },
  held: { tone: "rose", name: undefined, label: "Not merged" },
  checking: { tone: "neutral", name: "gitMergeQueue", label: "Checking" },
  merged: { tone: "merged", name: "gitMerge", label: "Merged" },
} as const satisfies Record<string, { readonly tone: string; readonly name: IconName | undefined; readonly label: string }>
export type TileKind = keyof typeof tiles

/** The colored square of a thread's state. `named` when no word beside it says the same. */
export const tile = (ui: Page.TemplateUI, kind: TileKind, named = false) => {
  const { tone, name, label } = tiles[kind]
  return ui.el("span", { class: "tile", "data-tone": tone, ...(named ? { role: "img", "aria-label": label } : { "aria-hidden": "true" }) },
    name === undefined ? notMerged(ui) : icon(ui, name, { size: 14, alone: true }))
}
