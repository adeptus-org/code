import type { Entry } from "../../../model/turn"
import { lastTurnEntry } from "./log.server"
import { landedOf } from "./work.server"

// Whether a turn was cut short, by whom and why.

/** Who stopped the thread since its newest prompt, and when. */
export const haltOf = (entries: ReadonlyArray<Entry>) => {
  const index = entries.findLastIndex(({ event }) => event._tag === "prompt")
  const halt = entries.slice(index + 1).find(({ event }) => event._tag === "halted")
  return halt?.event._tag === "halted" ? { by: halt.event.by, at: (entries[index]?.began ?? 0) + halt.at * 1000 } : undefined
}

/** Whether the person ended it, alone or with its crew. It then stays so until they want it to go on. */
export const isByPerson = (halt: ReturnType<typeof haltOf>) => halt !== undefined && halt.by !== "commander"

/** When a thread that the person had stopped last went on. */
export const againOf = (entries: ReadonlyArray<Entry>) => {
  const halt = entries.findLastIndex(({ event }) => event._tag === "halted" && event.by !== "commander")
  return halt < 0 ? undefined : entries.slice(halt).find(({ event }) => event._tag === "prompt")?.began
}

/** Why a turn was cut short. A result cut short by a restart is delivered; one that Stop on the
 * asking thread cancelled is not, since a person ended that work. */
export const stopped = "Stopped."
export const restarted = "Stopped when the server restarted."
export const cancelled = "Stopped with the thread that asked for it."
export const halted = "Stopped by its commander."
export const stoppedMerge = "It was stopped before the merge."
export const haltedMerge = "The commander stopped it before the merge."
export const cancelledMerge = "It was stopped with its crew before the merge."
export const personMerge = "The user stopped it before the merge."
export const reasonOf = (entries: ReadonlyArray<Entry>) => {
  const last = lastTurnEntry(entries)?.event
  return last?._tag === "failed" ? last.reason : undefined
}
/** Whether a turn was cut short by someone, rather than stopped once it had ended. */
export const isCut = (turn: ReadonlyArray<Entry>) => {
  const reason = reasonOf(turn)
  return reason === cancelled || reason === halted || [haltedMerge, cancelledMerge, personMerge].includes(landedOf(turn)?.reason ?? "")
    || (haltOf(turn) !== undefined && (reason === stopped || reason === restarted))
}
/** Whether someone stopped the thread. What agents owe it then waits for its next turn, which only a
 * message starts. Logs from before `halted` only say it of a turn or its merge. */
export const isStopped = (entries: ReadonlyArray<Entry>) => {
  const reason = reasonOf(entries)
  return haltOf(entries) !== undefined || (reason !== restarted && reason?.startsWith("Stopped") === true) || [stoppedMerge, haltedMerge].includes(landedOf(entries)?.reason ?? "")
}
