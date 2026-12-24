import { Match } from "effect"
import { Page } from "@adeptus/core/web"
import { heldReason, type Need, troubleOf } from "../../model/groups"
import { stillWords } from "../../model/main"
import { icon, type IconName, notice } from "../../design"
import { withBack } from "../../model/limits"
import type { ReadThread } from "../../model/turn"
import type { OpenThread, ThreadSummary, Worktree } from "../../model/threads"
import { titleOf } from "./words"

/** Why a thread's newest turn failed, with when its plan is back if that ran out. */
export const failureOf = ({ failure = "", limit }: Pick<ThreadSummary, "failure" | "limit">) => withBack(failure, limit, Date.now())

export const waitingFor = ({ state, helpers = 0 }: ThreadSummary) =>
  helpers > 0 && state !== "running" ? `Waiting for ${helpers} ${helpers === 1 ? "helper" : "helpers"}` : ""

/** Whom a helper waits for before its turn begins. */
export const lineWords = ({ inLine }: ThreadSummary) => inLine === undefined ? "" : withBack("Waiting for " + titleOf(inLine.name), inLine.limit, Date.now()).replace(/\.$/, "")
/** Why nobody in the line of a crew can start, above its helpers. */
export const lineStill = (ui: Page.TemplateUI, crew: Parameters<typeof stillWords>[0]) => {
  const words = stillWords(crew)
  return notice(ui, words && [icon(ui, "hourglass", { size: 14 }), ui.el("span", {}, words)], { tone: "note", class: "line-still" })
}
/** The same at the end of its commander's thread, unless that works. What the commander itself asks is in its dock. */
export const crewStill = (ui: Page.TemplateUI, thread: ReadThread) =>
  leadOf(thread) || thread.state === "running" || thread.ask ? [] : [lineStill(ui, { lead: thread, helpers: thread.line })]
/** What is said of work that the checks held back. A helper that commits on the conversation's branch has nothing to merge. */
export const heldWords = (worktree: Pick<Worktree, "shared"> | undefined) => worktree?.shared ? "Not finished" : "Not merged"

/** Why the thread needs the person, in the few words a row has room for. */
export const whyOf = (thread: ThreadSummary, need: Need) =>
  Match.value(need).pipe(
    Match.when("approval", () => "Wants to run a command"),
    Match.when("question", () => thread.ask?.question ?? ""),
    Match.when("failed", () => failureOf(thread) || "Turn failed"),
    Match.when("held", () => heldReason(thread.worktree?.detail).why),
    Match.exhaustive,
  )

/** One line about what a thread of the crew does, or how it stands. */
export const crewLine = (thread: ThreadSummary, doing: string | undefined) =>
  Match.value(troubleOf(thread)).pipe(
    Match.when("held", () => {
      const { why, line } = heldReason(thread.worktree?.detail)
      const file = /^[\w@./-]+\.\w+(?=[(:])/.exec(line ?? "")?.[0]
      return why + (file ? " in " + file : "")
    }),
    Match.when(Match.defined, (need) => whyOf(thread, need)),
    Match.orElse(() => Match.value(thread).pipe(
      Match.when({ state: "running", worktree: { state: "merging" } }, () => "Running the checks"),
      Match.when(({ inLine }) => inLine !== undefined, () => lineWords(thread)),
      Match.when({ state: "running", waiting: true }, () => "Waiting for background commands"),
      Match.when(({ aside }) => aside !== undefined, () => "Its work was set aside"),
      Match.when({ state: "running" }, () => doing ?? thread.preview ?? "Starting"),
      Match.orElse(() => waitingFor(thread) || (thread.preview ?? "")),
    )),
  )

/** Where a thread of the crew stands, in a word or two. */
export const standing = (thread: ThreadSummary): { readonly words: string; readonly mark?: IconName; readonly tone: "plain" | "fault" | "accent" | "merged" } =>
  Match.value(troubleOf(thread)).pipe(
    Match.when("held", () => ({ words: heldWords(thread.worktree), tone: "fault" as const })),
    Match.when("failed", () => ({ words: "Didn't finish", mark: "alert" as const, tone: "fault" as const })),
    Match.when("approval", () => ({ words: "Needs approval", mark: "terminal" as const, tone: "accent" as const })),
    Match.when("question", () => ({ words: "Asks", mark: "question" as const, tone: "accent" as const })),
    Match.orElse(() => Match.value(thread).pipe(
      Match.when({ state: "running", worktree: { state: "merging" } }, () => ({ words: "Checking", mark: "gitMergeQueue" as const, tone: "plain" as const })),
      Match.when(({ inLine }) => inLine !== undefined, () => ({ words: lineWords(thread), mark: "hourglass" as const, tone: "plain" as const })),
      Match.when({ state: "running", waiting: true }, () => ({ words: "Waiting", mark: "hourglass" as const, tone: "plain" as const })),
      Match.when({ state: "running" }, () => ({ words: "Working", tone: "plain" as const })),
      Match.when(({ helpers = 0 }) => helpers > 0, () => ({ words: "Waiting", mark: "hourglass" as const, tone: "plain" as const })),
      Match.when(({ aside }) => aside !== undefined, () => ({ words: "Set aside", tone: "plain" as const })),
      Match.when({ state: "stopped" }, () => ({ words: "Stopped", tone: "plain" as const })),
      Match.when(({ pulse }) => pulse?.health.word === "Built", ({ pulse }) => ({ words: pulse!.health.reason, mark: "hourglass" as const, tone: "plain" as const })),
      Match.when({ worktree: { state: "merged", helps: true } }, () => ({ words: "Finished", tone: "merged" as const })),
      Match.when({ worktree: { state: "merged" } }, () => ({ words: "Merged", mark: "gitMerge" as const, tone: "merged" as const })),
      Match.orElse(() => ({ words: "Finished", tone: "plain" as const })),
    )),
  )

/** Whether nothing happens in the thread now. */
export const isResting = ({ state, waiting, inLine }: ThreadSummary) => state !== "running" || waiting === true || inLine !== undefined

/** A helper's commander, unless it was deleted. */
export const leadOf = ({ parent, others }: OpenThread) => others.find(({ id }) => id === parent)
