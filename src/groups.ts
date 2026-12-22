import { Match } from "effect"
import type { ThreadSummary } from "./threads"

// How the sidebar sorts threads. A commander and its helpers move as one block.

/** Why a thread needs the person. */
export type Need = "approval" | "question" | "failed" | "held"

/** What is wrong with the thread, or what it asks, whoever has to see to it. */
export const troubleOf = (thread: Pick<ThreadSummary, "ask" | "state" | "inactive" | "worktree">) =>
  Match.value(thread).pipe(
    Match.withReturnType<Need | undefined>(),
    Match.when({ state: "running" }, () => undefined),
    Match.when({ ask: Match.defined }, ({ ask }) => (ask.command === undefined ? "question" : "approval")),
    Match.when({ inactive: true }, () => undefined),
    Match.when({ state: "failed" }, () => "failed"),
    Match.when({ state: "done", worktree: { state: "held" } }, () => "held"),
    Match.orElse(() => undefined),
  )

/** What the thread needs from the person. A helper that failed or wasn't merged is its commander's to
 * fix, so it reaches the person only once the commander and its helpers have all stopped. What only
 * the person can answer, such as an approval, never waits for that. */
export const needOf = (thread: ThreadSummary, commander?: ThreadSummary) => {
  const trouble = troubleOf(thread)
  const handled = commander !== undefined && (commander.state === "running" || (commander.helpers ?? 0) > 0)
  return handled && (trouble === "failed" || trouble === "held") ? undefined : trouble
}

/** The groups, most urgent first. */
const urgency = ["needs", "working", "recent", "inactive"] as const
export type Group = (typeof urgency)[number]

const groupOf = (thread: ThreadSummary, need: Need | undefined): Group =>
  need ? "needs"
    : thread.state === "running" || thread.helpers ? "working"
    : thread.inactive ? "inactive" : "recent"

interface Row {
  readonly thread: ThreadSummary
}

/** A row with its own place in the list, whatever the rest of its crew does. */
export type Member<R extends Row> = R & { readonly need: Need | undefined; readonly group: Group }

/** A thread and the helpers it started, oldest first. Most threads have none. */
export interface Crew<R extends Row> {
  readonly lead: Member<R>
  readonly helpers: ReadonlyArray<Member<R>>
  /** The most urgent member, whose state a closed crew shows. */
  readonly urgent: Member<R>
}

/** `rows` in the groups that have any, each with its crews in the order `rows` first names one of
 * their members. `count` is how many threads in it are that urgent themselves. */
export const groupsOf = <R extends Row>(rows: ReadonlyArray<R>) => {
  const byId = new Map(rows.map((row) => [row.thread.id, row]))
  // A helper whose commander was deleted stands on its own.
  const leadOf = (row: R) => (row.thread.parent === undefined ? undefined : byId.get(row.thread.parent)) ?? row
  const crews = [...Map.groupBy(rows, leadOf)].map(([first, members]): Crew<R> => {
    const member = (row: R): Member<R> => {
      const need = needOf(row.thread, row === first ? undefined : first.thread)
      return { ...row, need, group: groupOf(row.thread, need) }
    }
    const lead = member(first)
    const helpers = members.filter((row) => row !== first).sort((a, b) => (a.thread.created ?? 0) - (b.thread.created ?? 0)).map(member)
    const all = [lead, ...helpers]
    return { lead, helpers, urgent: urgency.flatMap((name) => all.filter(({ group }) => group === name))[0]! }
  })
  return urgency.flatMap((name) => {
    const inside = crews.filter(({ urgent }) => urgent.group === name)
    const count = inside.flatMap(({ lead, helpers }) => [lead, ...helpers]).filter(({ group }) => group === name).length
    return inside.length === 0 ? [] : [{ name, crews: inside, count }]
  })
}

const checks: Record<string, string> = { "npm run typecheck": "Type check", "npm test": "Tests" }

/** Whether the builder can remove what kept its work from being merged. It can't when the person
 * stopped the merge, or when the main checkout is in the way. */
export const fixable = (detail = "") => /^`[^`]+` (?:failed|did not finish)|^It conflicts with|^It left uncommitted|^The checks changed files/.test(detail)

/** Why work was held back, in a few words, and a line of the failed check's output that says more.
 * The server keeps only the end of that output, so the line may not be its first error. */
export const heldReason = (detail = ""): { readonly why: string; readonly command?: string; readonly line?: string | undefined } => {
  const [, command, outcome, output = ""] = detail.match(/^`([^`]+)` (failed|did not finish)([^]*)$/) ?? []
  return command === undefined
    ? { why: detail.split(/\.(?:\s|$)|\n/)[0] || "Not merged" }
    : { why: `${checks[command] ?? command} ${outcome}`, command, line: output.split("\n").find((line) => !line.startsWith(">") && /\berror\b|\bfail/i.test(line))?.trim() }
}
