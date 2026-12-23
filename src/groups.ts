import { Match } from "effect"
import type { Pulse, ThreadSummary } from "./threads"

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

/** The threads of a crew whose question or command waits for the person, the oldest first. */
export const requestsOf = <T extends Parameters<typeof troubleOf>[0] & Pick<ThreadSummary, "askedAt">>(crew: ReadonlyArray<T>) =>
  crew.filter((thread) => ["approval", "question"].includes(troubleOf(thread) ?? "")).sort((a, b) => (a.askedAt ?? 0) - (b.askedAt ?? 0))

/** The groups, most urgent first. */
const urgency = ["needs", "working", "recent", "inactive"] as const
export type Group = (typeof urgency)[number]

interface Row {
  readonly thread: ThreadSummary
}

/** A thread and the helpers it started, oldest first. Most threads have none. */
export interface Crew<R extends Row> {
  readonly lead: R
  readonly helpers: ReadonlyArray<R>
  /** What the crew needs from the person, and the thread that needs it. Only the commander asks, also
   * for its helpers. It sees to what else goes wrong with them itself. */
  readonly need: Need | undefined
  readonly from: ThreadSummary
  readonly group: Group
}

/** `rows` in the groups that have any, each with its crews in the order `rows` first names one of
 * their members. */
export const groupsOf = <R extends Row>(rows: ReadonlyArray<R>) => {
  const byId = new Map(rows.map((row) => [row.thread.id, row]))
  // A helper whose commander was deleted stands on its own.
  const leadOf = (row: R) => (row.thread.parent === undefined ? undefined : byId.get(row.thread.parent)) ?? row
  const crews = [...Map.groupBy(rows, leadOf)].map(([lead, members]): Crew<R> => {
    const helpers = members.filter((row) => row !== lead).sort((a, b) => (a.thread.created ?? 0) - (b.thread.created ?? 0))
    const from = requestsOf(members.map(({ thread }) => thread))[0] ?? lead.thread
    const need = troubleOf(from)
    const group = need ? "needs"
      : lead.thread.helpers || members.some(({ thread }) => thread.state === "running") ? "working"
      : lead.thread.inactive ? "inactive" : "recent"
    return { lead, helpers, need, from, group }
  })
  return urgency.flatMap((name) => {
    const inside = crews.filter(({ group }) => group === name)
    return inside.length === 0 ? [] : [{ name, crews: inside }]
  })
}

type Health = Pulse["health"]["word"]
/** How much a helper's health asks for attention, the most first. A healthy helper goes between waiting
 * and steady all the time, so those share a place, or rows would swap under the pointer. */
const worst: ReadonlyArray<ReadonlyArray<Health>> = [["In circles"], ["Off its brief"], ["Quiet"], ["Failed"], ["Not merged"], ["Waiting", "Running low", "Steady"], ["Stopped"], ["Finished", "Done"]]
const rankOf = (word: Health = "Finished") => worst.findIndex((words) => words.includes(word))
/** How many helpers a crew lists before it folds the ones that are done. */
const unfolded = 5

/** `helpers` with the least healthy first. */
export const byHealth = <R>(helpers: ReadonlyArray<R>, healthOf: (helper: R) => Health | undefined): ReadonlyArray<R> => {
  return [...helpers].sort((a, b) => rankOf(healthOf(a)) - rankOf(healthOf(b)))
}

/** What the project's tab says, in short: what needs the person, or else the worst health in a crew that
 * works, or else how many helpers work. `at` is the crew it leads to: the one that has waited longest. */
export const tabOf = <R extends Row>(groups: ReturnType<typeof groupsOf<R>>, healthOf: (thread: ThreadSummary) => Health | undefined): { readonly need?: Need; readonly at?: Crew<R>; readonly words: string } => {
  const inside = (name: Group) => groups.find((group) => group.name === name)?.crews ?? []
  const since = ({ from }: Crew<R>) => from.askedAt ?? from.began ?? from.created ?? 0
  const [asks] = [...inside("needs")].sort((a, b) => since(a) - since(b))
  if (asks?.need) return { need: asks.need, at: asks, words: "" }
  const helpers = inside("working").flatMap((crew) => crew.helpers.map(({ thread }) => thread))
  const [word] = byHealth(helpers, healthOf).map(healthOf)
  if (word !== undefined && rankOf(word) < rankOf("Steady")) return { words: `${helpers.filter((helper) => healthOf(helper) === word).length} ${word.toLowerCase()}` }
  const working = helpers.filter(({ state }) => state === "running").length
  return { words: working ? `${working} helper${working === 1 ? "" : "s"}` : "" }
}

/** The helpers of a crew to list, and those that are done, to fold. In a big crew, the least healthy
 * come first. The one on screen, `shown`, is never folded. */
export const foldedOf = <R>(helpers: ReadonlyArray<R>, healthOf: (helper: R) => Health | undefined, shown: (helper: R) => boolean) => {
  if (helpers.length <= unfolded) return { listed: helpers, done: [] }
  const isDone = (helper: R) => rankOf(healthOf(helper)) === rankOf("Finished") && !shown(helper)
  return { listed: byHealth(helpers.filter((helper) => !isDone(helper)), healthOf), done: helpers.filter(isDone) }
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
