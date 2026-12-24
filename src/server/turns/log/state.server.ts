import { Match } from "effect"
import { onlyReads } from "../../../model/crew"
import { briefOf } from "../../../model/health"
import { maxTries } from "../../../model/main"
import type { Message } from "../../../model/prompt"
import type { Entry } from "../../../model/turn"
import type { ThreadState, Worktree } from "../../../model/threads"
import { isShared, lastTurnEntry, type Log, parentOf, promptsOf } from "./log.server"
import { askedAtOf, askOf } from "./asks.server"
import { asideOf, landedOf, mergedOf, mergingOf, openedAt, standingOf, unlanded } from "./work.server"
import { haltOf, stoppedMerge } from "./stops.server"

// How a thread stands now, as the pages show it.

/** Whether the newest turn waits in the line of its conversation, and nobody has ended it. */
export const isWaiting = (entries: ReadonlyArray<Entry>) => {
  const turn = entries.slice(Math.max(0, entries.findLastIndex(({ event }) => event._tag === "prompt")))
  return turn[0]?.event._tag === "prompt" && turn[0].event.lined === true && !turn.some(({ event }) => event._tag === "begun" || event._tag === "failed" || event._tag === "done")
}

/** Whether the tab of the thread with `entries` is closed. It is back once the thread, or a helper of its `crew`, needs
 * the person, and once they open it or write to it. */
export const closedOf = (entries: ReadonlyArray<Entry>, crew: ReadonlyArray<Log>) => {
  const index = entries.findLastIndex(({ event }) => event._tag === "closed")
  const event = entries[index]?.event
  if (event?._tag !== "closed" || !event.closed) return false
  const since = entries.slice(index + 1)
  return !since.some(({ event }) => Match.value(event).pipe(
    Match.tag("prompt", ({ forwarded }) => !forwarded),
    Match.tag("queued", "ask", () => true),
    Match.tag("done", ({ ok }) => !ok),
    Match.tag("failed", ({ reason }) => !reason.startsWith("Stopped")),
    Match.tag("landed", ({ ok }) => !ok),
    // After its last try the server waits for the person.
    Match.tag("checked", ({ ok }) => !ok && mergingOf(entries).tries >= maxTries),
    Match.orElse(() => false),
  )) && !crew.some((log) => askOf(log.entries) !== undefined && (askedAtOf(log.entries) ?? 0) > event.at)
}

/** How the newest turn itself went, or a turn given alone with its thread's `brief`, whoever stopped
 * the thread since. */
export const turnState = ({ entries, over, brief }: Log & { readonly brief?: Message | undefined }): ThreadState => {
  const last = lastTurnEntry(entries)?.event
  if (last?._tag === "prompt" || unlanded(entries, brief)) return "running"
  if (last?._tag === "done") return last.ok ? "done" : "failed"
  if (last?._tag === "failed") return last.reason.startsWith("Stopped") ? "stopped" : "failed"
  return over ? "failed" : "running"
}
export const stateOf = (log: Parameters<typeof turnState>[0]): ThreadState => {
  // It has the worktree until the server has looked at what it left there.
  if (openedAt(log.entries) !== undefined) return "running"
  const state = turnState(log)
  if (state !== "running" && asideOf(log.entries) !== undefined) return "stopped"
  // A thread of its own whose merge the person stopped has work that waits for them.
  return state !== "running" && haltOf(log.entries) !== undefined && landedOf(log.entries)?.reason !== stoppedMerge ? "stopped" : state
}

/** Where the work in the thread's worktree stands, if it has one, and what became of it. */
export const workOf = ({ entries }: Log, state: ThreadState): { readonly state: Worktree["state"]; readonly landed: ReturnType<typeof landedOf> } | undefined => {
  if (!(promptsOf(entries)[0]?.worktree || (isShared(entries) && promptsOf(entries).some(({ lined }) => lined))) || onlyReads(briefOf(entries))) return undefined
  const newest = state === "running" ? landedOf(entries) : standingOf(entries)
  // A turn that committed nothing, such as an answer to a question, leaves earlier work merged.
  const landed = newest?.ok && !newest.commit ? mergedOf(entries) ?? newest : newest
  return { landed, state: unlanded(entries) ? "merging" : landed === undefined ? "working" : landed.commit ? "merged" : landed.ok ? "unchanged" : "held" }
}

/** What `needIn` found in each log. A log is replaced when it changes, so an answer never gets old. */
const needs = new WeakMap<Log, ReturnType<typeof readNeed>>()
const readNeed = (log: Log) => {
  const state = stateOf(log)
  const work = workOf(log, state)
  const ask = askOf(log.entries)
  return { ask, state, worktree: work && { branch: "", state: work.state }, parent: parentOf(log.entries) }
}
/** What decides whether a thread needs the person, from its log alone. Cheap to ask again of a log that
 * hasn't changed. */
export const needIn = (log: Log) => {
  const known = needs.get(log) ?? readNeed(log)
  needs.set(log, known)
  return known
}
