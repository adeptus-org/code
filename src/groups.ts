import { Match } from "effect"
import type { Pulse, ThreadSummary } from "./threads"

// How the sidebar sorts threads, and what a crew's work comes to. A commander and its helpers move as one block.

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

/** The threads that have to have a tab: those that need the person, the one that has waited longest first,
 * and the `open` one, or its commander. */
export const neededTabs = <R extends Row>(groups: ReturnType<typeof groupsOf<R>>, open: string | undefined): ReadonlyArray<string> => {
  const crews = groups.flatMap(({ crews }) => crews)
  const since = ({ from }: Crew<R>) => from.askedAt ?? from.began ?? from.created ?? 0
  const asks = crews.filter(({ need }) => need).sort((a, b) => since(a) - since(b))
  return [...new Set([...asks, ...crews.filter((crew) => isIn(crew, open))].map(({ lead }) => lead.thread.id))]
}
/** Whether `id` is the commander or a helper of the crew. */
export const isIn = <R extends Row>({ lead, helpers }: Crew<R>, id: string | undefined) => [lead, ...helpers].some(({ thread }) => thread.id === id)

/** The tabs of the layout without a sidebar: the ones `kept`, in their order, then those that have to be
 * there. A helper has none, since its commander's stands for the crew, and neither has a deleted thread. */
export const tabsOf = <R extends Row>(groups: ReturnType<typeof groupsOf<R>>, kept: ReadonlyArray<string>, open: string | undefined): ReadonlyArray<Crew<R>> => {
  const crews = groups.flatMap(({ crews }) => crews)
  return [...new Set([...kept, ...neededTabs(groups, open)].flatMap((id) => crews.find((crew) => isIn(crew, id)) ?? []))]
}
/** The tab that shows once `closed` is gone: the next one, or else the one before. */
export const tabAfter = (tabs: ReadonlyArray<string>, closed: string): string | undefined => {
  const at = tabs.indexOf(closed)
  return tabs[at + 1] ?? tabs[at - 1]
}

/** What a tab says, in short: what its crew needs from the person, or else the worst health in it while it
 * works, or else how many helpers work. */
export const tabState = <R extends Row>({ need, group, helpers }: Crew<R>, healthOf: (thread: ThreadSummary) => Health | undefined): { readonly need?: Need; readonly words: string } => {
  if (need) return { need, words: "" }
  if (group !== "working") return { words: "" }
  const threads = helpers.map(({ thread }) => thread)
  const [word] = byHealth(threads, healthOf).map(healthOf)
  if (word !== undefined && rankOf(word) < rankOf("Steady")) return { words: `${threads.filter((helper) => healthOf(helper) === word).length} ${word.toLowerCase()}` }
  const working = threads.filter(({ state }) => state === "running").length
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

// ---------------------------------------------------------------- Work

/** How long an agent worked, `ms`, short or `inWords` for a screen reader. Any work is at least a second. */
export const workTime = (ms: number, inWords = false) => {
  const seconds = Math.floor(ms / 1000)
  const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60]
  const unit = (count: number, short: string, long: string) => `${count} ${inWords ? long + (count === 1 ? "" : "s") : short}`
  return seconds < 60 ? unit(Math.max(1, seconds), "s", "second")
    : [...(hours ? [unit(hours, "h", "hour")] : []), ...(minutes ? [unit(minutes, "min", "minute")] : [])].join(" ")
}
/** How long one turn or action lasted, in `seconds`. They say little after ten minutes, so they are left out. */
export const took = (seconds: number) => {
  const rest = Math.floor(seconds) % 60
  return workTime(seconds * 1000) + (seconds >= 60 && seconds < 600 && rest ? ` ${rest} s` : "")
}
/** How many more milliseconds of work change what `workTime` says of `ms`. */
export const untilNext = (ms: number) => {
  const unit = ms < 60_000 ? 1000 : 60_000
  return unit - ms % unit
}

/** A number of tokens, short or `inWords`. */
export const tokenCount = (tokens: number, inWords = false) => {
  if (tokens < 1000) return String(tokens)
  // What would round to a thousand thousands is a million.
  if (tokens < 999_500) return Math.round(tokens / 1000) + (inWords ? " thousand" : "k")
  const [size, short, long] = tokens < 999_500_000 ? [1e6, "M", " million"] as const : [1e9, "B", " billion"] as const
  const count = tokens / size
  return Number(count.toFixed(count < 99.95 ? 1 : 0)) + (inWords ? long : short)
}
export const tokenWords = (tokens: number, inWords = false) => tokenCount(tokens, inWords) + (tokens === 1 ? " token" : " tokens")

type Work = Pick<ThreadSummary, "worked" | "workingSince" | "tokens" | "cached">
/** What some threads worked and used together. */
export interface Spent {
  readonly worked: number
  /** Since when each one that works now does. */
  readonly since: ReadonlyArray<number>
  readonly tokens: number
  /** Only when it is known of every thread that used tokens. */
  readonly cached: number | undefined
}
/** The sum over `threads`, or nothing when none of them has started. */
export const spentBy = (threads: ReadonlyArray<Work>): Spent | undefined => {
  const total = (numbers: ReadonlyArray<number | undefined>) => numbers.reduce<number>((sum, number = 0) => sum + number, 0)
  const used = threads.filter(({ tokens }) => tokens)
  const spent = {
    worked: total(threads.map(({ worked }) => worked)),
    since: threads.flatMap(({ workingSince }) => workingSince ?? []),
    tokens: total(used.map(({ tokens }) => tokens)),
    cached: used.length === 0 || used.some(({ cached }) => cached === undefined) ? undefined : total(used.map(({ cached }) => cached)),
  }
  return spent.worked || spent.since.length || spent.tokens ? spent : undefined
}
/** How long they worked by `now`. Without a `now`, up to when they last began. */
export const workedBy = ({ worked, since }: Spent, now: number | undefined) =>
  worked + since.reduce((sum, from) => sum + (now === undefined ? 0 : Math.max(0, now - from)), 0)
