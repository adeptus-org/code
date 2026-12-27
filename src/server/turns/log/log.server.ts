import { Match, Schema } from "effect"
import { wire, type Choice, type Entry, type TurnEvent } from "../../../model/turn"
import { defaultEffort } from "../../../model/threads"
import type { Into } from "../../git/worktree.server"

// What a thread's log says of its prompts, its name and its place in a conversation. The other files here build on it.
// Their functions read the entries alone, so a restart finds the same answers.

export interface Log {
  readonly entries: ReadonlyArray<Entry>
  /** True once the last entry, `done` or `failed`, is in. */
  readonly over: boolean
}
export type Prompt = Extract<TurnEvent, { _tag: "prompt" }>
/** What a turn is asked, and by whom. */
export interface Request extends Pick<Prompt, "about" | "conversation" | "decision" | "due" | "forwarded" | "from" | "gated" | "line" | "notices" | "parent" | "queued" | "results" | "resumes" | "anyway" | "stops" | "unready" | "worktree"> {
  readonly prompt: string
  readonly choice: Choice
  /** How many messages between threads led here: 0 when a person asked. */
  readonly hops: number
  /** The threads that wait for an answer by `send_message`. */
  readonly senders?: ReadonlyArray<string>
  /** The command the user approved with this prompt. */
  readonly approved?: string
  /** Whether the log has this prompt already, from before a restart. */
  readonly again?: boolean
}

/** The parts of the newest turn's reply, in order. */
export const replyParts = ({ entries }: Log) =>
  entries
    .slice(entries.findLastIndex(({ event }) => event._tag === "prompt") + 1)
    .reduce<ReadonlyArray<string>>(
      (parts, { event }) =>
        Match.value(event).pipe(
          Match.tag("text-start", () => [...parts, ""]),
          Match.tag("text", ({ text }) => (parts.length ? [...parts.slice(0, -1), parts.at(-1) + text] : [text])),
          Match.orElse(() => parts),
        ),
      [],
    )
/** The newest turn's reply, as the page draws it. */
export const lastReply = (log: Log) => replyParts(log).join("\n\n").trim()

/** Each turn's own entries, from its prompt to the next one. */
export const turnsOf = (entries: ReadonlyArray<Entry>) => {
  const starts = entries.flatMap(({ event }, index) => (event._tag === "prompt" ? [index] : []))
  return starts.map((start, i) => entries.slice(start, starts[i + 1]))
}
export const promptsOf = (entries: ReadonlyArray<Entry>) => entries.flatMap(({ event }) => (event._tag === "prompt" ? [event] : []))
export const parentOf = (entries: ReadonlyArray<Entry>) => promptsOf(entries)[0]?.parent
/** The branch of the conversation that a thread leads or helps, if that has one. Its first prompt says so for
 * good, whatever the switch is now. */
export const conversationIn = (entries: ReadonlyArray<Entry>) => promptsOf(entries)[0]?.conversation
/** The conversation that a helper's work goes into, if that has a branch of its own. */
export const intoOf = (entries: ReadonlyArray<Entry>): Into | undefined => {
  const [lead, branch] = [parentOf(entries), conversationIn(entries)]
  return lead === undefined || branch === undefined ? undefined : { lead, branch }
}
/** Whether a thread helps in its conversation's worktree, which it shares with its commander and the other helpers.
 * Builders from before that have one of their own. */
export const isShared = (entries: ReadonlyArray<Entry>) => intoOf(entries) !== undefined && promptsOf(entries)[0]?.worktree !== true

/** The name that a thread was given, if it was. */
export const givenOf = (entries: ReadonlyArray<Entry>) => entries.flatMap(({ event }) => (event._tag === "title" ? [event.text] : [])).at(-1)
export const titleOf = (entries: ReadonlyArray<Entry>) =>
  givenOf(entries) ?? promptsOf(entries)[0]?.text ?? ""
export const nameOf = (entries: ReadonlyArray<Entry>) => titleOf(entries).split("\n")[0]!.trim()

/** What the person wrote that the agent read in the middle of a turn. */
export const readsOf = (entries: ReadonlyArray<Entry>) => entries.flatMap(({ event }) => (event._tag === "read" ? [event] : []))
/** What its commander wrote that a helper read in the middle of a turn. */
export const heardOf = (entries: ReadonlyArray<Entry>) => entries.flatMap(({ event }) => (event._tag === "heard" ? [event.from] : []))
/** What its commander wrote to a helper that was busy and it hasn't read yet, oldest first. A Stop by the person takes
 * that back. */
export const postedOf = (entries: ReadonlyArray<Entry>) => {
  const read = new Set([...promptsOf(entries).flatMap(({ from = [] }) => from), ...heardOf(entries)].map(({ thread, at }) => `${thread} ${at}`))
  return entries.slice(entries.findLastIndex(({ event }) => event._tag === "halted" && event.by !== "commander") + 1)
    .flatMap(({ event }) => (event._tag === "posted" && !read.has(`${event.from.thread} ${event.from.at}`) ? [event] : []))
}
/** What the person wrote while the thread worked and it hasn't read yet, oldest first. */
export const queuedOf = (entries: ReadonlyArray<Entry>) => {
  const read = new Set([...promptsOf(entries).map(({ queued }) => queued), ...readsOf(entries).map(({ id }) => id)])
  return entries.flatMap(({ event }) => (event._tag === "queued" && !read.has(event.id) ? [event] : []))
}

/** The calls of the newest turn that still run, oldest first, each with when it began. */
export const openCalls = (entries: ReadonlyArray<Entry>) => {
  const open = new Map<string, { readonly id: string; readonly name: string; readonly detail: string; readonly at: number }>()
  for (const { at, event } of entries.slice(Math.max(0, entries.findLastIndex(({ event }) => event._tag === "prompt")))) Match.value(event).pipe(
    Match.tag("tool", ({ id, name, detail }) => { open.set(id, { id, name, detail, at }) }),
    Match.tag("tool-done", ({ id }) => { open.delete(id) }),
    Match.tag("cut", ({ steps }) => { for (const id of steps) open.delete(id) }),
    Match.orElse(() => undefined),
  )
  return [...open.values()]
}

/** The newest entry of a turn, past any rename, what became of its work and a question, which the server can ask after it. */
export const lastTurnEntry = (entries: ReadonlyArray<Entry>) => entries.findLast(({ event }) => event._tag !== "title" && event._tag !== "landed" && event._tag !== "queued" && event._tag !== "posted" && event._tag !== "passed" && event._tag !== "goal" && event._tag !== "halted" && event._tag !== "spent" && event._tag !== "checked" && event._tag !== "merge" && event._tag !== "away" && event._tag !== "closed" && event._tag !== "crew" && event._tag !== "begun" && event._tag !== "worked" && event._tag !== "aside" && event._tag !== "verdict" && event._tag !== "ask" && event._tag !== "out" && event._tag !== "unasked")

/** What the server does for a thread runs as the person last asked it to, not in a mode that another
 * thread's message lowered it to. */
export const ownChoice = (entries: ReadonlyArray<Entry>): Choice => {
  const prompts = promptsOf(entries)
  const { mode, model, effort } = prompts.findLast(({ forwarded }) => !forwarded) ?? prompts.at(-1)!
  return { mode, model, effort: effort ?? defaultEffort }
}

/** Whether another helper's message alone started a turn of a helper. Such a turn belongs to the crew of
 * `lead`, which hears of it only when something came of it. */
export const isAside = ({ from = [] }: Pick<Prompt, "from">, lead: string) =>
  from.length > 0 && !from.some(({ thread, answers }) => thread === lead || answers !== undefined)

export const encodeEntry = Schema.encodeSync(wire)
export const decodeEntry = Schema.decodeUnknownOption(wire)

/** The thread that leads the conversation of the one with `entries`, if that has a branch of its own. */
export const leadOf = (entries: ReadonlyArray<Entry>, id: string) => conversationIn(entries) === undefined ? undefined : parentOf(entries) ?? id
