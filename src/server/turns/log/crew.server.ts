import { Option } from "effect"
import { completeJobs, onlyReads } from "../../../model/crew"
import { looksOf, rangesOf, type Crewed } from "../../../model/gates"
import { briefOf } from "../../../model/health"
import type { Result } from "../../../model/prompt"
import type { Entry } from "../../../model/turn"
import type { Jobs } from "../../../model/threads"
import { lastTurnEntry, promptsOf } from "./log.server"
import { sinceCut } from "./resumes.server"

// The plan, the report and the jobs of a conversation, and what a tester or a reviewer said.

/** A commander's newest plan and report. */
export const planOf = (entries: ReadonlyArray<Entry>) => {
  const event = entries.findLast(({ event }) => event._tag === "plan")?.event
  return event?._tag === "plan" ? event.steps : []
}
export const reportOf = (entries: ReadonlyArray<Entry>) => {
  const index = entries.findLastIndex(({ event }) => event._tag === "report")
  const event = entries[index]?.event
  const began = entries.slice(0, Math.max(0, index)).findLast(({ event }) => event._tag === "prompt")?.began
  return event?._tag === "report" && began !== undefined ? { text: event.text, at: began + entries[index]!.at * 1000 } : undefined
}

/** The jobs of the conversation that a commander's log tells of, if it does. Those from before there were jobs don't. */
export const jobsIn = (entries: ReadonlyArray<Entry>) => {
  const event = entries.findLast(({ event }) => event._tag === "crew")?.event
  return event?._tag === "crew" ? completeJobs(event.jobs) : undefined
}
/** Whether the newest jobs in the log are none that the domain decided. An older version of the app wrote them, which knows
 * no domain, and leaves out the mark. */
export const isUndecided = (entries: ReadonlyArray<Entry>) => {
  const event = entries.findLast(({ event }) => event._tag === "crew")?.event
  return event?._tag === "crew" && event.decided !== true
}
/** The jobs that `provider`'s session of a commander was last told of. None if it has no session, and
 * undefined jobs if its log doesn't say. */
export const toldJobs = (entries: ReadonlyArray<Entry>, provider: "claude" | "codex") => {
  const began = entries.findLastIndex(({ event }) => event._tag === "start" && event.provider === provider)
  if (began < 0) return Option.none<Jobs | undefined>()
  return Option.some(jobsIn(entries.slice(0, entries.findLastIndex(({ event }, index) => index < began && event._tag === "prompt"))))
}

/** What a turn of a job that only reads and runs said of the work, or that it was to say so and didn't. Undefined when
 * nobody expects it, such as of a turn that was cut short or waits for an answer. */
export const verdictOf = (entries: ReadonlyArray<Entry>, turn: ReadonlyArray<Entry>): Result["verdict"] => {
  const brief = briefOf(entries)
  if (!onlyReads(brief) || promptsOf(turn)[0]?.lined !== true) return undefined
  const said = sinceCut(entries.slice(0, entries.indexOf(turn.at(-1)!) + 1)).findLast(({ event }) => event._tag === "verdict")?.event
  const last = lastTurnEntry(turn)?.event
  if (last?._tag !== "done" || !last.ok) return undefined
  if (said?._tag === "verdict") return { ok: said.ok, text: said.text }
  if (brief?.job?.starts === undefined || turn.some(({ event }) => event._tag === "asked" || event._tag === "ask")) return undefined
  // What it said of the same commit before still holds.
  const head = turn.findLast(({ event }) => event._tag === "begun")?.event
  const before = pastOf(entries).looks.findLast((look) => head?._tag === "begun" && look.head === head.head)
  return before === undefined || before.outcome === "silent" ? {} : { ok: before.outcome === "pass", text: before.text }
}
/** What a helper's log says of its work and what it found, for as long as that log is the newest. */
const pasts = new WeakMap<ReadonlyArray<Entry>, Pick<Crewed, "works" | "looks">>()
export const pastOf = (entries: ReadonlyArray<Entry>) => {
  // The work of a builder from before there were these jobs never waits for one.
  const past = pasts.get(entries) ?? { works: briefOf(entries)?.job?.starts === undefined ? [] : rangesOf(entries), looks: looksOf(entries) }
  pasts.set(entries, past)
  return past
}
