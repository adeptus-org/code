import { maxTries } from "../../../model/main"
import type { Choice, Entry } from "../../../model/turn"
import { defaultEffort } from "../../../model/threads"
import { conversationIn, isAside, isShared, lastTurnEntry, parentOf, type Prompt, promptsOf, type Request, turnsOf } from "./log.server"
import { askOf, waitsOf } from "./asks.server"
import { landedOf } from "./work.server"
import { haltOf, reasonOf, restarted } from "./stops.server"

// Turns that a plan that ran out or a restart cut off, or that failed the checks, and how they go on.

/** Whether the newest turn goes on with one that a restart of the server cut off. */
export const cutOff = (entries: ReadonlyArray<Entry>) => promptsOf(entries).at(-1)?.resumes?.restart === true
/** What ran out, if that ended a turn. */
export const outOf = (turn: ReadonlyArray<Entry>) => {
  const last = lastTurnEntry(turn)?.event
  return last?._tag === "failed" ? last.limit : undefined
}
/** The newest turn of a thread if it was cut off because its plan ran out, and when. What other helpers asked it since
 * doesn't count. It is over once someone stopped the thread or set its work aside. */
export const cutOf = (entries: ReadonlyArray<Entry>) => {
  const lead = parentOf(entries)
  const turn = turnsOf(entries).findLast((turn) => lead === undefined || !isAside(promptsOf(turn)[0]!, lead))
  const limit = turn && outOf(turn)
  if (turn === undefined || limit === undefined) return undefined
  if (entries.slice(entries.indexOf(turn[0]!)).some(({ event }) => event._tag === "halted" || event._tag === "aside")) return undefined
  return { prompt: promptsOf(turn)[0]!, limit, at: (turn[0]!.began ?? 0) + lastTurnEntry(turn)!.at * 1000 }
}
/** Whether a thread goes on by itself once its plan is back. A turn that the person asked for waits for them. */
export const isParked = (entries: ReadonlyArray<Entry>) => cutOf(entries)?.prompt.forwarded === true
/** The turn that goes on with the one that `asked` began, on `model` if the person picked another. */
export const resumption = (asked: Prompt, how: Partial<Choice> = {}, leads = false): Pick<Request, "prompt" | "choice" | "forwarded" | "unready" | "resumes" | "anyway"> => ({
  prompt: `Note from the server: ${how.model === undefined ? "your plan ran out and is back now, so you go on." : "the plan for your model ran out or isn't connected. The user has you go on with the model that you run on now."} ` +
    "What you did before is kept. " + (leads ? "Helpers that waited for the same plan go on by themselves too, so don't ask the user about those any more. " : "") + "If you had begun, look at where you stopped first, with git status and git log when you change code. Then finish what you were asked.",
  choice: { mode: asked.mode, model: how.model ?? asked.model, effort: how.effort ?? asked.effort ?? defaultEffort },
  forwarded: true, unready: asked.unready, resumes: { ...(how.model !== undefined && { model: how.model }) }, ...(how.model !== undefined && { anyway: true }),
})
/** The same for one that `asked` began and a restart of the server cut off. */
export const afterRestart = (asked: Prompt): Pick<Request, "prompt" | "choice" | "forwarded" | "unready" | "resumes" | "anyway"> => ({
  prompt: "Note from the server: it restarted and cut your turn off, so you go on now. What you did is kept, also what isn't committed. Look at where you stopped first, with git status and git log, then finish what you were asked.",
  choice: { mode: asked.mode, model: asked.model, effort: asked.effort ?? defaultEffort },
  forwarded: true, unready: asked.unready, resumes: { restart: true }, anyway: asked.anyway,
})
/** So often in a row a restart may cut a helper off before the commander sees to it, though it worked in between. A turn that
 * ends the server itself would else do that for ever. */
const maxRestarts = 5
/** The newest turn of a helper in a conversation with a branch if a restart of the server cut it off, and `times`: how often in a
 * row, without a commit or a goal in between. It `rests` once that is no use any more: it did nothing between two of them, or
 * it was cut off too often. As in `cutOf`, what other helpers asked doesn't count, and someone who stopped it ends it. */
export const restartOf = (entries: ReadonlyArray<Entry>) => {
  const lead = parentOf(entries)
  if (lead === undefined || conversationIn(entries) === undefined) return undefined
  const turns = turnsOf(entries).filter((turn) => !isAside(promptsOf(turn)[0]!, lead))
  const last = turns.at(-1)
  if (last === undefined || reasonOf(last) !== restarted) return undefined
  if (entries.slice(entries.indexOf(last[0]!)).some(({ event }) => event._tag === "halted" || event._tag === "aside")) return undefined
  const lasting = (turn: ReadonlyArray<Entry>) => turn.some(({ event }) => (event._tag === "worked" && event.from !== event.to) || (event._tag === "goal" && event.done))
  let times = 1
  while (promptsOf(turns.at(-times)!)[0]!.resumes?.restart && !lasting(turns.at(-times)!)) times++
  const idle = !last.some(({ event }) => event._tag === "text" || event._tag === "tool-done")
  return { prompt: promptsOf(last)[0]!, times, rests: (times > 1 && idle) || times >= maxRestarts }
}
/** Whether a helper that a restart cut off goes on by itself. */
export const isBack = (entries: ReadonlyArray<Entry>) => restartOf(entries)?.rests === false
/** The entries up to the end of the newest turn, from the first of those that it goes on with after a restart. */
export const sinceCut = (entries: ReadonlyArray<Entry>) => {
  const turns = turnsOf(entries)
  let first = turns.length - 1
  while (first > 0 && promptsOf(turns[first]!)[0]?.resumes?.restart) first--
  return turns.slice(Math.max(0, first)).flat()
}
/** Why a builder that shares the worktree gets its work back by itself, if it does, and how many times in a row it
 * failed. It doesn't while it waits for an answer, or once it had its tries. */
export const givenBack = (entries: ReadonlyArray<Entry>) => {
  const landed = landedOf(entries)
  if (landed?.ok !== false || !isShared(entries) || haltOf(entries) !== undefined || askOf(entries) !== undefined || waitsOf(entries).length > 0) return undefined
  // One that was cut off because its plan ran out, or by a restart, is no try.
  const turns = turnsOf(entries).filter((turn) => outOf(turn) === undefined && reasonOf(turn) !== restarted)
  let tries = 1
  while (promptsOf(turns.at(-tries) ?? [])[0]?.unready !== undefined) tries++
  return tries >= maxTries ? undefined : { reason: landed.reason ?? "", tries }
}
