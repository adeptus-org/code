import type { Context, Deferred, Effect, Fiber, SubscriptionRef } from "effect"
import type { Message } from "../../model/prompt"
import type { Choice, Entry } from "../../model/turn"
import { lesserMode, type Limit, type StoppedBy } from "../../model/threads"
import type { Mail } from "../agents/mail.server"
import type { Facts } from "../git/worktree.server"
import type { Refused } from "../refused.server"
import { onlyReads } from "../../model/crew"
import { briefOf } from "../../model/health"
import { conversationIn, type Log, postedOf, promptsOf, type Request } from "./log/log.server"
import { jobPrompt } from "./notes.server"

// A thread while the server has it: its log, and what isn't kept on disk.

/** A thread: its turns share one log, each starting with a `prompt` entry. */
export interface Run {
  readonly modified?: number
  /** Fails, with what to tell the reader, while the thread's file can't be read. */
  readonly log: Effect.Effect<SubscriptionRef.SubscriptionRef<Log>, Refused>
  /** How many connections are reading the log now. */
  readonly readers: SubscriptionRef.SubscriptionRef<number>
  /** The latest turn, running or ended. */
  fiber?: Fiber.Fiber<void>
  /** How many messages between threads led to the newest turn: 0 when a person asked for it. */
  hops?: number
  /** Where the DevTools of the newest turn's dev server answer, if that turn may use them. */
  devtools?: string | undefined
  /** A command the user approved for the newest turn, until it runs. */
  approved?: string
  /** Exists only while this thread takes messages into its turns. A Stop cancels them. A restart keeps only what its
   * commander sent, which the log has too. */
  inbox?: Array<{ readonly id: string; prompt: string; message: Message; hops: number; mode: Choice["mode"]; parent?: string; /** Whether its step is ended for this. */ readonly now?: boolean }>
  /** How the agent at work, which runs as `choice`, gets what the person writes meanwhile. */
  mail?: { readonly choice: Choice; readonly box: Context.Service.Shape<typeof Mail> } | undefined
  /** What it hasn't read yet, while its commander stops it to have it read that at once. */
  unread?: Run["inbox"]
  /** The message in its queue that its turn is being ended for, since that asks for another mode, model or effort. */
  yields?: string | undefined
  /** Who is stopping it, until that is done. Nothing starts in it meanwhile. */
  halting?: StoppedBy | undefined
  /** What git last said of the conversation that it leads, and of which commits and edits. */
  facts?: Facts
  /** The merges that git was asked about for that. */
  asked?: ReadonlyArray<string>
  /** Whether its branch has only the main branch new since a commit, by both commits. That never changes. */
  still?: Map<string, boolean>
  read?: string
  /** How often git was asked about it. */
  looks?: number
  /** Set when something in its crew ended, until git was asked again: what git last said can be wrong by now. */
  stale?: object | undefined
  /** Set while git doesn't answer: since when, what it said, and whether that has gone on for long enough to say so. */
  doubt?: { readonly since: number; readonly said: string; readonly told: boolean } | undefined
  /** How many times it is being seen now whether something follows by itself, such as its checks: after something in
   * its crew ended, and after files changed. */
  deciding?: number
  glancing?: number
  /** Whether a page was told that it works only because of `glancing`, so it has to hear when that is over. */
  glanced?: boolean
  /** The checks of that conversation, and the merge after them. Whatever starts in its crew ends them. */
  checking?: { fiber?: Fiber.Fiber<void>; /** Whether the person asked for the merge. */ readonly merge: boolean } | undefined
  /** Set while a merge that the person asked for just now is looked at, before that work starts. */
  pressed?: boolean
  /** Set while its turn waits in the line of its conversation. Whoever gives it the worktree completes it. */
  place?: Deferred.Deferred<void>
  /** For a thread that leads a conversation: why the line didn't move when it was last looked at, though nobody works
   * in the worktree. */
  hold?: { readonly why: "edits" | "plan"; readonly reason: string; /** The plan that ran out. */ readonly limit?: Limit } | undefined
  /** True once the thread is being deleted, so nothing starts in it any more. */
  removed?: boolean
  /** Set from the moment a turn is asked for until it ends, so two follow-ups sent at once
   * can't both start: the second sees it before either has yielded. */
  claimed?: boolean
}

/** The threads that asked something of the one with `entries`, which may now not answer any more. */
export const askersOf = (entries: ReadonlyArray<Entry>, inbox: Run["inbox"] = []) =>
  new Set([...promptsOf(entries).flatMap(({ from = [] }) => from), ...inbox.map(({ message }) => message)].flatMap(({ thread, asks }) => asks ? [thread] : []))

/** What the commander `run` hasn't been told of why its line waits. Once is enough until something else happens. */
export const holdOf = (run: Run, entries: ReadonlyArray<Entry>, next: { readonly id: string; readonly log: Log } | undefined) => {
  const { mode, line } = promptsOf(entries).at(-1) ?? {}
  const { hold } = run
  if (hold === undefined || next === undefined || mode === "plan") return undefined
  if (hold.why === "edits") return line?.thread !== next.id ? { thread: next.id, reason: hold.reason } : undefined
  // Nothing it does changes that a plan ran out, so it hears of it once for each turn that waits.
  const asked = next.log.entries.findLastIndex(({ event }) => event._tag === "prompt")
  const told = next.log.entries.slice(asked).some(({ event }) => event._tag === "out") || entries.some(({ began = 0, event }) =>
    event._tag === "prompt" && event.line?.plan === true && event.line.thread === next.id && began >= (next.log.entries[asked]?.began ?? 0))
  return told ? undefined : { thread: next.id, reason: hold.reason, plan: true, ...(hold.limit?.until !== undefined && { until: hold.limit.until }) }
}

/** What more work from its commander, thread `from`, says to the helper with `entries`. */
export const moreWork = (entries: ReadonlyArray<Entry>, from: string, text: string, mode: Choice["mode"]) =>
  jobPrompt(from, text, promptsOf(entries)[0]?.worktree, { testsOnly: onlyReads(briefOf(entries)), plans: mode === "plan" }, conversationIn(entries))
/** What waits for the helper with `entries` from an earlier turn or server, apart from what its next prompt is `from`. */
export const kept = (entries: ReadonlyArray<Entry>, from: ReadonlyArray<Message> = []): NonNullable<Run["inbox"]> =>
  postedOf(entries).filter((posted) => !from.some(({ thread, at }) => thread === posted.from.thread && at === posted.from.at))
    .map(({ id, from: message, hops, mode }) => ({ id, prompt: moreWork(entries, message.thread, message.text, mode), message, hops, mode, parent: message.thread }))

/** The turn for messages that waited for a thread, which last ran as `choice`. */
export const together = (batch: NonNullable<Run["inbox"]>, choice: Choice): Request => {
  const parent = batch.find(({ parent }) => parent)?.parent
  return {
    prompt: batch.map(({ prompt }) => prompt).join("\n\n"),
    choice: { model: choice.model, effort: choice.effort, mode: batch.map(({ mode }) => mode).reduce(lesserMode) },
    hops: Math.max(...batch.map(({ hops }) => hops)),
    forwarded: true,
    from: batch.map(({ message }) => message),
    parent,
    // A job's result goes back on its own, so only other senders wait for a message.
    senders: [...new Set(batch.filter(({ message }) => message.thread !== parent && message.answers === undefined).map(({ message }) => message.thread))],
  }
}
