import { Match } from "effect"
import { Page } from "@adeptus/core/web"
import { heldReason, troubleOf } from "../../model/groups"
import { icon, notMerged } from "../../design"
import { readPrompt, withoutOwnWords } from "../../model/prompt"
import type { Pulse, ThreadSummary } from "../../model/threads"
import { modelLabel } from "../composer/models"
import { changeCount } from "../parts/files"
import { glyph } from "../parts/glyph"
import { goalsLine } from "../parts/goals"
import { spentLine } from "../parts/spent"
import { failureOf, heldWords } from "../parts/standing"
import { plural, titleOf } from "../parts/words"
import { healthLine, PulseBars, stripOf, unwell } from "../pulse/pulse"
import type { ThreadsProps } from "../sidebar/threads"

/** What became of the thread, at the end of its card. */
const cardEnd = (ui: Page.TemplateUI, thread: ThreadSummary) => {
  const end = (tone: "fault" | "accent" | "plain", mark: Page.TemplateNode, head: string, line: Page.TemplateNode | string = "") =>
    [ui.el("div", { class: "card-end", "data-tone": tone }, mark, ui.el("div", {}, ui.el("strong", {}, head), ...(line ? [ui.el("span", {}, line)] : [])))]
  return Match.value(troubleOf(thread)).pipe(
    Match.when("held", () => {
      const { why, line } = heldReason(thread.worktree?.detail)
      return end("fault", notMerged(ui), heldWords(thread.worktree) + ", " + why[0]!.toLowerCase() + why.slice(1), line && ui.el("code", {}, line))
    }),
    Match.when("failed", () => end("fault", icon(ui, "alert"), "Turn failed", failureOf(thread))),
    Match.when("question", () => end("accent", icon(ui, "question"), "Question", thread.ask?.question)),
    Match.when("approval", () => end("accent", icon(ui, "terminal"), "Wants to run a command")),
    Match.orElse(() => Match.value(thread.worktree).pipe(
      Match.when({ state: "merging" }, () => end("plain", icon(ui, "gitMergeQueue"), "Checking its work")),
      Match.when({ state: "merged" }, ({ detail, helps }) => helps ? end("accent", icon(ui, "check"), "Finished") : end("accent", icon(ui, "gitMerge"), "Merged", detail)),
      Match.orElse(() => []),
    )),
  )
}

/** How a helper is doing, and what its commander told it, at the end of its card. What became of a turn
 * that ended says more than its health, unless the helper goes in circles. */
const healthEnd = (ui: Page.TemplateUI, thread: ThreadSummary, pulse: Pulse) => {
  const bad = unwell.includes(pulse.health.word)
  const waits = pulse.health.word === "Waiting" && thread.state === "done" && troubleOf(thread) === undefined
  // Someone chose this, so it says more than what became of the work.
  const stopped = pulse.health.word === "Stopped" || pulse.health.word === "Built"
  if (!bad && !waits && !stopped && (thread.state !== "running" || thread.worktree?.state === "merging")) return cardEnd(ui, thread)
  return [ui.el("div", { class: "card-end", "data-tone": bad ? "fault" : "plain" }, ui.el("div", {}, ui.el("strong", {}, healthLine(pulse)),
    ...(pulse.told ? [ui.el("span", {}, "The commander wrote: " + pulse.told.text)] : [])))]
}

/** What a helper was started for, without what the server adds for its agent. */
export const jobOf = (thread: ThreadSummary) => {
  const asked = readPrompt({ text: thread.prompt })
  return asked._tag === "Notes" ? withoutOwnWords(asked.notes[0]?.text ?? "") : thread.prompt
}

/** After a helper's own name, the job that it was started for. */
export const jobName = (ui: Page.TemplateUI, { job }: Pick<ThreadSummary, "job">) => job === undefined ? [] : [ui.el("span", { class: "job-name" }, ", " + job.name)]

/** What the thread runs on, changed and took, and what became of it. `job` also says what a helper was started for. */
export const threadCard = (ui: Page.TemplateUI, { thread, files }: Pick<ThreadsProps["threads"][number], "thread" | "files">, commander: string | undefined, pulse: Pulse | undefined, job = false) => {
  const about = pulse ? jobOf(thread) : thread.preview
  const spent = spentLine(ui, [[thread, pulse]], { look: "card" })
  const fact = (mark: Page.TemplateNode, ...content: ReadonlyArray<Page.TemplateNode | string>) => ui.el("div", { class: "fact" }, mark, ui.el("span", {}, ...content))
  return [
    ui.el("div", { class: "card-body" },
      ui.el("strong", {}, titleOf(thread.title), ...(job ? jobName(ui, thread) : [])),
      ...(about ? [ui.el("p", {}, about)] : []),
      ...(pulse && stripOf(pulse, "card").slots ? [PulseBars(ui, { key: "pulse", id: thread.id, title: titleOf(thread.title), pulse, size: "card" })] : []),
      ...goalsLine(ui, thread),
      fact(glyph(ui, thread, true), modelLabel(thread.model) + (commander === undefined ? "" : ", helping " + titleOf(commander))),
      ...(files?.length ? [fact(icon(ui, "fileDiff"), plural(files.length, "file"), ...changeCount(ui, files))] : []),
      ...(spent.length ? [ui.el("div", { class: "fact" }, icon(ui, "stopwatch"), ...spent)] : []),
    ),
    ...(pulse ? healthEnd(ui, thread, pulse) : cardEnd(ui, thread)),
  ]
}
