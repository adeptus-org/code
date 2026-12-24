import { Page } from "@adeptus/core/web"
import { icon } from "../../design"
import type { Goal, ThreadSummary } from "../../model/threads"
import { plural } from "./words"

/** How many of its goals a helper reached: a mark for each, or one bar when there are many. */
export const goalCount = (ui: Page.TemplateUI, goals: ReadonlyArray<Goal>) => {
  const done = goals.filter((goal) => goal.done !== undefined).length
  return [
    goals.length > 6 ? ui.el("span", { class: "goal-bar", "aria-hidden": "true" }, ui.el("i", { style: `width: ${done / goals.length * 100}%` }))
      : ui.el("span", { class: "goal-marks", "aria-hidden": "true" }, ...goals.map((_, index) => ui.el("i", { ...(index < done && { "data-done": "" }) }))),
    ui.el("span", {}, `${done} of ${plural(goals.length, "goal")}`),
  ]
}
/** The same where it only shows. A helper from before there were goals has none. */
export const goalsLine = (ui: Page.TemplateUI, { goals = [] }: ThreadSummary) => goals.length ? [ui.el("span", { class: "goals" }, ...goalCount(ui, goals))] : []

export const goalItem = (ui: Page.TemplateUI, text: string, state: "done" | "now" | "next") =>
  ui.el("li", { "data-state": state }, state === "done" ? icon(ui, "check", { size: 14, label: "Done" }) : ui.el("i", { "aria-hidden": "true" }), ui.el("span", {}, text))
