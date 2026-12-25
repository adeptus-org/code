import { Page } from "@adeptus/core/web"
import { heldReason, workTime } from "../../model/groups"
import { codeBlock, icon, notMerged } from "../../design"
import type { Landed } from "../../model/turn"
import type { ThreadSummary, Worktree } from "../../model/threads"
import { heldWords } from "../parts/standing"

/** Where a helper's work stands on its way to the main branch. */
type Merging = Pick<Partial<Worktree>, "detail" | "target" | "checks" | "shared"> & {
  /** How many seconds it took. */
  readonly worked: number | undefined
}
export const mergingOf = ({ worktree, worked }: ThreadSummary): Merging => ({ ...worktree, worked: worked && worked / 1000 })

/** The way of a helper's work to the main branch. */
export const mergeSteps = (ui: Page.TemplateUI, { detail = "", target, checks = [], worked, shared }: Merging, merging: boolean) => {
  // A log from before the checks were kept has only the reason.
  const old = heldReason(detail)
  const ran = checks.length ? checks : merging || old.command === undefined ? [] : [{ command: old.command, ok: false, error: old.line }]
  const step = (key: string, mark: Page.TemplateNode, words: Page.TemplateNode, end: string, ...more: ReadonlyArray<Page.TemplateNode>) =>
    ui.el("li", { key }, ui.el("div", {}, ui.el("span", { class: "step-mark" }, mark), words, ui.el("small", {}, end)), ...more)
  return ui.el("ol", { class: "merge-steps" },
    step("work", icon(ui, "check"), ui.el("span", {}, "Finished the work"), worked ? workTime(worked * 1000) : ""),
    ...ran.map(({ command, ok, error }) => step(command,
      ok === undefined ? ui.el("span", { class: "dot" }) : ui.el("span", { ...(ok === false && { "data-bad": "" }) }, icon(ui, ok ? "check" : "x")),
      ui.el("code", {}, command), ok === undefined ? "" : ok ? "Passed" : "Failed",
      ...(error ? [codeBlock(ui, error)] : []))),
    ...(shared ? [] : [step("merge", icon(ui, "gitMerge"), ui.el("span", { class: "quiet" }, target ? "Merge into " + target : "Merge"), merging ? "Next" : "Blocked")]))
}

/** Whether a check is what kept the work from being merged, and what to say of it. */
export const heldBy = ({ detail = "", checks, shared }: Pick<Merging, "detail" | "checks" | "shared">) => {
  const checked = !!checks?.length || heldReason(detail).command !== undefined
  return { checked, about: checked ? shared ? "One check failed." : "One check failed, so this work is still on its own branch." : detail }
}

/** What became of a turn's work, below its reply. */
export const landedCard = (ui: Page.TemplateUI, { ok, commit, reason, checks }: Omit<Landed, "_tag">, more: Pick<Merging, "target" | "worked" | "shared"> & Pick<Worktree, "helps">) => {
  if (commit && more.helps) return [ui.el("p", { class: "landed", key: "landed" }, icon(ui, "check"), "Finished")]
  if (commit) return [ui.el("p", { class: "landed", key: "landed" }, icon(ui, "gitMerge"), more.target ? "Merged into " + more.target : "Merged", ui.el("code", {}, commit))]
  if (ok) return []
  const { checked, about } = heldBy({ detail: reason, checks, shared: more.shared })
  return [ui.el("section", { class: "merge-card", key: "landed", "aria-label": more.shared ? "Checks" : "Merge" },
    ui.el("div", { class: "dock-head" }, notMerged(ui), ui.el("div", {}, ui.el("h3", {}, heldWords(more)), ui.el("p", {}, about))),
    ...(checked ? [mergeSteps(ui, { detail: reason, checks, ...more }, false)] : []))]
}
