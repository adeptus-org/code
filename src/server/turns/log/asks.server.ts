import type { Entry } from "../../../model/turn"
import type { Ask } from "../../../model/threads"
import { parentOf, promptsOf, readsOf } from "./log.server"

// What a thread asked, of the person or of other threads, and still waits for.

/** The question that waits for the user. Only their own prompt answers it: a helper's result can
 * start another turn meanwhile. So can what they wrote before it was asked, or about a helper. A command waits for a yes
 * or a no, and what they wrote while the agent worked is neither, whether that read it at once or in its next turn. */
export const askOf = (entries: ReadonlyArray<Entry>): Ask | undefined => {
  const index = entries.findLastIndex(({ event }) => event._tag === "ask")
  const event = entries[index]?.event
  const before = new Set(entries.slice(0, Math.max(0, index)).flatMap(({ event }) => (event._tag === "queued" ? [event.id] : [])))
  const answered = promptsOf(entries.slice(index + 1)).some(({ forwarded, queued, about }) => !forwarded && about === undefined && !(queued && (before.has(queued) || (event?._tag === "ask" && event.command !== undefined))))
    || (event?._tag === "ask" && event.command === undefined && readsOf(entries.slice(index + 1)).some(({ id, about }) => about === undefined && !before.has(id)))
  // Stopping a helper takes back what it asked.
  const withdrawn = parentOf(entries) !== undefined && entries.slice(index + 1).some(({ event }) => event._tag === "halted" && event.by !== "commander")
  const off = event?._tag === "ask" && event.job !== undefined && entries.slice(index + 1).some((later) => later.event._tag === "crew" && !later.event.jobs.some(({ id, on }) => id === event.job && on))
  const unasked = entries.slice(index + 1).some(({ event }) => event._tag === "unasked")
  return event?._tag === "ask" && !answered && !withdrawn && !off && !unasked ? { question: event.question, recommended: event.recommended, others: event.others, command: event.command } : undefined
}
export const askedAtOf = (entries: ReadonlyArray<Entry>) => {
  const index = entries.findLastIndex(({ event }) => event._tag === "ask")
  const began = entries.slice(0, index + 1).findLast(({ event }) => event._tag === "prompt")?.began
  return began === undefined ? undefined : began + entries[index]!.at * 1000
}

/** What a thread asked others and still waits for, oldest first. Only an answer to that question, or
 * word that none comes, ends the wait: a turn since then can be about something else. So does a Stop by
 * the person. */
export const waitsOf = (entries: ReadonlyArray<Entry>) => {
  const halt = entries.findLastIndex(({ event }) => event._tag === "halted" && event.by !== "commander")
  // The turn can still have asked something while it was being stopped.
  const next = halt < 0 ? 0 : entries.findIndex(({ event }, index) => index > halt && event._tag === "prompt")
  const since = next < 0 ? [] : entries.slice(next)
  const answered = new Set(promptsOf(since).flatMap(({ from = [] }) => from.map(({ thread, answers }) => `${thread} ${answers}`)))
  return since.flatMap(({ event }) => event._tag === "asked" && !answered.has(`${event.thread} ${event.at}`) ? [event] : [])
}
