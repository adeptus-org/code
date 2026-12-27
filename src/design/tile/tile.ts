import type { Page } from "@adeptus/core/web"
import type { Held } from "../held"
import { icon, type IconName } from "../icons"

export interface TileWords {
  /** `moss` waits for the person, `rose` failed, `merged` is done, and `neutral` is under way. */
  readonly tone: "moss" | "rose" | "neutral" | "merged"
  /** An icon's name, or a picture of 14px. */
  readonly mark: IconName | Page.TemplateNode
  /** What it means, when no word beside it says the same. */
  readonly label?: string | undefined
  /** Holds it, for what looks where it is. */
  readonly held?: ReturnType<Held["ref"]> | undefined
}

/** A small colored square with an icon: the state of what it stands beside. */
export const tile = (ui: Page.TemplateUI, { tone, mark, label, held }: TileWords) =>
  ui.el("span", { class: "tile", "data-tone": tone, ...(held && { ref: held }), ...(label === undefined ? { "aria-hidden": "true" } : { role: "img", "aria-label": label }) },
    typeof mark === "string" ? icon(ui, mark, { size: 14, alone: true }) : mark)

/** A branch with a cross: work that is still on its own branch. */
export const notMerged = (ui: Page.TemplateUI, label?: string) =>
  ui.el("span", { class: "not-merged", ...(label === undefined ? { "aria-hidden": "true" } : { role: "img", "aria-label": label }) },
    icon(ui, "gitBranch", { size: 14 }), ui.el("span", {}, icon(ui, "xCircleFill", { size: 9 })))
