import { Match } from "effect"
import type { ThreadSummary } from "./threads"

// How the sidebar sorts threads. A commander and its helpers move as one block.

/** Why a thread needs the person. */
export type Need = "approval" | "question" | "failed" | "held"

/** What the thread waits for from the person. Unlike `needsYou`, which feeds the inbox, this counts
 * a helper that failed or wasn't merged, even while its commander looks at it. */
export const needOf = (thread: Pick<ThreadSummary, "ask" | "state" | "inactive" | "worktree">) =>
  Match.value(thread).pipe(
    Match.withReturnType<Need | undefined>(),
    Match.when({ state: "running" }, () => undefined),
    Match.when({ ask: Match.defined }, ({ ask }) => (ask.command === undefined ? "question" : "approval")),
    Match.when({ inactive: true }, () => undefined),
    Match.when({ state: "failed" }, () => "failed"),
    Match.when({ state: "done", worktree: { state: "held" } }, () => "held"),
    Match.orElse(() => undefined),
  )

/** The groups, most urgent first. */
const urgency = ["needs", "working", "recent", "inactive"] as const
export type Group = (typeof urgency)[number]

export const groupOf = (thread: ThreadSummary): Group =>
  needOf(thread) ? "needs"
    : thread.state === "running" || thread.helpers ? "working"
    : thread.inactive ? "inactive" : "recent"

interface Row {
  readonly thread: ThreadSummary
}

/** A thread and the helpers it started, oldest first. Most threads have none. */
export interface Crew<R extends Row> {
  readonly lead: R
  readonly helpers: ReadonlyArray<R>
  /** The most urgent member, whose state a closed crew shows. */
  readonly urgent: R
}

/** `rows` in the groups that have any, each with its crews in the order `rows` first names one of
 * their members. `count` is how many threads in it are that urgent themselves. */
export const groupsOf = <R extends Row>(rows: ReadonlyArray<R>) => {
  const byId = new Map(rows.map((row) => [row.thread.id, row]))
  // A helper whose commander was deleted stands on its own.
  const leadOf = (row: R) => (row.thread.parent === undefined ? undefined : byId.get(row.thread.parent)) ?? row
  const crews = [...Map.groupBy(rows, leadOf)].map(([lead, members]): Crew<R> => {
    const helpers = members.filter((row) => row !== lead).sort((a, b) => (a.thread.created ?? 0) - (b.thread.created ?? 0))
    const all = [lead, ...helpers]
    return { lead, helpers, urgent: urgency.flatMap((group) => all.filter(({ thread }) => groupOf(thread) === group))[0]! }
  })
  return urgency.flatMap((name) => {
    const inside = crews.filter(({ urgent }) => groupOf(urgent.thread) === name)
    const count = inside.flatMap(({ lead, helpers }) => [lead, ...helpers]).filter(({ thread }) => groupOf(thread) === name).length
    return inside.length === 0 ? [] : [{ name, crews: inside, count }]
  })
}

const checks: Record<string, string> = { "npm run typecheck": "Type check", "npm test": "Tests" }

/** Why work was held back, in a few words, and a line of the failed check's output that says more.
 * The server keeps only the end of that output, so the line may not be its first error. */
export const heldReason = (detail = ""): { readonly why: string; readonly line?: string | undefined } => {
  const [, command, outcome, output = ""] = detail.match(/^`([^`]+)` (failed|did not finish)([^]*)$/) ?? []
  return command === undefined
    ? { why: detail.split(/\.(?:\s|$)|\n/)[0] || "Not merged" }
    : { why: `${checks[command] ?? command} ${outcome}`, line: output.split("\n").find((line) => /\berror\b|\bfail/i.test(line))?.trim() }
}
