import { Match } from "effect"
import type { Entry } from "../../../model/turn"
import type { ThreadState, ThreadSummary } from "../../../model/threads"
import { lastTurnEntry, type Log, turnsOf } from "./log.server"

// When a thread worked, for how long, and what that used.

/** When the person last wrote what the thread has read. What they wrote while it worked is older than
 * the turn that reads it. */
export const writtenAt = (entries: ReadonlyArray<Entry>) => {
  const prompt = entries.findLast(({ event }) => event._tag === "read" || (event._tag === "prompt" && !event.forwarded))
  const id = prompt?.event._tag === "prompt" ? prompt.event.queued : prompt?.event._tag === "read" ? prompt.event.id : undefined
  const index = id === undefined ? -1 : entries.findIndex(({ event }) => event._tag === "queued" && event.id === id)
  const began = entries.slice(0, Math.max(0, index)).findLast(({ event }) => event._tag === "prompt")?.began
  return began === undefined ? prompt?.began ?? 0 : began + entries[index]!.at * 1000
}

/** What a thread's agent worked and used over all its turns, as `ThreadSummary` tells it. */
export const effortOf = (entries: ReadonlyArray<Entry>): Pick<ThreadSummary, "worked" | "workingSince" | "tokens" | "cached"> => {
  const turns = turnsOf(entries).map((turn) => {
    let worked = 0
    // When it began to work, in seconds since the turn's start.
    let since: number | undefined
    let spent: { readonly tokens?: number | undefined; readonly cached?: number | undefined } = {}
    const rest = (at: number) => {
      worked += since === undefined ? 0 : (at - since) * 1000
      since = undefined
    }
    for (const { at, event } of turn) Match.value(event).pipe(
      Match.tag("start", () => { since ??= at }),
      Match.tag("waiting", "failed", () => rest(at)),
      Match.tag("spent", (now) => { spent = now }),
      Match.tag("done", (done) => {
        rest(at)
        // The agent's own count is often a bit less than the log's, which was on screen until now. The
        // total must not go back, so the longer one counts.
        worked = Math.max(worked, done.ms)
        if (done.tokens !== undefined) spent = done
      }),
      Match.orElse(() => undefined),
    )
    return { worked, since: since === undefined || turn[0]?.began === undefined ? undefined : turn[0].began + since * 1000, ...spent }
  })
  const told = turns.filter(({ tokens }) => tokens)
  return {
    worked: turns.reduce((sum, { worked }) => sum + worked, 0),
    workingSince: turns.at(-1)?.since,
    tokens: told.reduce((sum, { tokens = 0 }) => sum + tokens, 0),
    cached: told.length === 0 || told.some(({ cached }) => cached === undefined) ? undefined : told.reduce((sum, { cached = 0 }) => sum + cached, 0),
  }
}
/** When the newest turn began and when the thread was last active. A log from before turns had a time
 * only has its file's, `modified`. */
export const timesIn = ({ entries }: Log, modified: number | undefined) => {
  const began = entries.findLast(({ event }) => event._tag === "prompt")?.began ?? modified
  return { began, updated: began === undefined ? undefined : began + (lastTurnEntry(entries)?.at ?? 0) * 1000 }
}
export const isInactive = (state: ThreadState, updated: number | undefined, now: number) => state !== "running" && updated !== undefined && now - updated >= 72 * 3600_000
