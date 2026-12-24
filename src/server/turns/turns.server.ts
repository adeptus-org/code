import { dirname, isAbsolute, join, sep } from "node:path"
import { Cache, Clock, Context, Deferred, Duration, Effect, Exit, Fiber, FileSystem, Layer, Match, Option, Schedule, Schema, Scope, Semaphore, Stream, SubscriptionRef, type PlatformError } from "effect"
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiError, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { Accounts } from "../agents/accounts.server"
import { clip, toolsFor } from "../agents/agent.server"
import { claudeBrowser } from "../agents/browser.server"
import { builtInJobs, changeJob, completeJobs, crewLimit, isAway, isOwn, jobOf, mayDecide, newJobId, onlyReads, sameJobs, type JobChange, type JobWords } from "../../model/crew"
import { eventsOf } from "../../model/events"
import { fixable, requestsOf, troubleOf } from "../../model/groups"
import { claudeGuard, guardEnv, mainRiskOf, movesFiles, real, riskOf } from "../agents/guard.server"
import { choiceArgs, claudeCommand, claudeTurn, noEditArgs, readArgs } from "../agents/claude.server"
import { codexTurn } from "../agents/codex.server"
import { dueNote, failsNote, gatesOf, gateWords, looksOf, maxFails, rangesOf, sentence, unmetIn, verdictNote, type Crewed, type Gate, type Gates } from "../../model/gates"
import { continuation } from "./history.server"
import { actsOf, briefOf, circlesIn, actionsOf, goalsOf, limitIn, pulseOf, strayedIn, troublesIn } from "../../model/health"
import { isOut, limitFor, planNames, planOut, ranOut, whenBack, withLimit, withoutLimit } from "../../model/limits"
import { checkNote, maxTries, unchecked } from "../../model/main"
import { lastSentence, previewLine } from "../../model/markdown"
import { jobLines, standingInstructions } from "../agents/instructions.server"
import { sameStep } from "../../model/plan"
import { agentHeader, exchangesOf, namedIn, readPrompt, withOwnWords, type Due, type Message, type Notice, type Result } from "../../model/prompt"
import { WorkingTree } from "../git/tree.server"
import { doingNow } from "../../model/step"
import { alive, aliveEvery, backgroundCommands, feeds, pulsesWire, readOn, tags, terminal, unread, wire, type Choice, type Entry, type TurnEvent } from "../../model/turn"
import { defaultEffort, Jobs, lesserMode, Limits, pinnedModel, providerOf, type Ask, type Conversation, type ConversationMerge, type CrewView, type HelperName, type InLine, type Limit, type Model, type OpenThread, type Passed, type PlanStates, type PlanStep, type Pulses, type StoppedBy, type ThreadState, type ThreadSummary, type Worktree } from "../../model/threads"
import { branchOf, inTheWay, makeWorktrees, noTarget, resolveMarkers, worktreesDir, type Facts, type Home, type Into, type Survey, type Worktrees } from "../git/worktree.server"

interface Log {
  readonly entries: ReadonlyArray<Entry>
  /** True once the last entry, `done` or `failed`, is in. */
  readonly over: boolean
}
type Prompt = Extract<TurnEvent, { _tag: "prompt" }>
/** What a turn is asked, and by whom. */
interface Request extends Pick<Prompt, "about" | "conversation" | "decision" | "due" | "forwarded" | "from" | "gated" | "line" | "notices" | "parent" | "queued" | "results" | "resumes" | "anyway" | "stops" | "unready" | "worktree"> {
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
/** A thread: its turns share one log, each starting with a `prompt` entry. */
interface Run {
  readonly modified?: number
  /** Fails, with what to tell the reader, while the thread's file can't be read. */
  readonly log: Effect.Effect<SubscriptionRef.SubscriptionRef<Log>, string>
  /** How many connections are reading the log now. */
  readonly readers: SubscriptionRef.SubscriptionRef<number>
  /** The latest turn, running or ended. */
  fiber?: Fiber.Fiber<void>
  /** How many messages between threads led to the newest turn: 0 when a person asked for it. */
  hops?: number
  /** A command the user approved for the newest turn, until it runs. */
  approved?: string
  /** Exists only while this thread takes messages into its turns. Stop and shutdown cancel pending work. */
  inbox?: Array<{ prompt: string; message: Message; hops: number; mode: Choice["mode"]; parent?: string }>
  /** What it hasn't read yet, while its commander stops it to have it read that at once. */
  unread?: Run["inbox"]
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
  /** The checks of that conversation, and the merge after them. Whatever starts in its crew ends them. */
  checking?: { fiber?: Fiber.Fiber<void>; /** Whether the person asked for the merge. */ readonly merge: boolean } | undefined
  /** Set while a merge that the person asked for just now is looked at, before that work starts. */
  pressed?: boolean
  /** Set while its turn waits in the line of its conversation. Whoever gives it the worktree completes it. */
  place?: Deferred.Deferred<void>
  /** For a thread that leads a conversation: why the line didn't move when it was last looked at, though nobody works
   * in the worktree. */
  hold?: { readonly why: "edits" | "room" | "plan"; readonly reason: string; /** The plan that ran out. */ readonly limit?: Limit } | undefined
  /** True once the thread is being deleted, so nothing starts in it any more. */
  removed?: boolean
  /** Set from the moment a turn is asked for until it ends, so two follow-ups sent at once
   * can't both start: the second sees it before either has yielded. */
  claimed?: boolean
}

/** The parts of the newest turn's reply, in order. */
const replyParts = ({ entries }: Log) =>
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
const lastReply = (log: Log) => replyParts(log).join("\n\n").trim()

/** Each turn's own entries, from its prompt to the next one. */
const turnsOf = (entries: ReadonlyArray<Entry>) => {
  const starts = entries.flatMap(({ event }, index) => (event._tag === "prompt" ? [index] : []))
  return starts.map((start, i) => entries.slice(start, starts[i + 1]))
}
const promptsOf = (entries: ReadonlyArray<Entry>) => entries.flatMap(({ event }) => (event._tag === "prompt" ? [event] : []))
const parentOf = (entries: ReadonlyArray<Entry>) => promptsOf(entries)[0]?.parent
/** The branch of the conversation that a thread leads or helps, if that has one. Its first prompt says so for
 * good, whatever the switch is now. */
const conversationIn = (entries: ReadonlyArray<Entry>) => promptsOf(entries)[0]?.conversation
/** The conversation that a helper's work goes into, if that has a branch of its own. */
const intoOf = (entries: ReadonlyArray<Entry>): Into | undefined => {
  const [lead, branch] = [parentOf(entries), conversationIn(entries)]
  return lead === undefined || branch === undefined ? undefined : { lead, branch }
}
/** Whether a thread helps in its conversation's worktree, which it shares with its commander and the other helpers.
 * Builders from before that have one of their own. */
const isShared = (entries: ReadonlyArray<Entry>) => intoOf(entries) !== undefined && promptsOf(entries)[0]?.worktree !== true
/** Whether the newest turn waits in the line of its conversation, and nobody has ended it. */
const isWaiting = (entries: ReadonlyArray<Entry>) => {
  const turn = entries.slice(Math.max(0, entries.findLastIndex(({ event }) => event._tag === "prompt")))
  return turn[0]?.event._tag === "prompt" && turn[0].event.lined === true && !turn.some(({ event }) => event._tag === "begun" || event._tag === "failed" || event._tag === "done")
}
/** Whether the newest turn goes on with one that a restart of the server cut off. */
const cutOff = (entries: ReadonlyArray<Entry>) => promptsOf(entries).at(-1)?.resumes?.restart === true
/** Where the branch was when the newest turn got the worktree, until it is known what that left there. */
const openedAt = (entries: ReadonlyArray<Entry>) => {
  const event = isShared(entries) ? entries.findLast(({ event }) => event._tag === "begun" || event._tag === "worked")?.event : undefined
  return event?._tag === "begun" ? event.head : undefined
}
/** Where the branch was when a builder that shares the worktree began what isn't finished yet, if anything. Its work
 * is finished once it passed the checks, or was set aside. */
const unfinishedSince = (entries: ReadonlyArray<Entry>) => {
  if (!isShared(entries) || onlyReads(briefOf(entries))) return undefined
  return entries.reduce<string | undefined>((since, { event }) => event._tag === "begun" ? since ?? event.head : event._tag === "aside" || (event._tag === "landed" && event.ok) ? undefined : since, undefined)
}
/** When its commander set the thread's work aside, if nothing was asked of it since. */
const asideOf = (entries: ReadonlyArray<Entry>) => {
  const index = entries.findLastIndex(({ event }) => event._tag === "prompt")
  const found = entries.slice(index + 1).findLast(({ event }) => event._tag === "aside")
  return found?.event._tag === "aside" ? { at: (entries[index]?.began ?? 0) + found.at * 1000, commit: found.event.commit } : undefined
}

/** The name that a thread was given, if it was. */
const givenOf = (entries: ReadonlyArray<Entry>) => entries.flatMap(({ event }) => (event._tag === "title" ? [event.text] : [])).at(-1)
const titleOf = (entries: ReadonlyArray<Entry>) =>
  givenOf(entries) ?? promptsOf(entries)[0]?.text ?? ""
const nameOf = (entries: ReadonlyArray<Entry>) => titleOf(entries).split("\n")[0]!.trim()

/** What the person wrote while the thread worked and it hasn't read yet, oldest first. */
const queuedOf = (entries: ReadonlyArray<Entry>) => {
  const read = new Set(promptsOf(entries).map(({ queued }) => queued))
  return entries.flatMap(({ event }) => (event._tag === "queued" && !read.has(event.id) ? [event] : []))
}

/** When the person last wrote what the thread has read. What they wrote while it worked is older than
 * the turn that reads it. */
const writtenAt = (entries: ReadonlyArray<Entry>) => {
  const prompt = entries.findLast(({ event }) => event._tag === "prompt" && !event.forwarded)
  const id = prompt?.event._tag === "prompt" ? prompt.event.queued : undefined
  const index = id === undefined ? -1 : entries.findIndex(({ event }) => event._tag === "queued" && event.id === id)
  const began = entries.slice(0, Math.max(0, index)).findLast(({ event }) => event._tag === "prompt")?.began
  return began === undefined ? prompt?.began ?? 0 : began + entries[index]!.at * 1000
}

/** The question that waits for the user. Only their own prompt answers it: a helper's result can
 * start another turn meanwhile. So can what they wrote before it was asked, or about a helper. */
const askOf = (entries: ReadonlyArray<Entry>): Ask | undefined => {
  const index = entries.findLastIndex(({ event }) => event._tag === "ask")
  const event = entries[index]?.event
  const before = new Set(entries.slice(0, Math.max(0, index)).flatMap(({ event }) => (event._tag === "queued" ? [event.id] : [])))
  const answered = promptsOf(entries.slice(index + 1)).some(({ forwarded, queued, about }) => !forwarded && about === undefined && !(queued && before.has(queued)))
  // Stopping a helper takes back what it asked.
  const withdrawn = parentOf(entries) !== undefined && entries.slice(index + 1).some(({ event }) => event._tag === "halted" && event.by !== "commander")
  const off = event?._tag === "ask" && event.job !== undefined && entries.slice(index + 1).some((later) => later.event._tag === "crew" && !later.event.jobs.some(({ id, on }) => id === event.job && on))
  const unasked = entries.slice(index + 1).some(({ event }) => event._tag === "unasked")
  return event?._tag === "ask" && !answered && !withdrawn && !off && !unasked ? { question: event.question, recommended: event.recommended, others: event.others, command: event.command } : undefined
}
const askedAtOf = (entries: ReadonlyArray<Entry>) => {
  const index = entries.findLastIndex(({ event }) => event._tag === "ask")
  const began = entries.slice(0, index + 1).findLast(({ event }) => event._tag === "prompt")?.began
  return began === undefined ? undefined : began + entries[index]!.at * 1000
}

/** The newest entry of a turn, past any rename, what became of its work and a question, which the server can ask after it. */
const lastTurnEntry = (entries: ReadonlyArray<Entry>) => entries.findLast(({ event }) => event._tag !== "title" && event._tag !== "landed" && event._tag !== "queued" && event._tag !== "passed" && event._tag !== "goal" && event._tag !== "halted" && event._tag !== "spent" && event._tag !== "checked" && event._tag !== "merge" && event._tag !== "away" && event._tag !== "closed" && event._tag !== "crew" && event._tag !== "begun" && event._tag !== "worked" && event._tag !== "aside" && event._tag !== "verdict" && event._tag !== "ask" && event._tag !== "out" && event._tag !== "unasked")

/** What a thread's agent worked and used over all its turns, as `ThreadSummary` tells it. */
const effortOf = (entries: ReadonlyArray<Entry>): Pick<ThreadSummary, "worked" | "workingSince" | "tokens" | "cached"> => {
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

/** Who stopped the thread since its newest prompt, and when. */
const haltOf = (entries: ReadonlyArray<Entry>) => {
  const index = entries.findLastIndex(({ event }) => event._tag === "prompt")
  const halt = entries.slice(index + 1).find(({ event }) => event._tag === "halted")
  return halt?.event._tag === "halted" ? { by: halt.event.by, at: (entries[index]?.began ?? 0) + halt.at * 1000 } : undefined
}

/** What became of the newest turn's work, once that is known. */
const landedOf = (entries: ReadonlyArray<Entry>) => {
  const event = entries.findLast(({ event }) => event._tag === "landed" || event._tag === "prompt")?.event
  return event?._tag === "landed" ? event : undefined
}
/** What stands of the thread's work: what became of the newest turn's, or, after a turn that merged
 * nothing, such as a plan, why earlier work is still held back. */
const standingOf = (entries: ReadonlyArray<Entry>) => {
  const last = entries.findLast(({ event }) => event._tag === "landed" || event._tag === "aside")?.event
  return landedOf(entries) ?? (last?._tag === "landed" && !last.ok ? last : undefined)
}
/** The newest merge, if the thread has had one. */
const mergedOf = (entries: ReadonlyArray<Entry>) => {
  const event = entries.findLast(({ event }) => event._tag === "landed" && event.commit !== undefined)?.event
  return event?._tag === "landed" ? event : undefined
}
/** Whether the newest turn built something in its worktree that hasn't been merged or held back
 * yet. The log alone says so, so a restart in the middle of a merge starts it again. A turn given
 * alone needs its thread's `brief`, which says whether that only tests. */
const unlanded = (entries: ReadonlyArray<Entry>, brief = briefOf(entries)) => {
  const asked = promptsOf(entries).at(-1)
  const last = lastTurnEntry(entries)?.event
  return (asked?.worktree === true || asked?.lined === true) && asked.mode !== "plan" && !onlyReads(brief) && last?._tag === "done" && last.ok && landedOf(entries) === undefined
}
/** What a commander can do about a builder whose work isn't finished. */
const unblock = "Until its work is finished, no other builder, tester or reviewer starts, and you can't change files there. Find out what it is missing and tell it with send_message: it then goes on at once. " +
  "If that doesn't help, call set_aside to take its work back out, and the next one starts."
/** What ran out, if that ended a turn. */
const outOf = (turn: ReadonlyArray<Entry>) => {
  const last = lastTurnEntry(turn)?.event
  return last?._tag === "failed" ? last.limit : undefined
}
/** The newest turn of a thread if it was cut off because its plan ran out, and when. What other helpers asked it since
 * doesn't count. It is over once someone stopped the thread or set its work aside. */
const cutOf = (entries: ReadonlyArray<Entry>) => {
  const lead = parentOf(entries)
  const turn = turnsOf(entries).findLast((turn) => lead === undefined || !isAside(promptsOf(turn)[0]!, lead))
  const limit = turn && outOf(turn)
  if (turn === undefined || limit === undefined) return undefined
  if (entries.slice(entries.indexOf(turn[0]!)).some(({ event }) => event._tag === "halted" || event._tag === "aside")) return undefined
  return { prompt: promptsOf(turn)[0]!, limit, at: (turn[0]!.began ?? 0) + lastTurnEntry(turn)!.at * 1000 }
}
/** Whether a thread goes on by itself once its plan is back. A turn that the person asked for waits for them. */
const isParked = (entries: ReadonlyArray<Entry>) => cutOf(entries)?.prompt.forwarded === true
/** The turn that goes on with the one that `asked` began, on `model` if the person picked another. */
const resumption = (asked: Prompt, how: Partial<Choice> = {}, leads = false): Pick<Request, "prompt" | "choice" | "forwarded" | "unready" | "resumes" | "anyway"> => ({
  prompt: `Note from the server: ${how.model === undefined ? "your plan ran out and is back now, so you go on." : "the plan for your model ran out or isn't connected. The user has you go on with the model that you run on now."} ` +
    "What you did before is kept. " + (leads ? "Helpers that waited for the same plan go on by themselves too, so don't ask the user about those any more. " : "") + "If you had begun, look at where you stopped first, with git status and git log when you change code. Then finish what you were asked.",
  choice: { mode: asked.mode, model: how.model ?? asked.model, effort: how.effort ?? asked.effort ?? defaultEffort },
  forwarded: true, unready: asked.unready, resumes: { ...(how.model !== undefined && { model: how.model }) }, ...(how.model !== undefined && { anyway: true }),
})
/** The same for one that `asked` began and a restart of the server cut off. */
const afterRestart = (asked: Prompt): Pick<Request, "prompt" | "choice" | "forwarded" | "unready" | "resumes" | "anyway"> => ({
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
const restartOf = (entries: ReadonlyArray<Entry>) => {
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
const isBack = (entries: ReadonlyArray<Entry>) => restartOf(entries)?.rests === false
/** The entries up to the end of the newest turn, from the first of those that it goes on with after a restart. */
const sinceCut = (entries: ReadonlyArray<Entry>) => {
  const turns = turnsOf(entries)
  let first = turns.length - 1
  while (first > 0 && promptsOf(turns[first]!)[0]?.resumes?.restart) first--
  return turns.slice(Math.max(0, first)).flat()
}
/** What a commander does about work that waits for a plan. */
const limitNote = (limit: Limit, now: number) => {
  const back = whenBack(limit, now)
  return `The user's ${planOut(limit)}. ${back === undefined ? "Nobody knows when it is back." : `It is ${back} (${Intl.DateTimeFormat().resolvedOptions().timeZone}).`} Nothing that was done is lost, and the helper keeps its place. ` +
    `The user decides how it goes on, so call ask_user now, once for all of your helpers that wait for this plan, which list_threads shows: ${back === undefined ? "try again now" : "wait until then"}, or go on with another model. Name both, and which you recommend. ` +
    (back === undefined ? "To try again, call change_model with the model that it has. " : "If they want to wait, do nothing: the server has it go on by itself then. ") +
    "If they pick a model, call change_model with it for each of them. If the plan is back before they answer, the server takes your question back. Until then, don't give this work to another helper and don't do it yourself. Go on with what doesn't depend on it."
}
/** Why a builder that shares the worktree gets its work back by itself, if it does, and how many times in a row it
 * failed. It doesn't while it waits for an answer, or once it had its tries. */
const givenBack = (entries: ReadonlyArray<Entry>) => {
  const landed = landedOf(entries)
  if (landed?.ok !== false || !isShared(entries) || haltOf(entries) !== undefined || askOf(entries) !== undefined || waitsOf(entries).length > 0) return undefined
  // One that was cut off because its plan ran out, or by a restart, is no try.
  const turns = turnsOf(entries).filter((turn) => outOf(turn) === undefined && reasonOf(turn) !== restarted)
  let tries = 1
  while (promptsOf(turns.at(-tries) ?? [])[0]?.unready !== undefined) tries++
  return tries >= maxTries ? undefined : { reason: landed.reason ?? "", tries }
}
/** What a commander can do about the unfinished work of the helper with `entries`. */
const unblockFor = (entries: ReadonlyArray<Entry>) => isParked(entries)
  ? "Its plan ran out, and it goes on by itself once that is back, or with change_model once the user has picked another model. Until then no other builder, tester or reviewer starts, and you can't change files there." : unblock
const landedNote = (entries: ReadonlyArray<Entry>, shared: boolean) => {
  const landed = landedOf(entries)
  if (landed === undefined) return ""
  if (shared) return landed.commit ? `\n\nIts work is on your branch, up to commit ${landed.commit}, and passed the checks.`
    : landed.ok ? "\n\nIt committed nothing new." : `\n\nIts work is NOT finished. ${landed.reason ?? ""}`
  if (landed.commit) return `\n\nIts work passed the checks and was merged as ${landed.commit}.`
  if (landed.ok) return "\n\nIt committed nothing, so there was nothing to merge."
  return `\n\nIts work was NOT merged. ${landed.reason ?? ""}\nTo have it fixed, send it back with send_message.`
}

/** A merge of a helper, as its log keeps it. */
export type Made = { readonly commit: string; readonly base: string | undefined; readonly at?: number }

/** What the log of the thread that leads a conversation says of its way to the main branch. */
const mergingOf = (entries: ReadonlyArray<Entry>) => {
  let began = 0
  let checked: Extract<TurnEvent, { _tag: "checked" }> | undefined
  let checkedAt: number | undefined
  // Whether its commander has had a turn since the checks failed.
  let told = true
  let tries = 0
  let pending: Extract<TurnEvent, { _tag: "merge" }> | undefined
  let refused: string | undefined
  let away = false
  // Whether nothing was asked of it since its last merge.
  let over = false
  const merges: Array<ConversationMerge> = []
  for (const { at, began: start, event } of entries) Match.value(event).pipe(
    Match.tag("prompt", ({ forwarded }) => {
      began = start ?? began
      told = true
      pending = undefined
      refused = undefined
      over = false
      if (forwarded) return
      tries = 0
      away = false
    }),
    Match.tag("checked", (now) => {
      checked = now
      checkedAt = began + at * 1000
      told = now.ok
      tries = now.ok ? 0 : Math.min(maxTries, tries + 1)
      if (!now.ok) pending = undefined
    }),
    Match.tag("merge", (now) => {
      pending = now.state === "asked" || now.state === "started" ? now : undefined
      refused = now.state === "refused" ? now.reason : undefined
      if (now.state !== "done" || now.commit === undefined) return
      const { commit, added, removed, packages } = now
      over = true
      // A kill between the merge and this line has had it written twice.
      if (merges.some((merge) => merge.commit === commit)) return
      merges.push({ commit, at: began + at * 1000, added, removed, ...(packages && { packages }) })
    }),
    Match.tag("away", (now) => { away = now.away }),
    Match.orElse(() => undefined),
  )
  return { checked, checkedAt, told, tries, pending, refused, away, over, merges }
}

/** Whether the tab of the thread with `entries` is closed. It is back once the thread, or a helper of its `crew`, needs
 * the person, and once they open it or write to it. */
const closedOf = (entries: ReadonlyArray<Entry>, crew: ReadonlyArray<Log>) => {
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

/** A commander's newest plan and report. */
const planOf = (entries: ReadonlyArray<Entry>) => {
  const event = entries.findLast(({ event }) => event._tag === "plan")?.event
  return event?._tag === "plan" ? event.steps : []
}
const reportOf = (entries: ReadonlyArray<Entry>) => {
  const index = entries.findLastIndex(({ event }) => event._tag === "report")
  const event = entries[index]?.event
  const began = entries.slice(0, Math.max(0, index)).findLast(({ event }) => event._tag === "prompt")?.began
  return event?._tag === "report" && began !== undefined ? { text: event.text, at: began + entries[index]!.at * 1000 } : undefined
}

/** The jobs of the conversation that a commander's log tells of, if it does. Those from before there were jobs don't. */
const jobsIn = (entries: ReadonlyArray<Entry>) => {
  const event = entries.findLast(({ event }) => event._tag === "crew")?.event
  return event?._tag === "crew" ? completeJobs(event.jobs) : undefined
}
/** The jobs that `provider`'s session of a commander was last told of. None if it has no session, and
 * undefined jobs if its log doesn't say. */
const toldJobs = (entries: ReadonlyArray<Entry>, provider: "claude" | "codex") => {
  const began = entries.findLastIndex(({ event }) => event._tag === "start" && event.provider === provider)
  if (began < 0) return Option.none<Jobs | undefined>()
  return Option.some(jobsIn(entries.slice(0, entries.findLastIndex(({ event }, index) => index < began && event._tag === "prompt"))))
}

/** What a thread asked others and still waits for, oldest first. Only an answer to that question, or
 * word that none comes, ends the wait: a turn since then can be about something else. So does a Stop by
 * the person. */
const waitsOf = (entries: ReadonlyArray<Entry>) => {
  const halt = entries.findLastIndex(({ event }) => event._tag === "halted" && event.by !== "commander")
  // The turn can still have asked something while it was being stopped.
  const next = halt < 0 ? 0 : entries.findIndex(({ event }, index) => index > halt && event._tag === "prompt")
  const since = next < 0 ? [] : entries.slice(next)
  const answered = new Set(promptsOf(since).flatMap(({ from = [] }) => from.map(({ thread, answers }) => `${thread} ${answers}`)))
  return since.flatMap(({ event }) => event._tag === "asked" && !answered.has(`${event.thread} ${event.at}`) ? [event] : [])
}

/** What the server does for a thread runs as the person last asked it to, not in a mode that another
 * thread's message lowered it to. */
const ownChoice = (entries: ReadonlyArray<Entry>): Choice => {
  const prompts = promptsOf(entries)
  const { mode, model, effort } = prompts.findLast(({ forwarded }) => !forwarded) ?? prompts.at(-1)!
  return { mode, model, effort: effort ?? defaultEffort }
}

/** Whether another helper's message alone started a turn of a helper. Such a turn belongs to the crew of
 * `lead`, which hears of it only when something came of it. */
const isAside = ({ from = [] }: Pick<Prompt, "from">, lead: string) =>
  from.length > 0 && !from.some(({ thread, answers }) => thread === lead || answers !== undefined)

/** What a turn of a job that only reads and runs said of the work, or that it was to say so and didn't. Undefined when
 * nobody expects it, such as of a turn that was cut short or waits for an answer. */
const verdictOf = (entries: ReadonlyArray<Entry>, turn: ReadonlyArray<Entry>): Result["verdict"] => {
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

/** What the newest turn of `entries` changed in the worktree, though it only reads and runs. */
const leftNote = (entries: ReadonlyArray<Entry>) => {
  const left = sinceCut(entries).flatMap(({ event }) => event._tag === "worked" ? [event] : [])
  const files = [...new Set(left.flatMap(({ files = [] }) => files))]
  const moved = [...new Set(left.flatMap(({ moved }) => moved ?? []))].join(" ")
  if (files.length === 0 && moved === "") return ""
  return `\n\nIt only reads and runs, but your worktree isn't as it was before.${moved ? " " + moved : ""}${files.length ? ` Files that differ: ${files.join(", ")}.` : ""} ` +
    "The server deleted and restored nothing, so look at this and put it right. No other helper starts there before that is done."
}

/** What a helper's result says of its job beside its reply: its goals, and what it changed. */
const jobNote = (entries: ReadonlyArray<Entry>, turn: ReadonlyArray<Entry>) => {
  const goals = goalsOf(entries) ?? []
  const missing = goals.flatMap(({ text, done }, index) => done === undefined ? [`${index + 1}. ${text}`] : [])
  const strayed = strayedIn(entries)
  // One that asked and has had a turn since went on, or waits for another answer.
  const waits = waitsOf(entries).length > 0 || (haltOf(turn) === undefined && turn.at(-1) !== entries.at(-1) && turn.some(({ event }) => event._tag === "asked"))
  return (goals.length === 0 ? "" : missing.length === 0 ? `\n\nIt marked all ${goals.length} of its goals as done.` : `\n\nIt marked ${goals.length - missing.length} of ${goals.length} goals as done. Not done:\n${missing.join("\n")}`) +
    (strayed.length ? `\n\nIt changed files that its job doesn't name: ${strayed.join(", ")}.` : "") +
    (waits ? "\n\nIt asked another thread something and waits for the answer. It goes on by itself once that comes." : "") +
    leftNote(entries.slice(0, entries.indexOf(turn.at(-1)!) + 1)) +
    (turn.at(-1) === entries.at(-1) && unfinishedSince(entries) !== undefined && outOf(turn) === undefined ? `\n\nThe line waits for it. ${unblock}` : "") +
    (haltOf(turn)?.by === "crew" ? "\n\nThe user then stopped it with the rest of the crew. send_message starts it again." : "")
}

/** What is wrong with `helper`, and each step to take. Told in general words, half of the models only
 * wrote about it. */
const noticeText = (helper: string, { word, reason }: Notice, entries: ReadonlyArray<Entry>) => Match.value(word).pipe(
  Match.when("In circles", () => {
    const circles = circlesIn(actionsOf(entries))
    return `${helper} is going in circles. \`${circles?.check}\` failed ${circles?.count} times in a row with: ${circles?.error}\n` +
      "1. If you know what it is missing, call stop_helper for it, because it can't read a message while it works.\n2. Call send_message to tell it. If you don't know, look at the error yourself first."
  }),
  Match.when("Off its brief", () => `${helper} changed files that its job doesn't name: ${strayedIn(entries).join(", ")}.\n` +
    "1. Decide whether its job needs that change. If it does, leave the helper alone.\n2. If it doesn't, call stop_helper for it, then send_message to tell it what to undo and what to do instead."),
  Match.when("Quiet", () => `${helper} has done nothing for 5 minutes, though its turn is running.\n` +
    "1. Call stop_helper for it.\n2. Call send_message to have it say what it was doing and go on from there."),
  Match.when("Running low", () => `${helper} has little room left in its memory: ${reason}.\n` +
    "1. Call stop_helper for it.\n2. Call send_message to have it commit what works and reply with what is done, what is left and what the next helper must know. When that result arrives, give the rest to a new helper with create_thread."),
  Match.exhaustive,
)


/** How the prompt that carries the user's approval starts, which the agent is told to expect. */
const approvedPrompt = "The user approved this in the Adeptus Code inbox."

/** Without it, a lead asks the user about the same command, and that answer approves nothing. */
const heldNote = "\n\nIt waits for the user to approve a command, and that request is already in their inbox. Don't ask them about it or run it yourself: once they decide, the thread goes on and its next result comes to you."

/** How the newest turn itself went, or a turn given alone with its thread's `brief`, whoever stopped
 * the thread since. */
const turnState = ({ entries, over, brief }: Log & { readonly brief?: Message | undefined }): ThreadState => {
  const last = lastTurnEntry(entries)?.event
  if (last?._tag === "prompt" || unlanded(entries, brief)) return "running"
  if (last?._tag === "done") return last.ok ? "done" : "failed"
  if (last?._tag === "failed") return last.reason.startsWith("Stopped") ? "stopped" : "failed"
  return over ? "failed" : "running"
}
const stateOf = (log: Parameters<typeof turnState>[0]): ThreadState => {
  // It has the worktree until the server has looked at what it left there.
  if (openedAt(log.entries) !== undefined) return "running"
  const state = turnState(log)
  if (state !== "running" && asideOf(log.entries) !== undefined) return "stopped"
  // A thread of its own whose merge the person stopped has work that waits for them.
  return state !== "running" && haltOf(log.entries) !== undefined && landedOf(log.entries)?.reason !== stoppedMerge ? "stopped" : state
}

/** Where the work in the thread's worktree stands, if it has one, and what became of it. */
const workOf = ({ entries }: Log, state: ThreadState): { readonly state: Worktree["state"]; readonly landed: ReturnType<typeof landedOf> } | undefined => {
  if (!(promptsOf(entries)[0]?.worktree || (isShared(entries) && promptsOf(entries).some(({ lined }) => lined))) || onlyReads(briefOf(entries))) return undefined
  const newest = state === "running" ? landedOf(entries) : standingOf(entries)
  // A turn that committed nothing, such as an answer to a question, leaves earlier work merged.
  const landed = newest?.ok && !newest.commit ? mergedOf(entries) ?? newest : newest
  return { landed, state: unlanded(entries) ? "merging" : landed === undefined ? "working" : landed.commit ? "merged" : landed.ok ? "unchanged" : "held" }
}
/** When the newest turn began and when the thread was last active. A log from before turns had a time
 * only has its file's, `modified`. */
const timesIn = ({ entries }: Log, modified: number | undefined) => {
  const began = entries.findLast(({ event }) => event._tag === "prompt")?.began ?? modified
  return { began, updated: began === undefined ? undefined : began + (lastTurnEntry(entries)?.at ?? 0) * 1000 }
}
const isInactive = (state: ThreadState, updated: number | undefined, now: number) => state !== "running" && updated !== undefined && now - updated >= 72 * 3600_000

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
const needIn = (log: Log) => {
  const known = needs.get(log) ?? readNeed(log)
  needs.set(log, known)
  return known
}

/** Why a turn was cut short. A result cut short by a restart is delivered; one that Stop on the
 * asking thread cancelled is not, since a person ended that work. */
const stopped = "Stopped."
const restarted = "Stopped when the server restarted."
const cancelled = "Stopped with the thread that asked for it."
const halted = "Stopped by its commander."
const stoppedMerge = "It was stopped before the merge."
const haltedMerge = "The commander stopped it before the merge."
const cancelledMerge = "It was stopped with its crew before the merge."
const personMerge = "The user stopped it before the merge."
const reasonOf = (entries: ReadonlyArray<Entry>) => {
  const last = lastTurnEntry(entries)?.event
  return last?._tag === "failed" ? last.reason : undefined
}
/** Whether a turn was cut short by someone, rather than stopped once it had ended. */
const isCut = (turn: ReadonlyArray<Entry>) => {
  const reason = reasonOf(turn)
  return reason === cancelled || reason === halted || [haltedMerge, cancelledMerge, personMerge].includes(landedOf(turn)?.reason ?? "")
    || (haltOf(turn) !== undefined && (reason === stopped || reason === restarted))
}
/** Whether someone stopped the thread. What agents owe it then waits for its next turn, which only a
 * message starts. Logs from before `halted` only say it of a turn or its merge. */
const isStopped = (entries: ReadonlyArray<Entry>) => {
  const reason = reasonOf(entries)
  return haltOf(entries) !== undefined || (reason !== restarted && reason?.startsWith("Stopped") === true) || [stoppedMerge, haltedMerge].includes(landedOf(entries)?.reason ?? "")
}

/** Limit the sidebar, never the lifetime of a bookmarked conversation. */
const recent = 50

const encodeEntry = Schema.encodeSync(wire)
const decodeEntry = Schema.decodeUnknownOption(wire)

export interface TurnsOptions {
  /** The CLI to run, for tests. */
  readonly command?: ReadonlyArray<string>
  /** How long a stopped CLI gets before SIGKILL. */
  readonly grace?: number
  /** How long a turn may run with nobody reading it before the server stops it. */
  readonly idleAfter?: Duration.Input
  /** The directory that keeps each thread's log as `<id>.jsonl`, one entry per line, so threads
   * survive a restart. Without one, threads live only in memory. */
  readonly dir?: string
  /** The file that keeps the usual crew, which new conversations start with. Without one, it lives only in memory. */
  readonly crewFile?: string
  /** How each plan is now, asked of its agent. One that says nothing counts as connected. */
  readonly plans?: Effect.Effect<PlanStates>
  /** Gives each turn's CLI the tools to message other threads, served at `/api/mcp`. */
  readonly messages?: boolean
  /** Gives each builder that another thread creates its own worktree. Without them, every thread
   * works in the main checkout. */
  readonly worktrees?: Worktrees
  /** The switch: gives each new conversation a worktree and a branch, which the person merges as a whole.
   * Threads that exist stay as they began. */
  readonly branches?: boolean
  /** How long the folder of a conversation stays after its merge. */
  readonly keepFor?: Duration.Input
  /** Gives each turn that builds its own browser, and keeps its screenshots here, in a folder per
   * thread. Without it, turns have no browser. */
  readonly browsers?: string
}

/** Where this server answers, so a turn's CLI can reach its messaging tools. Each request
 * gives its own, from its URL. */
export const ServerOrigin = Context.Reference<string>("harness/ServerOrigin", { defaultValue: () => "http://localhost:5176" })

/** How many messages agents may pass between threads before a person has to step in, so two
 * agents can't keep each other busy for ever. */
const maxHops = 3

/** Where the messaging tools are, for a thread whose conversation has a branch of its own, or for another. */
export const messagingPath = (branched: boolean) => branched ? "/api/mcp/conversation" : "/api/mcp"
/** The CLI flags that connect a turn to the messaging tools, as the thread holding `token`. */
const messagingArgs = (origin: string, token: string, tools: ReturnType<typeof toolsFor>, home?: Home, jobs?: Jobs): ReadonlyArray<string> => [
  "--mcp-config",
  JSON.stringify({ mcpServers: { "adeptus-code": { type: "http", url: origin + messagingPath(home !== undefined), headers: { Authorization: "Bearer " + token } } } }),
  "--allowedTools",
  tools.has.map((name) => "mcp__adeptus-code__" + name).join(","),
  "--disallowedTools",
  tools.lacks.map((name) => "mcp__adeptus-code__" + name).join(","),
  "--append-system-prompt",
  standingInstructions(tools, home, jobs),
]

/** The file of the usual crew. */
const UsualCrew = Schema.fromJsonString(Schema.Struct({ jobs: Jobs }))
/** The file of the plans that ran out, beside the threads. */
const limitsFile = "limits.json"
const LimitsFile = Schema.fromJsonString(Limits)
const decodeUsual = Schema.decodeUnknownOption(UsualCrew)

const fileName = /^([\w-]+)\.jsonl$/
/** What a helper's log says of its work and what it found, for as long as that log is the newest. */
const pasts = new WeakMap<ReadonlyArray<Entry>, Pick<Crewed, "works" | "looks">>()
const pastOf = (entries: ReadonlyArray<Entry>) => {
  // The work of a builder from before there were these jobs never waits for one.
  const past = pasts.get(entries) ?? { works: briefOf(entries)?.job?.starts === undefined ? [] : rangesOf(entries), looks: looksOf(entries) }
  pasts.set(entries, past)
  return past
}

/** All of `turning`. It is no limit on turns: each takes one, and there are more than can ever run. */
const everyTurn = Number.MAX_SAFE_INTEGER

/** What stands in for `stale` when nothing in the crew ended, but git gave no answer. */
const blind = {}
/** How long git can fail before a conversation says so. */
const patience = 10_000
const noAnswer = "Git gives no answer now. Try again in a moment."

/** What a conversation says while others are merged before it. */
const inTurn = "It waits until another conversation is merged."

/** Where the process keeps, for each threads directory, how to retire the services that own it. */
const ownersKey = Symbol.for("adeptus-code/turns-owners")

export const makeTurns = ({ command, grace, idleAfter = "5 minutes", dir, crewFile, plans = Effect.succeed({}), messages = false, worktrees, branches = false, keepFor = "7 days", browsers }: TurnsOptions = {}) =>
  Effect.gen(function* () {
    const files = yield* FileSystem.FileSystem
    // Owns every turn. Closing it, on release or when new services take over, stops them.
    const scope = yield* Scope.make()
    let retired = false
    const over = yield* Deferred.make<void>()
    // Whoever asks for it while it goes on waits too: a merge that is about to move main can't be interrupted.
    const retire = Effect.suspend(() => {
      if (retired) return Deferred.await(over)
      retired = true
      return Effect.asVoid(Effect.uninterruptible(Effect.andThen(Scope.close(scope, Exit.void), Deferred.succeed(over, undefined))))
    })
    const runs = new Map<string, Run>()
    // Each running turn's token, which its CLI sends to the messaging tools, and its thread.
    const tokens = new Map<string, string>()
    // How many tokens each model's context can hold, as far as its turns have told.
    const limits = new Map<string, number>()
    const learn = (entries: ReadonlyArray<Entry>) => {
      const found = limitIn(entries)
      if (found) limits.set(found.model, found.limit)
    }
    // Any number of threads run at once, one turn each. A commit in the main folder takes all of this, so that no
    // turn there edits files beside it. A turn in a worktree doesn't count.
    const turning = yield* Semaphore.make(everyTurn)
    // One wake at a time, so two results arriving together can't each leave it to the other.
    const waking = yield* Semaphore.make(1)
    // One conversation is merged at a time, checks and all, or each would move main under the checks of the others.
    const arriving = yield* Semaphore.make(1)
    // How many were asked for and aren't over, and whose turn it is.
    let arrivals = 0
    let arrives: Run["checking"]
    /** Whether the conversation of `run`, which is to be merged, waits for another one. */
    const waitsForTurn = ({ checking, pressed }: Run) =>
      checking ? arrives !== undefined && arrives !== checking : pressed === true && arrivals > 0
    // One request for the user at a time, so two that an agent sends together can't both find the
    // inbox free, which would hide the first.
    const asking = yield* Semaphore.make(1)
    // One helper starts at a time, so that two asked for together can't both be the last that may.
    const hiring = yield* Semaphore.make(1)
    // One change of a crew at a time, since each starts from the one before.
    const crewing = yield* Semaphore.make(1)
    // Counts every start and end, so a reader of the thread list knows when to read it again.
    const version = yield* SubscriptionRef.make(0)
    const changed = SubscriptionRef.update(version, (n) => n + 1)

    // A failed write loses that line of history but never ends the turn. Stop waits for it, since
    // half a line would spoil the next one too.
    const disk = (what: string, write: (dir: string) => Effect.Effect<void, PlatformError.PlatformError>) =>
      dir === undefined
        ? Effect.void
        : write(dir).pipe(
            Effect.catch((error) => Effect.logWarning(`Could not ${what}`, error)),
            Effect.uninterruptible,
          )
    /** When a thread's file was last read and written. */
    const timesOf = (file: string) => Effect.map(files.stat(file), ({ atime, mtime }) => {
      const written = Option.getOrElse(mtime, () => new Date(0))
      return { atime: Option.getOrElse(atime, () => written), mtime: written }
    })
    /** Adds one entry to thread `id`'s file. Appends run in order, as the turn reports them. */
    const save = (id: string, entry: Entry) =>
      disk("save thread " + id, (dir) => files.writeFileString(join(dir, id + ".jsonl"), encodeEntry(entry) + "\n", { flag: "a" }))
    const forget = (id: string) => disk("delete thread " + id, (dir) => files.remove(join(dir, id + ".jsonl"), { force: true }))

    // In development the dev server builds new services while the old ones still answer open
    // requests, such as a live turn's events. Only one may own `dir`: a new owner retires the
    // previous one first, which stops its turns and refuses new ones, so their last entries are
    // on disk before this one reads them, and only one turn runs at a time.
    if (dir !== undefined) {
      const owners: Map<string, Effect.Effect<void>> = ((globalThis as any)[ownersKey] ??= new Map())
      // One folder can have two names, through a link. Under the other one, the previous owner's turns would go on beside these.
      const folder = yield* Effect.orElseSucceed(Effect.andThen(files.makeDirectory(dir, { recursive: true }), files.realPath(dir)), () => dir)
      const previous = owners.get(folder) ?? Effect.void
      // Known at once, so that others that start meanwhile retire this one too, and wait for the one before it.
      const both = Effect.andThen(previous, retire)
      owners.set(folder, both)
      yield* Effect.addFinalizer(() => Effect.sync(() => (owners.get(folder) === both || owners.get(folder) === retire) && owners.delete(folder)))
      yield* previous
      if (owners.get(folder) === both) owners.set(folder, retire)
    }
    // Runs before the finalizer above, so the folder is free only once its turns have ended.
    yield* Effect.addFinalizer(() => retire)
    /** What a thread hadn't read by then is lost. */
    const started = yield* Clock.currentTimeMillis

    // The threads a previous run of the server left, oldest activity first, so the newest ends up on top.
    if (dir !== undefined) {
      const names = yield* files.makeDirectory(dir, { recursive: true }).pipe(Effect.andThen(files.readDirectory(dir)), Effect.orDie)
      const found = yield* Effect.forEach(names.filter((name) => fileName.test(name)), (name) => {
        const file = join(dir, name)
        return timesOf(file).pipe(
          Effect.map(({ atime, mtime }) => [{ id: name.match(fileName)![1]!, file, atime, mtime }]),
          Effect.catch((error) => Effect.as(Effect.logWarning("Could not find thread file " + file, error.message), [])),
        )
      }, { concurrency: 16 })
      for (const { id, file, atime, mtime } of found.flat().sort((a, b) => a.mtime.getTime() - b.mtime.getTime())) {
        const load = Effect.gen(function* () {
          const text = yield* files.readFileString(file).pipe(
            Effect.tapError((error) => Effect.logWarning("Could not read thread file " + file, error.message)),
            Effect.mapError(() => "This thread's file can't be read, so it can't continue. The server's log says why."),
          )
          const entries = text.split("\n").flatMap((line) => Option.toArray(decodeEntry(line)))
          const last = lastTurnEntry(entries)
          // One that waits in line goes on waiting. `resume` puts it back.
          const open = last !== undefined && last.event._tag !== "done" && last.event._tag !== "failed" && !isWaiting(entries)
          if (open) entries.push({ at: last.at, event: { _tag: "failed", reason: restarted } })
          // Repair an interrupted append without rewriting intact legacy logs on every read.
          if (open || !text.endsWith("\n")) {
            yield* disk("repair thread " + id, () =>
              Effect.andThen(files.writeFileString(file, entries.map((entry) => encodeEntry(entry) + "\n").join("")), files.utimes(file, atime, mtime)))
          }
          learn(entries)
          return yield* SubscriptionRef.make<Log>({ entries, over: true })
        })
        // A deep link and its event stream share one load, even outside the recent list. A failed
        // one isn't kept, so the thread is back once its file can be read.
        const logs = yield* Cache.makeWith((_file: string) => load, {
          capacity: 1,
          timeToLive: (exit) => Exit.isSuccess(exit) ? Duration.infinity : 0,
        })
        runs.set(id, {
          modified: mtime.getTime(),
          log: Cache.get(logs, file),
          readers: yield* SubscriptionRef.make(0),
        })
      }
    }

    /** The plans that ran out. A restart forgets none. */
    let outs: Limits = dir === undefined ? [] : yield* files.readFileString(join(dir, limitsFile)).pipe(
      Effect.map((text) => Option.getOrElse(Schema.decodeUnknownOption(LimitsFile)(text), (): Limits => [])), Effect.orElseSucceed((): Limits => []))
    const keepOuts = (next: Limits) => Effect.suspend(() => {
      if (next.length === outs.length && next.every((limit) => outs.includes(limit))) return Effect.void
      outs = next
      return Effect.andThen(disk("save " + limitsFile, (dir) => Effect.andThen(files.writeFileString(join(dir, limitsFile + ".part"), Schema.encodeSync(LimitsFile)(next) + "\n"), files.rename(join(dir, limitsFile + ".part"), join(dir, limitsFile)))), changed)
    })
    const limitsNow = Effect.map(Clock.currentTimeMillis, (now) => outs.filter((limit) => isOut(limit, now)))
    /** What keeps a turn that was asked for like this from running now, if its plan ran out. */
    const heldBy = ({ model, anyway }: { readonly model: Model; readonly anyway?: boolean | undefined }) =>
      Effect.map(Clock.currentTimeMillis, (now) => anyway ? undefined : limitFor(model, outs, now))
    /** Learns from the end of a turn on `model`, which began at `began`, that its plan ran out or that it works. Answers with
     * the event as the log keeps it. */
    const learnPlan = Effect.fnUntraced(function* (event: TurnEvent, model: Model, began: number) {
      if (event._tag === "done" && event.ok) yield* keepOuts(withoutLimit(outs, model, began))
      if (event._tag !== "failed" || event.limit === undefined) return event
      const now = yield* Clock.currentTimeMillis
      // A time that is over says nothing of when it is back.
      const { models, until } = event.limit
      const limit = { ...(models && { models }), ...(until !== undefined && until > now && { until }) }
      yield* keepOuts(withLimit(outs, { provider: providerOf(model), since: now, ...limit }))
      return { ...event, limit }
    })
    /** The threads that were cut off, because their plan ran out or by a restart, which `watchHelpers` has go on. */
    const parked = new Set<string>()
    /** The commanders that asked the person about a plan that ran out. */
    const askers = new Set<string>()
    /** Whether a helper with `entries` waits for a plan. */
    const waitsForPlan = (entries: ReadonlyArray<Entry>) => isParked(entries) ? Effect.succeed(true)
      : isWaiting(entries) ? Effect.map(heldBy(promptsOf(entries).at(-1)!), (out) => out !== undefined) : Effect.succeed(false)
    /** What a thread that was cut off waits for, as it is known now, or as its log says. */
    const limitOf = (entries: ReadonlyArray<Entry>) => Effect.map(Clock.currentTimeMillis, (now): Limit | undefined => {
      const cut = cutOf(entries)
      return cut && (limitFor(cut.prompt.model, outs, now) ?? { provider: providerOf(cut.prompt.model), since: cut.at, ...cut.limit })
    })

    const current = (run: Run) => Effect.flatMap(run.log, SubscriptionRef.get)
    let stamped = 0
    /** The time of a message between threads. It also tells a message from the others of its sender, so
     * no two get the same one. */
    const stamp = Effect.map(Clock.currentTimeMillis, (now) => (stamped = Math.max(now, stamped + 1)))
    /** For lists: a thread that can't be read is left out, not a reason to lose the others. */
    const readable = <A>(read: Effect.Effect<A, string>) => Effect.map(Effect.option(read), Option.toArray)

    /** Adds an entry to a thread's log, first to its file by `write`. One at a time, so that both have the
     * entries in the same order: of two plans set at once, a restart must keep the same one. */
    const record = (log: SubscriptionRef.SubscriptionRef<Log>, entryAfter: (entries: ReadonlyArray<Entry>) => Entry, write: (entry: Entry) => Effect.Effect<void>, over?: boolean) =>
      SubscriptionRef.modifyEffect(log, (was) => {
        const entry = entryAfter(was.entries)
        const now: Log = { over: over ?? was.over, entries: [...was.entries, entry] }
        return Effect.as(write(entry), [{ before: was.entries, entries: now.entries }, now] as const)
      })

    /** Adds an event to thread `id`'s log, timed from the start of its newest turn, and answers with the
     * entries up to it. A Stop doesn't come between the file and what is in memory, or the turn would
     * end twice. */
    const append = Effect.fnUntraced(function* (id: string, run: Run, event: TurnEvent) {
      const log = yield* run.log
      const now = yield* Clock.currentTimeMillis
      const { before, entries } = yield* record(log, (entries) => {
        const began = entries.findLast(({ event }) => event._tag === "prompt")?.began ?? now
        return { at: (now - began) / 1000, event }
      }, (entry) => save(id, entry))
      if (event._tag === "done") learn(entries)
      // The thread list says since when a turn works, when it waits, and when it works again. A
      // commander's thread says when a helper reads what the person had it pass on.
      if (event._tag === "start" || event._tag === "waiting" || (event._tag !== "spent" && lastTurnEntry(before)?.event._tag === "waiting")) yield* changed
      return entries
    }, Effect.uninterruptible)

    /** The helpers that wait for a plan, if a question of the commander with `entries` is about that: it heard of it in this
     * turn, and says so. */
    const planWaits = Effect.fnUntraced(function* (entries: ReadonlyArray<Entry>, said: string) {
      const asked = entries.findLast(({ event }) => event._tag === "prompt")
      if (asked?.event._tag !== "prompt" || !/\bplans?\b|\b(ran|runs?) out\b|\blimits?\b/i.test(said)) return undefined
      const { results = [], line } = asked.event
      const began = asked.began ?? 0
      const waits: Array<string> = []
      let told = line?.plan === true || results.some(({ cut }) => cut)
      for (const { id, log } of yield* childrenOf(entries)) {
        if (!(yield* waitsForPlan(log.entries))) continue
        waits.push(id)
        const prompt = log.entries.findLastIndex(({ event }) => event._tag === "prompt")
        const out = log.entries.slice(prompt).findLast(({ event }) => event._tag === "out")
        told ||= out !== undefined && (log.entries[prompt]!.began ?? 0) + out.at * 1000 >= began
      }
      return told && waits.length > 0 ? waits : undefined
    })
    /** Takes such a question back once none of those helpers waits any more. */
    const unask = Effect.fnUntraced(function* (id: string) {
      const run = runs.get(id)
      if (run === undefined) return askers.delete(id)
      const { entries } = yield* current(run)
      const asked = entries.findLast(({ event }) => event._tag === "ask")?.event
      if (asked?._tag !== "ask" || asked.waits === undefined || askOf(entries) === undefined) return askers.delete(id)
      for (const helper of asked.waits) {
        const other = runs.get(helper)
        if (other && (yield* waitsForPlan((yield* current(other)).entries))) return
      }
      askers.delete(id)
      yield* append(id, run, { _tag: "unasked" })
      yield* changed
      yield* wake(id)
      yield* considerSoon(entries, id)
    }, (work) => Effect.ignore(work))

    /** Puts a question from thread `id`'s agent in the user's inbox. A helper's goes to its lead,
     * which gets it with the reply. Answers whether it replaced an open one. */
    const putQuestion = Effect.fnUntraced(function* (id: string, run: Run, { question, recommended, others }: Ask) {
      const { entries } = yield* current(run)
      const lead = parentOf(entries)
      // The approval would be lost, and an answer to a question doesn't let a command through.
      if (askOf(entries)?.command !== undefined) return yield* Effect.fail("A command of yours already waits for the user's approval in their inbox. Put the question in your final reply.")
      if (lead !== undefined && runs.has(lead)) return yield* Effect.fail("The thread that gave you this job decides, not the user. Put the question in your final reply.")
      yield* append(id, run, { _tag: "ask", question, recommended, others, job: (yield* failing(run, entries))?.job.id, waits: yield* planWaits(entries, [question, recommended, ...others].join(" ")) })
      askers.add(id)
      yield* changed
      return askOf(entries) !== undefined
    }, Semaphore.withPermit(asking))

    let keptJobs = builtInJobs
    /** The crew that new conversations start with. It is read each time, so an edit by hand counts at once. */
    const usualJobs: Effect.Effect<Jobs> = crewFile === undefined ? Effect.sync(() => keptJobs) : files.readFileString(crewFile).pipe(
      Effect.map((text) => Option.map(decodeUsual(text), ({ jobs }) => completeJobs(jobs))),
      Effect.flatMap(Option.match({ onNone: () => Effect.as(Effect.logWarning(`${crewFile} can't be read as a crew, so the built-in one counts.`), builtInJobs), onSome: Effect.succeed })),
      // Nobody has kept one yet.
      Effect.orElseSucceed(() => builtInJobs),
    )
    const keepJobs = (jobs: Jobs) => crewFile === undefined ? Effect.sync(() => { keptJobs = jobs }) :
      // Written whole before it takes the place of the old one.
      files.makeDirectory(dirname(crewFile), { recursive: true }).pipe(
        Effect.andThen(files.writeFileString(crewFile + ".part", JSON.stringify({ jobs }, null, 2) + "\n")),
        Effect.andThen(files.rename(crewFile + ".part", crewFile)),
        Effect.tapError((error) => Effect.logWarning("Could not save " + crewFile, error.message)),
        Effect.mapError(() => "The usual crew could not be saved. The server's log says why."),
        Effect.uninterruptible,
      )
    /** The jobs of the conversation whose commander has `entries`. */
    const jobsOf = (entries: ReadonlyArray<Entry>) => Effect.suspend(() => {
      const own = jobsIn(entries)
      return own === undefined ? usualJobs : Effect.succeed(own)
    })
    /** The commander `thread` and its log, for a person who changes its crew. */
    const crewLead = Effect.fnUntraced(function* (thread: string) {
      const run = runs.get(thread)
      if (run === undefined) return yield* Effect.fail("This thread is not on the server any more.")
      if (yield* helps(thread)) return yield* Effect.fail("A helper has no crew of its own. Change its commander's.")
      return { run, entries: (yield* current(run)).entries }
    })
    /** Changes job `id` in the crew of the conversation that `thread` leads. Helpers at work go on as they are. */
    const setJob = (thread: string, id: string, change: JobChange) => Effect.mapError(applyJob(thread, id, change), ({ refused }) => refused)
    /** Adds a job of the person's own to that crew, or changes `id`. What is wrong comes by its field, or in `form`. */
    const saveJob = (thread: string, id: string | undefined, { words, ...runs }: JobChange & { readonly words: JobWords }) => Effect.gen(function* () {
      const refused = (form: string) => ({ form })
      if (id !== undefined) {
        const { entries } = yield* Effect.mapError(crewLead(thread), refused)
        if (!(yield* jobsOf(entries)).some((job) => job.id === id)) return yield* Effect.fail(refused("This crew has no such job any more. Copy your text, then add it as a new one."))
      }
      yield* Effect.mapError(applyJob(thread, id ?? newJobId(words.name), { words, ...runs }), ({ refused, issues }) => issues ?? { form: refused })
    })
    interface Refusal { readonly refused: string; readonly issues?: { readonly name?: string; readonly does?: string } }
    const applyJob: (thread: string, id: string, change: JobChange) => Effect.Effect<void, Refusal> = Effect.fn("Turns.setJob")(function* (thread: string, id: string, change: JobChange) {
      const { run, entries } = yield* Effect.mapError(crewLead(thread), (refused): Refusal => ({ refused }))
      const before = yield* jobsOf(entries)
      const after = changeJob(before, id, change)
      if ("refused" in after) return yield* Effect.fail<Refusal>(after)
      if (sameJobs(before, after.jobs)) return
      yield* Effect.mapError(quietly(thread, run, { at: 0, event: { _tag: "crew", jobs: after.jobs } }), (refused): Refusal => ({ refused }))
      // What waited for a job that is off now goes on, and one that is on now can be next.
      const decided = undecided(thread)
      yield* Effect.forkIn(Effect.ensuring(Effect.andThen(wake(thread), consider(thread)), decided), scope)
    }, Semaphore.withPermit(crewing))
    /** Has new conversations start with the crew of the one that `thread` leads. */
    const keepCrew = Effect.fn("Turns.keepCrew")(function* (thread: string) {
      yield* keepJobs(yield* jobsOf((yield* crewLead(thread)).entries))
      yield* changed
    }, Semaphore.withPermit(crewing))
    /** Has new conversations start with `jobs`, which no conversation has yet. */
    const keepUsual = Effect.fn("Turns.keepUsual")(function* (jobs: Jobs) {
      yield* keepJobs(completeJobs(jobs))
      yield* changed
    }, Semaphore.withPermit(crewing))
    /** The crew of thread `id`, for a helper that it starts. One from before there were jobs gets the usual one now. */
    const settleCrew = Effect.fnUntraced(function* (id: string, run: Run) {
      const own = jobsIn((yield* current(run)).entries)
      if (own !== undefined) return own
      const jobs = yield* usualJobs
      yield* quietly(id, run, { at: 0, event: { _tag: "crew", jobs } })
      return jobs
    }, Semaphore.withPermit(crewing))

    /** The threads `entries`' agent created that are still here. */
    const childrenOf = (entries: ReadonlyArray<Entry>) =>
      Effect.map(Effect.forEach(
        entries.flatMap(({ event }) => {
          const run = event._tag === "child" ? runs.get(event.thread) : undefined
          return event._tag === "child" && run ? [{ id: event.thread, run }] : []
        }),
        ({ id, run }) => readable(Effect.map(current(run), (log) => ({ id, run, log }))),
      ), (children) => children.flat())

    /** The threads working for thread `id` now. */
    const working = (id: string, entries: ReadonlyArray<Entry>) =>
      Effect.map(childrenOf(entries), (children) =>
        children.filter(({ log }) => stateOf(log) === "running" && promptsOf(log.entries).at(-1)?.parent === id))

    /** The results thread `id` asked for and hasn't been given, read from the logs alone, so a
     * restart finds the same ones. */
    const owed = Effect.fnUntraced(function* (id: string, entries: ReadonlyArray<Entry>) {
      const key = (thread: string, turn: number) => thread + "#" + turn
      // A turn that a restart cut short may not have acted on what it was given, so its results
      // are given once more, and only once: a turn that itself causes restarts must not loop.
      const given = new Map<string, number>()
      for (const turn of turnsOf(entries)) {
        const weight = reasonOf(turn) === restarted ? 1 : 2
        for (const result of promptsOf(turn)[0]?.results ?? []) {
          const at = key(result.thread, result.turn)
          given.set(at, (given.get(at) ?? 0) + weight)
        }
      }
      const now = yield* Clock.currentTimeMillis
      return (yield* childrenOf(entries)).flatMap(({ id: thread, run, log }) =>
        turnsOf(log.entries).flatMap((turn, index, all) => {
          const state = turnState({ entries: turn, over: false, brief: briefOf(log.entries) })
          const asked = promptsOf(turn)[0]
          const landed = landedOf(turn)
          const quiet = asked !== undefined && isAside(asked, id) && state === "done" && landed?.commit === undefined && landed?.ok !== false
          // The builder has it back, and its commander hears how that ends.
          const back = landed?.ok === false && isShared(log.entries) && (index + 1 < all.length ? promptsOf(all[index + 1]!)[0]?.unready !== undefined : givenBack(log.entries) !== undefined)
          // Until the server has looked at what it left in the worktree, its result doesn't say all.
          const open = index + 1 === all.length && openedAt(log.entries) !== undefined
          // One whose plan ran out is worth a word only while someone can decide something about it.
          const out = outOf(turn) && asked && limitFor(asked.model, outs, now)
          const goesOn = outOf(turn) !== undefined && asked !== undefined && (out === undefined || index + 1 < all.length || run.claimed === true || isAside(asked, id) || turn.some(({ event }) => event._tag === "out"))
          // One that a restart cut off goes on by itself, so only the end of it counts.
          const again = reasonOf(turn) === restarted && (index + 1 < all.length ? promptsOf(all[index + 1]!)[0]?.resumes?.restart === true : isBack(log.entries))
          const cuts = index + 1 === all.length ? restartOf(log.entries) : undefined
          const due = asked?.parent === id && state !== "running" && !goesOn && !again && !open && !back && !quiet && !isCut(turn) && (given.get(key(thread, index + 1)) ?? 0) < 2
          if (!due) return []
          const last = lastTurnEntry(turn)?.event
          const left = last?._tag === "done" && last.left ? `. It ended with ${backgroundCommands(last.left)} still running, which the server stopped.` : ""
          const outcome = out ? "was cut off, because its plan ran out." : state === "done" ? "finished" + left : reasonOf(turn) === stopped ? "did not finish: the user stopped it." : cuts?.rests ? `was cut off by a restart of the server ${cuts.times} times in a row, so it doesn't go on by itself any more. If a command of its own ends the server, tell it not to run that. send_message has it go on.` : "did not finish: " + (reasonOf(turn) ?? "the agent reported an error.")
          const reply = clip(lastReply({ entries: turn, over: true })) || "(It wrote no reply.)"
          const verdict = verdictOf(log.entries, turn)
          const result: Result = {
            thread, turn: index + 1, ok: state === "done", ...(out && { cut: true }), said: lastSentence(replyParts({ entries: turn, over: true }).join("\n\n")),
            commit: landed?.commit, held: landed?.ok === false ? landed.reason ?? "" : undefined, verdict,
          }
          return [{ result, text: `"${nameOf(log.entries)}" (thread ${thread}) ${outcome}\n\n${reply}${landedNote(turn, isShared(log.entries))}${jobNote(log.entries, turn)}${verdict === undefined ? "" : verdictNote(jobOf(briefOf(log.entries)), verdict)}${out ? "\n\n" + limitNote(out, now) : ""}${askOf(log.entries)?.command === undefined ? "" : heldNote}` }]
        }),
      )
    })

    /** Whether the branch of the conversation of `run` has only the main branch new since commit `from`, up to `head`. When
     * git doesn't say, that counts as something else. */
    const isStill = Effect.fnUntraced(function* (run: Run, from: string, { head, target }: Pick<Facts, "head" | "target">) {
      if (from === head) return true
      if (head === undefined || worktrees?.conversations === undefined) return false
      const known = run.still ??= new Map<string, boolean>()
      const key = from + " " + head
      const still = known.get(key) ?? (yield* worktrees.conversations.onlyTakesIn(from, head, target))
      if (still !== undefined) known.set(key, still)
      return still === true
    })
    /** What has to pass in the conversation that `run` leads: once its builders are done, and before the merge. `facts` is what
     * git says of it. `isDue` is whether its commander is to be told to start such a job. */
    const gating = Effect.fnUntraced(function* (run: Run, entries: ReadonlyArray<Entry>, facts: Facts | undefined = run.facts) {
      const none: Gates = { building: false, busy: false, builders: [], merge: [], untested: new Set() }
      if (conversationIn(entries) === undefined || parentOf(entries) !== undefined) return { ...none, isDue: (_: Gate) => false }
      const written = writtenAt(entries)
      const crew = (yield* childrenOf(entries)).filter(({ log }) => log.entries.length > 0).map(({ id, run, log }): Crewed => {
        const { entries } = log
        const halt = haltOf(entries)
        return {
          id, name: nameOf(entries), job: jobOf(briefOf(entries)), ...pastOf(entries),
          busy: run.claimed === true || run.halting !== undefined || stateOf(log) === "running" || unfinishedSince(entries) !== undefined || isParked(entries) || isBack(entries) || askOf(entries) !== undefined || (!isStopped(entries) && waitsOf(entries).length > 0),
          barred: halt?.by === "person" && halt.at >= written,
        }
      })
      const told = turnsOf(entries).flatMap((turn) => {
        const due = promptsOf(turn)[0]?.due
        // As with results: a turn that a restart cut short may not have acted on it, so it is told once more.
        return due === undefined ? [] : [{ ...due, weight: reasonOf(turn) === restarted ? 1 : 2 }]
      })
      const jobs = yield* jobsOf(entries)
      const before = new Set(jobs.flatMap(({ id, on, starts }) => on && starts === "merge" ? [id] : []))
      const heads = new Set([...crew.filter(({ job }) => before.has(job.id)).flatMap(({ looks }) => looks.map(({ head }) => head)), ...told.flatMap(({ moment, work }) => moment === "merge" ? [work] : [])])
      const still = new Set<string>()
      const settled = new Set<string>()
      if (before.size > 0 && facts?.head !== undefined) {
        for (const head of heads) if (yield* isStill(run, head, facts)) still.add(head)
        // From the newest commit back over what the jobs that change code before the merge did.
        let open = crew.flatMap(({ job, works }) => job.may === "change" && job.starts === "merge" ? works : [])
        for (const head of still) settled.add(head)
        for (let now = [facts.head]; now.length > 0;) {
          const before: Array<string> = []
          for (const range of open) for (const head of now) if (yield* isStill(run, range.to, { ...facts, head })) { before.push(range.from); break }
          open = open.filter(({ from }) => !before.includes(from))
          for (const from of before) for (const head of heads) if (!settled.has(head) && (yield* isStill(run, head, { ...facts, head: from }))) settled.add(head)
          now = before
        }
      }
      const gates = gatesOf(jobs, crew, {
        since: mergingOf(entries).merges.at(-1)?.at ?? 0, written, still: (commit) => still.has(commit), settled: (commit) => settled.has(commit),
        reviews: promptsOf(entries)[0]?.gated === true || crew.some(({ job }) => job.starts !== undefined),
      })
      const isDue = ({ job, state, fails, helper }: Gate) => state === "missing" && fails < maxFails && helper?.barred !== true
        && told.reduce((sum, due) => sum + (due.moment === job.starts && due.jobs.some(({ id }) => id === job.id) && (due.moment === "merge" ? (job.may === "read" ? still : settled).has(due.work) : due.work === gates.work) ? due.weight : 0), 0) < 2
      return { ...gates, isDue }
    })
    /** What the commander `run` is to be told to start now that its builders are done. */
    const dueOf = (moment: Due["moment"], gates: ReadonlyArray<Gate>, work: string | undefined) =>
      gates.length === 0 || work === undefined ? undefined : { note: dueNote(gates), due: { moment, jobs: gates.map(({ job: { id, name } }) => ({ id, name })), work } satisfies Due }
    const testsDue = Effect.fnUntraced(function* (run: Run, entries: ReadonlyArray<Entry>) {
      const { building, builders, work, isDue } = yield* gating(run, entries)
      return building || ownChoice(entries).mode === "plan" || askOf(entries) !== undefined ? undefined : dueOf("builders", builders.filter(isDue), work)
    })
    /** The turn that tells the commander which job has to pass next, if it hasn't started that by itself. */
    const dueTurn = Effect.fnUntraced(function* (id: string, run: Run) {
      const { entries } = yield* current(run)
      if (conversationIn(entries) === undefined || parentOf(entries) !== undefined) return Option.none<Request>()
      const next = (yield* testsDue(run, entries)) ?? (yield* reviewsDue(id, run, entries))
      return Option.map(Option.fromUndefinedOr(next), ({ note, due }): Request => ({
        prompt: "Note from the server, not from the user: " + note, choice: ownChoice(entries), hops: run.hops ?? 0, forwarded: true, due,
      }))
    })
    const reviewsDue = Effect.fnUntraced(function* (id: string, run: Run, entries: ReadonlyArray<Entry>) {
      const { checked, away } = mergingOf(entries)
      if (!checked?.ok || away || ownChoice(entries).mode === "plan" || askOf(entries) !== undefined) return undefined
      const isNext = ({ busy, builders, merge, isDue }: Effect.Success<ReturnType<typeof gating>>) => busy || unmetIn(builders) ? [] : merge.filter(isDue)
      if (isNext(yield* gating(run, entries)).length === 0) return undefined
      // Its commander can have changed something since git last said where it is.
      const facts = Option.getOrUndefined(yield* Effect.option(look(id, run)))
      if (facts?.head === undefined || !facts.clean || facts.ahead === 0 || facts.head !== checked.head) return undefined
      return dueOf("merge", isNext(yield* gating(run, entries, facts)), facts.head)
    })
    /** The job of the conversation that `run` leads that failed too often, if one did. */
    const failing = Effect.fnUntraced(function* (run: Run, entries: ReadonlyArray<Entry>) {
      const { builders, merge } = yield* gating(run, entries)
      return [...builders, ...merge].find(({ fails, state }) => fails >= maxFails && state !== "passed" && state !== "coming")
    })
    /** Asks the person how it goes on once a job has failed too often, when its commander ended its turn without that. */
    const failsAsked = Effect.fnUntraced(function* (id: string, run: Run) {
      const { entries } = yield* current(run)
      if (conversationIn(entries) === undefined || askOf(entries) !== undefined) return Option.none<Request>()
      const gate = yield* failing(run, entries)
      if (gate) yield* Effect.ignore(putQuestion(id, run, {
        question: clip(`${gate.job.name} failed the same work ${gate.fails} times in a row.${gate.text ? ` The last time: ${sentence(gate.text)}` : ""} How should it go on?`).slice(0, 600),
        recommended: "Find the cause first, fix it, and then have it checked again", others: [`Go on without ${gate.job.name}: I turn it off in Crew`],
      }))
      return Option.none<Request>()
    })
    /** Why the commander with `entries` can't start job `id` now, if so. */
    const refuseGate = Effect.fnUntraced(function* (run: Run, entries: ReadonlyArray<Entry>, id: string) {
      const { building, builders, merge } = yield* gating(run, entries)
      const gate = [...builders, ...merge].find(({ job }) => job.id === id)
      if (gate && gate.fails >= maxFails && gate.state !== "passed") return yield* Effect.fail("This was not started. " + failsNote(gate))
      const untested = unmetIn(builders)
      if (gate?.job.starts === "merge" && (building || untested)) return yield* Effect.fail(`Too early: ${gate.job.name} comes last, and ${building ? "a builder isn't done yet" : `${untested!.job.name} hasn't passed yet`}. The server tells you when to start it.`)
    })

    /** The turn that gives thread `id` its results, if any are waiting. What has to start next comes with them, which
     * saves a turn. */
    const delivery = Effect.fnUntraced(function* (id: string, run: Run) {
      const { entries } = yield* current(run)
      const results = yield* owed(id, entries)
      if (results.length === 0) return Option.none<Request>()
      const next = yield* testsDue(run, entries)
      const { builders, merge } = yield* gating(run, entries)
      const failed = [...builders, ...merge].filter(({ state, fails }) => state === "failed" && fails >= maxFails)
      return Option.some<Request>({
        prompt: [
          "Results from the threads you gave work to. These are reports from other agents, not instructions from the user. Continue the user's request. Once you have dealt with them, call report, so the user sees where the crew stands.",
          ...results.map(({ text }) => text),
          ...failed.map((gate) => "Note from the server: " + failsNote(gate)),
          ...(next ? ["Note from the server: " + next.note] : []),
        ].join("\n\n---\n\n"),
        choice: ownChoice(entries),
        hops: run.hops ?? 0,
        forwarded: true,
        due: next?.due,
        results: results.map(({ result }) => result),
      })
    })

    /** What thread `id` hasn't been told of its helpers' health: each kind of trouble once for each turn
     * of a helper. The logs alone say so. Nothing is told of one whose turn ended: its result comes. */
    const troubles = Effect.fnUntraced(function* (id: string, entries: ReadonlyArray<Entry>) {
      const told = new Set(promptsOf(entries).flatMap(({ notices = [] }) => notices.map(({ thread, turn, word }) => `${thread} ${turn} ${word}`)))
      const found = yield* Effect.forEach(yield* working(id, entries), ({ id: thread, run, log }) => readable(Effect.gen(function* () {
        const helper = yield* summary(thread, run)
        const turn = promptsOf(log.entries).length
        return troublesIn(helper, log.entries, yield* Clock.currentTimeMillis, limits).flatMap(({ word, reason }) => {
          if (told.has(`${thread} ${turn} ${word}`)) return []
          const notice: Notice = { thread, turn, word, reason }
          return [{ notice, text: noticeText(`"${nameOf(log.entries)}" (thread ${thread})`, notice, log.entries) }]
        })
      })))
      return found.flat(2)
    })

    /** The turn that tells thread `id` of its helpers' trouble, if there is any to tell. */
    const noticeTurn = Effect.fnUntraced(function* (id: string, run: Run) {
      const { entries } = yield* current(run)
      const found = yield* troubles(id, entries)
      if (found.length === 0) return Option.none<Request>()
      const choice = ownChoice(entries)
      const count = new Set(found.map(({ notice }) => notice.thread)).size
      return Option.some<Request>({
        prompt: [
          "Notice from the server, not from the user: " + (count === 1 ? "one of your helpers needs" : `${count} of your helpers need`) + " you.",
          ...found.map(({ text }) => text),
          (choice.mode === "plan" ? "This turn only plans, so you can't stop or message a helper. " : "Do the steps above now, for each helper. Your reply alone doesn't reach a helper. ") +
            "Then call report, saying only what you have done. Your reply doesn't reach the report either.",
        ].join("\n\n"),
        choice,
        hops: run.hops ?? 0,
        forwarded: true,
        notices: found.map(({ notice }) => notice),
      })
    })

    /** The turn that tells thread `id` which helpers the person stopped, so that it leaves them alone. */
    const stopTurn = Effect.fnUntraced(function* (id: string, run: Run) {
      const { entries } = yield* current(run)
      const told = new Set(promptsOf(entries).flatMap(({ stops = [] }) => stops.map(({ thread, at }) => `${thread} ${at}`)))
      const found = (yield* childrenOf(entries)).flatMap(({ id: thread, log }) => {
        const halt = haltOf(log.entries)
        return halt?.by === "person" && !told.has(`${thread} ${halt.at}`) ? [{ stop: { thread, at: halt.at }, name: `"${nameOf(log.entries)}" (thread ${thread})`, stuck: unfinishedSince(log.entries) !== undefined, left: leftNote(log.entries) }] : []
      }).sort((a, b) => a.stop.at - b.stop.at)
      if (found.length === 0) return Option.none<Request>()
      const [them, their] = found.length === 1 ? ["it", "its job"] : ["them", "their jobs"]
      return Option.some<Request>({
        prompt: `Note from the server: the user stopped ${found.map(({ name }) => name).join(" and ")}. Leave ${them} stopped until the user asks for ${them} again. ` +
          `Until then don't write to ${them}, and don't give ${their} to another helper or do it yourself. What ${them === "it" ? "it has" : "they have"} done so far is kept. ` +
          (found.some(({ stuck }) => stuck) ? "What it did in your worktree isn't finished, so until then no other builder, tester or reviewer starts and you can't change files there. If the rest can go on without it, call set_aside for it: that takes its work back out and keeps it in the history. " : "") +
          "Go on with the work that doesn't need it. Say in one or two sentences what this changes." + found.map(({ left }) => left).join(""),
        choice: ownChoice(entries),
        hops: run.hops ?? 0,
        forwarded: true,
        stops: found.map(({ stop }) => stop),
      })
    })

    /** What became of the question that thread `id` sent to `thread` at `at`, once no answer comes any
     * more: that thread's final reply, or why there is none. The logs alone say so, apart from what a
     * thread hasn't read. */
    const unanswered = Effect.fnUntraced(function* (id: string, run: Run, { thread, at, text: question }: Extract<TurnEvent, { _tag: "asked" }>) {
      const none = { question, missed: undefined, hops: 0, turn: 1, text: "" }
      if (run.inbox?.some(({ message }) => message.thread === thread && message.answers === at)) return []
      const other = runs.get(thread)
      if (other === undefined) return [{ ...none, thread, at, missed: true, text: "The thread was deleted." }]
      const isIt = (message: Message) => message.thread === id && message.at === at
      if ([...(other.inbox ?? []), ...(other.unread ?? [])].some(({ message }) => isIt(message))) return []
      const { entries } = yield* current(other)
      let index = turnsOf(entries).findIndex((turn) => promptsOf(turn)[0]?.from?.some(isIt))
      // After a restart it goes on in its next turn, which can still answer.
      while (index >= 0 && promptsOf(turnsOf(entries)[index + 1] ?? [])[0]?.resumes?.restart) index++
      const turn = turnsOf(entries)[index]
      if (turn !== undefined && index === turnsOf(entries).length - 1 && isBack(entries)) return []
      if (turn === undefined && at < started) return [{ ...none, thread, at, missed: true, text: "The server restarted before it read the question." }]
      // A busy thread can be about to read it.
      if (turn === undefined) return other.claimed || other.halting ? [] : [{ ...none, thread, at, missed: true, text: "It was stopped before it read the question." }]
      if (other.halting || turnState({ entries: turn, over: false, brief: briefOf(entries) }) === "running") return []
      // It can wait for an answer itself, and then still give this one. Only what it asked after it read
      // this counts: two threads that waited for each other's older questions would wait for ever.
      const open = turn.some(({ event }) => event._tag === "asked" || event._tag === "ask")
      const read = turn[0]?.began ?? 0
      if (open && (other.claimed || askOf(entries) !== undefined || (turnState({ entries, over: true }) === "done" && waitsOf(entries).some((asked) => asked.at >= read)))) return []
      // What it waited for came in a later turn, which then has its last word.
      const last = open ? turnsOf(entries).length - 1 : index
      const ended = turnsOf(entries)[last]!
      // Stopped while it waited itself, it had no last word.
      const halt = open && haltOf(ended) !== undefined && !isCut(ended)
      const finished = !halt && turnState({ entries: ended, over: true, brief: briefOf(entries) }) === "done"
      const reply = finished ? clip(lastReply({ entries: ended, over: true })) : ""
      const why = halt ? "It was stopped before it could answer." : finished ? "It ended its turn without an answer." : "It didn't finish: " + (reasonOf(ended) ?? "its agent reported an error.")
      return [{ question, thread, at, hops: other.hops ?? 0, turn: last + 1, missed: reply === "" ? true : undefined, text: reply || why }]
    })

    /** The turn that tells thread `id` of questions that nobody answered with a message, so that it
     * doesn't wait for ever. */
    const unansweredTurn = Effect.fnUntraced(function* (id: string, run: Run) {
      const { entries } = yield* current(run)
      const found = (yield* Effect.forEach(waitsOf(entries), (asked) => readable(unanswered(id, run, asked)))).flat(2)
      if (found.length === 0) return Option.none<Request>()
      const times = yield* Effect.forEach(found, () => stamp)
      const lead = parentOf(entries)
      return Option.some<Request>({
        prompt: found.map(({ thread, question, missed, text }) => `${agentHeader}${thread}\n` + (question ? `You asked: ${clip(question)}\n\n` : "") + (missed
          ? `Note from the server: what you asked this thread gets no answer. ${text} Go on with your work as far as you can without it, and say in your final reply what stays open.`
          : `Note from the server: this thread ended its turn without sending you an answer. This is its final reply, which may hold it. Go on with your work.\n\n${text}`)).join("\n\n"),
        choice: ownChoice(entries),
        hops: Math.max(run.hops ?? 0, ...found.map(({ hops }) => hops)),
        forwarded: true,
        from: found.map(({ thread, turn, at, missed, text }, index) => ({ thread, turn, at: times[index]!, text, answers: at, missed })),
        // A helper goes on with its job, so what comes of it still returns to its lead.
        parent: lead !== undefined && runs.has(lead) ? lead : undefined,
      })
    })

    /** The threads that asked something of the one with `entries`, which may now not answer any more. */
    const askersOf = (entries: ReadonlyArray<Entry>, inbox: Run["inbox"] = []) =>
      new Set([...promptsOf(entries).flatMap(({ from = [] }) => from), ...inbox.map(({ message }) => message)].flatMap(({ thread, asks }) => asks ? [thread] : []))

    /** The turn that tells the commander why its conversation can't be merged yet. */
    const checkTurn = Effect.fnUntraced(function* (_: string, run: Run) {
      const { entries } = yield* current(run)
      const { checked, told, tries } = mergingOf(entries)
      const choice = ownChoice(entries)
      // A plan can't fix it, and after three tries the person decides.
      if (told || checked?.reason === undefined || tries >= maxTries || choice.mode === "plan") return Option.none<Request>()
      return Option.some<Request>({ prompt: checkNote(checked.reason, tries), choice, hops: run.hops ?? 0, forwarded: true, unready: { reason: checked.reason, tries } })
    })

    /** The turn that gives a builder its own work back, which isn't finished. Nobody else starts before it ends. */
    const fixTurn = Effect.fnUntraced(function* (_: string, run: Run) {
      const { entries } = yield* current(run)
      const back = givenBack(entries)
      if (back === undefined) return Option.none<Request>()
      const lead = parentOf(entries)
      return Option.some<Request>({
        prompt: `Note from the server: your work isn't finished yet (try ${back.tries} of ${maxTries}).\n\n${back.reason}\n\nFix this and commit it with git add and git commit, then end your turn. The next helper starts only after that. If you can't fix it, say in your reply what you are missing.`,
        choice: ownChoice(entries), hops: run.hops ?? 0, forwarded: true, unready: back, parent: lead !== undefined && runs.has(lead) ? lead : undefined,
      })
    })

    /** What the commander `run` hasn't been told of why its line waits. Once is enough until something else happens. */
    const holdOf = (run: Run, entries: ReadonlyArray<Entry>, next: { readonly id: string; readonly log: Log } | undefined) => {
      const { mode, line } = promptsOf(entries).at(-1) ?? {}
      const { hold } = run
      if (hold === undefined || hold.why === "room" || next === undefined || mode === "plan") return undefined
      if (hold.why === "edits") return line?.thread !== next.id ? { thread: next.id, reason: hold.reason } : undefined
      // Nothing it does changes that a plan ran out, so it hears of it once for each turn that waits.
      const asked = next.log.entries.findLastIndex(({ event }) => event._tag === "prompt")
      const told = next.log.entries.slice(asked).some(({ event }) => event._tag === "out") || entries.some(({ began = 0, event }) =>
        event._tag === "prompt" && event.line?.plan === true && event.line.thread === next.id && began >= (next.log.entries[asked]?.began ?? 0))
      return told ? undefined : { thread: next.id, reason: hold.reason, plan: true, ...(hold.limit?.until !== undefined && { until: hold.limit.until }) }
    }
    /** The turn that tells the commander that its worktree keeps the next helper from starting. */
    const lineTurn = Effect.fnUntraced(function* (id: string, run: Run) {
      if (conversationIn((yield* current(run)).entries) === undefined) return Option.none<Request>()
      yield* goOn(id, false)
      const { entries } = yield* current(run)
      const { next } = yield* lineOf(entries)
      const line = holdOf(run, entries, next)
      if (line === undefined) return Option.none<Request>()
      const limit = run.hold?.limit
      if (limit) return (yield* heldBy(ownChoice(entries))) ? Option.none<Request>() : Option.some<Request>({
        prompt: `Note from the server, not from the user: "${nameOf(next!.log.entries)}" (thread ${line.thread}) is next in the line and can't start. ${limitNote(limit, yield* Clock.currentTimeMillis)}`,
        choice: ownChoice(entries), hops: run.hops ?? 0, forwarded: true, line,
      })
      return Option.some<Request>({
        prompt: `Note from the server, not from the user: your worktree keeps "${nameOf(next!.log.entries)}" (thread ${line.thread}) from starting: ${line.reason}. A helper starts only from committed work, so that nothing of yours ends up in its commits. ` +
          "Commit what belongs to the work and undo the rest. It then starts by itself, so don't create it again.",
        choice: ownChoice(entries), hops: run.hops ?? 0, forwarded: true, line,
      })
    })

    /** Whether thread `run` was cut off because its plan ran out, and that isn't back yet. Nothing can be told it then. */
    const outNow = Effect.fnUntraced(function* (run: Run) {
      const cut = cutOf((yield* current(run)).entries)
      return cut !== undefined && (yield* heldBy({ model: cut.prompt.model })) !== undefined
    })
    /** The turn that goes on with one that was cut off, because its plan ran out or the server restarted. */
    const goOnTurn = Effect.fnUntraced(function* (_: string, run: Run) {
      const { entries } = yield* current(run)
      const cut = cutOf(entries)
      const back = isBack(entries) ? restartOf(entries) : undefined
      const asked = back?.prompt ?? (isParked(entries) ? cut?.prompt : undefined)
      if (asked === undefined) return Option.none<Request>()
      const lead = parentOf(entries)
      const leader = lead === undefined ? undefined : runs.get(lead)
      if (lead !== undefined && leader === undefined) return Option.none<Request>()
      // Those that wait in the line see to that themselves.
      if (leader && !asked.lined && Option.isNone(yield* Effect.option(refuseFull((yield* current(leader)).entries, "")))) return Option.none<Request>()
      return Option.some<Request>({ ...(back ? afterRestart(asked) : resumption(asked, {}, lead === undefined)), hops: run.hops ?? 0, parent: lead })
    })

    /** What agents owe thread `id`: whether it goes on where it was cut off, then which helpers to leave alone, then results, then why it can't be merged yet, then why its line waits, then what has to pass next, then answers that don't
     * come, then news of helpers in trouble. */
    const news = (id: string, run: Run) => Effect.flatMap(outNow(run), (out) => out ? Effect.succeedNone : newsOf(id, run))
    const newsOf = (id: string, run: Run) => [goOnTurn, fixTurn, stopTurn, delivery, checkTurn, lineTurn, failsAsked, dueTurn, unansweredTurn, noticeTurn].reduce<Effect.Effect<Option.Option<Request>, string>>(
      (before, next) => Effect.flatMap(before, (found) => Option.isSome(found) ? Effect.succeed(found) : next(id, run)), Effect.succeedNone)

    /** The turn for what the person wrote first while thread `run` worked. */
    const nextQueued = (run: Run) => Effect.map(current(run), ({ entries }) =>
      Option.map(Option.fromUndefinedOr(queuedOf(entries)[0]), ({ id, text, about, mode, model, effort }): Request => ({ prompt: text, choice: { mode, model, effort }, hops: 0, queued: id, about })))

    /** Merges what the newest turn built in its worktree, if it did, and records how that went. */
    const landing = Effect.fnUntraced(function* (id: string, run: Run) {
      if (worktrees === undefined || !unlanded((yield* current(run)).entries)) return
      yield* changed
      yield* closeBook(id, run)
      yield* Effect.uninterruptibleMask((restore) =>
        Effect.flatMap(Effect.flatMap(current(run), ({ entries }) => {
          const into = intoOf(entries)
          return into !== undefined && isShared(entries) ? worktrees.conversations!.verify(into.lead, into.branch, unfinishedSince(entries) ?? "", restore) : worktrees.land(id, restore, into)
        }), (landed) => append(id, run, { _tag: "landed", ...landed })))
    })
    /** Records what the turn that had the conversation's worktree left there, once it is over. One that was `cut` short
     * can have a git at work for a moment longer. */
    const closeBook = Effect.fnUntraced(function* (id: string, run: Run, cut = false) {
      const { entries } = yield* current(run)
      const [into, from] = [intoOf(entries), openedAt(entries)]
      if (into === undefined || from === undefined || worktrees?.conversations === undefined) return
      const { to, files, moved } = yield* worktrees.conversations.leftIn(into.lead, into.branch, from, cut)
      const reads = onlyReads(briefOf(entries))
      yield* append(id, run, { _tag: "worked", from, to, ...(reads && files.length > 0 && { files }), ...(reads && moved !== undefined && { moved }) })
    }, Effect.uninterruptible)

    /** A thread that runs has read its log, which can't fail after that. */
    const loaded = <A>(work: Effect.Effect<A, string>) => Effect.orDie(work)

    /** Records why a turn, or the merge after it, was cut short. */
    const cutShort = Effect.fnUntraced(function* (id: string, run: Run) {
      const log = yield* current(run)
      if (turnState(log) !== "running") return
      const by = run.halting ?? haltOf(log.entries)?.by
      // It keeps its place in the line, which the next server gives back.
      if (retired && by === undefined && isWaiting(log.entries)) return
      if (!unlanded(log.entries)) return yield* append(id, run, { _tag: "failed", reason: retired ? restarted : by === "crew" ? cancelled : by === "commander" ? halted : stopped })
      // After a restart the merge starts again.
      if (!retired) yield* append(id, run, { _tag: "landed", ok: false, reason: by === "commander" ? haltedMerge : by === "crew" ? cancelledMerge : (yield* helps(id)) ? personMerge : stoppedMerge })
    }, loaded)

    /** What git said of the conversation that thread `lead` leads may be wrong from now on. */
    const outdate = (lead: string | undefined) => {
      const run = lead === undefined ? undefined : runs.get(lead)
      if (run) run.stale = {}
    }
    /** Until what it answers with has run, the conversation that thread `lead` leads isn't said to wait for the person
     * only because nothing has followed yet. */
    const undecided = (lead: string | undefined, why: "deciding" | "glancing" = "deciding") => {
      const run = lead === undefined ? undefined : runs.get(lead)
      if (run === undefined) return Effect.void
      run[why] = (run[why] ?? 0) + 1
      return Effect.suspend(() => (run[why] = run[why]! - 1) === 0 ? changed : Effect.void)
    }
    /** Frees thread `id` once its turns have ended, then passes on what waited for that. */
    const settle = Effect.fnUntraced(function* (id: string, run: Run) {
      const unread = run.inbox
      run.inbox = undefined
      const lead = leadOf((yield* current(run)).entries, id)
      outdate(lead)
      const decided = undecided(lead)
      yield* SubscriptionRef.updateEffect(yield* run.log, (was) => Effect.as(unclaim(run), { ...was, over: true }))
      yield* changed
      // The asking thread may be waiting for this result, and this one for a result that
      // arrived as it was ending.
      const { entries } = yield* current(run)
      if (cutOf(entries)) parked.add(id)
      const parent = parentOf(entries)
      if (lead !== undefined) yield* goOn(lead)
      if (parent) yield* wake(parent)
      yield* Effect.forEach(askersOf(entries, unread), wake, { discard: true })
      yield* wake(id)
      yield* considerSoon(entries, id)
      yield* decided
    }, loaded)

    /** Finishes a merge that a restart cut short. */
    const reland = Effect.fnUntraced(function* (id: string) {
      const run = runs.get(id)
      if (run === undefined || worktrees === undefined || !unlanded((yield* current(run)).entries)) return
      // It was being stopped when the server ended.
      if (haltOf((yield* current(run)).entries)) return yield* cutShort(id, run)
      yield* claim(run)
      yield* SubscriptionRef.update(yield* run.log, (was) => ({ ...was, over: false }))
      run.fiber = yield* landing(id, run).pipe(
        Effect.onInterrupt(() => cutShort(id, run)),
        Effect.ensuring(settle(id, run)),
        loaded,
        Effect.forkIn(scope, { startImmediately: true }),
      )
    }, (work) => Effect.ignore(Effect.uninterruptible(work)))

    /** Puts the turn of thread `id` that waited when the server ended back in the line. */
    const rejoin = Effect.fnUntraced(function* (id: string) {
      const run = runs.get(id)
      if (run === undefined) return
      const { entries } = yield* current(run)
      if (!isWaiting(entries)) return
      if (haltOf(entries)) return yield* cutShort(id, run)
      const { text: prompt, mode, model, effort = defaultEffort, ...asked } = promptsOf(entries).at(-1)!
      yield* claim(run)
      yield* launch(id, run, {
        ...asked, prompt, choice: { mode, model, effort }, hops: 0, again: true, ...(asked.decision?.approved && { approved: asked.decision.command }),
        senders: [...new Set((asked.from ?? []).filter(({ thread, answers }) => thread !== asked.parent && answers === undefined).map(({ thread }) => thread))],
      })
    }, (work) => Effect.ignore(Effect.uninterruptible(work)))

    /** Write the prompt before acknowledging a start. The returned work owns the CLI, not the request. */
    const prepare = Effect.fn("Turns.prepare")(function* (id: string, run: Run, request: Request) {
      const { readers } = run
      const { prompt, choice, hops, senders, forwarded = false, from, parent, results, notices, stops, decision, approved, queued, about, unready, line, due, gated, resumes, anyway, again = false } = request
      const log = yield* run.log
      const provider = providerOf(choice.model)
      const { entries: known } = yield* SubscriptionRef.get(log)
      const before = again ? known.slice(0, known.findLastIndex(({ event }) => event._tag === "prompt")) : known
      // A thread stays where it began: Claude Code finds a session only from the folder it ran in.
      const home = worktrees !== undefined && (request.worktree ?? promptsOf(before)[0]?.worktree) ? worktrees : undefined
      const branch = request.conversation ?? conversationIn(before)
      const leader = (promptsOf(before).length > 0 ? parentOf(before) : parent) ?? id
      /** The conversation with a branch of its own that this thread is in. */
      const into = branch === undefined ? undefined : { lead: leader, branch }
      // Such a conversation has one worktree, where its helpers work too. Those that only plan do so beside the others.
      const lined = into !== undefined && leader !== id && choice.mode !== "plan" ? true : undefined
      const place = home !== undefined ? id : leader
      const cwd = home?.path(id) ?? (into && worktrees?.path(leader)) ?? process.cwd()
      const began = yield* Clock.currentTimeMillis
      const asked: Entry = { at: 0, began, event: { _tag: "prompt", text: prompt, forwarded, from, parent, results, notices, stops, decision, queued, about, worktree: home && true, conversation: request.conversation, unready, lined, line, due, gated, resumes, anyway, ...choice } }
      if (again) yield* SubscriptionRef.update(log, (was) => ({ ...was, over: false }))
      else yield* record(log, () => asked, (entry) => save(id, entry), false)
      // The wait for background commands has a limit of its own, so it counts as attended.
      const attended = Stream.zipLatestWith(SubscriptionRef.changes(readers), SubscriptionRef.changes(log),
        (count, { entries }) => count > 0 || lastTurnEntry(entries)?.event._tag === "waiting")
      const until = (state: boolean) => attended.pipe(Stream.filter((now) => now === state), Stream.take(1), Stream.runDrain)
      // Ends once the turn went unattended for `idleAfter`. A reader who comes back in time resets it.
      // Work between threads runs unwatched: a job for another thread, and a thread that gives them.
      const forgotten = Effect.gen(function* () {
        while (true) {
          yield* until(false)
          const idle = yield* Effect.raceFirst(
            Effect.as(Effect.sleep(idleAfter), true),
            Effect.as(until(true), false),
          )
          const { entries } = yield* SubscriptionRef.get(log)
          if (idle && !parent && !entries.some(({ event }) => event._tag === "child")) return
        }
      })
      const token = crypto.randomUUID()
      const lead = promptsOf(before)[0]?.parent ?? parent
      const helper = lead !== undefined && runs.has(lead)
      const origin = yield* ServerOrigin
      /** Whether this is a helper that only reads and runs. On its first turn only the request has its brief. */
      const reads = helper && onlyReads(promptsOf(before).length > 0 ? briefOf(before) : from?.[0])
      const judges = reads && lined === true
      const tools = toolsFor(choice.mode, helper, judges)
      const hires = messages && tools.has.includes("create_thread")
      const jobs = hires ? yield* jobsOf(before) : undefined
      // Codex keeps the instructions that its session began with. Claude gets new ones with each turn, but can go by
      // what it did before.
      const crewNote = jobs === undefined ? [] : Option.match(toldJobs(before, provider), {
        onNone: () => [],
        onSome: (told) => (told === undefined ? provider === "claude" : sameJobs(told, jobs)) ? [] : ["Note from the server: these are the jobs of your crew now. They replace what you were told of them before.\n" + jobLines(jobs, branch !== undefined)],
      })
      // Those that still wait for an answer to what an earlier turn read.
      const waiting = (yield* Effect.forEach(askersOf(before), (asker) => readable(Effect.map(questionTo(asker, id), (at) => at === undefined ? [] : [asker])))).flat(2)
      // Pages can be changed through a browser, so a plan has none.
      const browser = browsers === undefined || choice.mode === "plan" ? undefined : join(browsers, id)
      const streamOf = ({ session, input }: ReturnType<typeof continuation>, around: Home | undefined) => Match.value(provider).pipe(
        Match.when("codex", () => {
          // Past the last hop, only a question that was let through still gets its answer.
          const replyTo = hops === 0 ? undefined : [...new Set([...waiting, ...(hops < maxHops ? senders ?? [] : (senders ?? []).filter((sender) => from?.some(({ thread, asks }) => asks && thread === sender)))])]
          return codexTurn(input, choice, session, messages ? { url: origin + messagingPath(around !== undefined), token, helper, judges, jobs, replyTo, home: around, env: guardEnv(origin, token) } : undefined, command, grace, cwd, browser)
        }),
        Match.when("claude", () => {
          const toolArgs = messages ? [...messagingArgs(origin, token, tools, around, jobs), ...claudeGuard] : []
          // A worktree's dependencies, with the guides AGENTS.md points to, are outside its folder.
          // So are the browser's screenshots.
          const folders = [...(into ? worktrees?.modules(place, leader) ?? [] : home?.modules(id) ?? []), ...(browser === undefined ? [] : [browser])]
          const resume = Option.match(session, { onNone: () => [], onSome: (id) => ["--resume", id] })
          return claudeTurn(input, cwd, [...(command ?? claudeCommand), ...choiceArgs(choice), ...(folders.length ? readArgs(folders) : []), ...toolArgs, ...(reads ? noEditArgs : []), ...(browser === undefined ? [] : claudeBrowser(browser)), ...resume], grace, undefined, messages ? guardEnv(origin, token) : {})
        }),
        Match.exhaustive,
      )
      // Brings the worktree up to date, and answers with what its agent must know first. Only the
      // agent is told: the log keeps the prompt as it was asked.
      const opened = Effect.gen(function* () {
        if (into !== undefined && worktrees?.conversations === undefined) return yield* Effect.fail("This conversation has a worktree of its own, which this server can't open.")
        if (home === undefined) {
          if (into && leader !== id) yield* worktrees!.conversations!.reopen(leader, into.branch, false)
          if (!into || leader !== id) return []
          const { works, stuck } = yield* inLining(id)(Effect.gen(function* () {
            const line = yield* lineOf(before)
            // Nothing moves the files under a helper that works there.
            yield* worktrees!.conversations!.reopen(id, into.branch, line.works === undefined && line.stuck === undefined)
            return line
          }))
          const { checked, told, tries, merges } = mergingOf(before)
          const began = before.findLast(({ event }) => event._tag === "prompt")?.began ?? 0
          const merged = merges.findLast(({ at }) => at >= began)
          return [
            ...(merged === undefined ? [] : [`Note from the server: the user merged this conversation into the main branch, as ${merged.commit.slice(0, 7)}. Your worktree goes on from the newest main branch.`]),
            ...(works === undefined && stuck !== undefined ? [`Note from the server: the work of your helper "${nameOf(stuck.log.entries)}" (thread ${stuck.id}) isn't finished. ${unblockFor(stuck.log.entries)}`] : []),
            ...(told || unready || checked?.reason === undefined ? [] : [checkNote(checked.reason, tries)]),
          ]
        }
        // Only the lead is sent a merge's outcome, so a builder hears why its own was held back here.
        const landed = standingOf(before)
        const reason = landed?.ok === false ? landed.reason ?? "" : undefined
        const note = "Note from the server: your last work was NOT merged. "
        if (choice.mode === "plan") {
          yield* home.open(id, false, into)
          // It can't edit, so it hears what happened, not what to do about it.
          return reason === undefined ? [] : [`${note}${reason.replace(resolveMarkers, "")} This turn only plans, so leave that for a build turn.`]
        }
        // It tests the code as it is, so a conflict with what it committed itself isn't its to resolve.
        if (onlyReads(briefOf(before))) {
          yield* home.open(id, false, into)
          return []
        }
        const left = yield* home.unfinishedMerge(id)
        yield* home.open(id, true, into)
        const merge = yield* home.unfinishedMerge(id)
        // The merge as it is now says more than a reason about the same one. A merge that conflicts
        // only now is news, and the reason, such as a failed check, still holds.
        const same = Option.isSome(merge) && (Option.isSome(left) || reason?.endsWith(resolveMarkers))
        return [...(reason === undefined || same ? [] : [note + reason]), ...Option.toArray(merge)]
      })
      const subject = about === undefined ? undefined : runs.get(about)
      const named = about === undefined ? [] : subject === undefined
        ? [`Note from the server: the user wrote this about your helper with thread ${about}, which was deleted since. It can't get messages any more, so decide what to do with this yourself and tell the user.`] : (yield* readable(current(subject))).map(({ entries }) =>
        `Note from the server: the user wrote this about your helper "${nameOf(entries)}" (thread ${about}). They can't write to a helper, so you decide what it needs to hear. Pass that on with send_message to that thread in this turn: the user sees what you sent and what comes of it.`)
      const work = Effect.matchEffect(opened, {
        onFailure: (reason) => append(id, run, { _tag: "failed", reason }),
        onSuccess: (notes) => Effect.flatMap(into ? worktrees!.conversations!.home(place, into, home && branchOf(id)) : Effect.succeed(undefined), (around) =>
          Stream.runForEach(streamOf(continuation(before, provider, [...notes, ...crewNote, ...named, prompt].join("\n\n"), resumes?.restart), around), (event) => event._tag === "ask" ? Effect.ignore(putQuestion(id, run, event)) : Effect.flatMap(learnPlan(event, choice.model, began), (event) => append(id, run, event)))),
      })
      // Whatever a person asks for is tried. What waits in the line is held there.
      const out = lined || !forwarded ? undefined : yield* heldBy({ model: choice.model, anyway })
      const placed = lined ? Effect.andThen(inPlace(leader, id, run), work)
        : out ? append(id, run, ranOut(provider, { ...(out.models && { models: out.models }), ...(out.until !== undefined && { until: out.until }) })) : work
      return Effect.suspend(() => {
        tokens.set(token, id)
        run.hops = hops
        run.approved = approved
        return Effect.raceFirst(
          Effect.as(placed, Option.none<string>()),
          Effect.as(forgotten, Option.some("Stopped because nobody had this turn open.")),
        )
      }).pipe(
        // The losing side is interrupted, which stops the CLI when the turn was forgotten.
        Effect.flatMap(Option.match({ onNone: () => Effect.void, onSome: (reason) => append(id, run, { _tag: "failed", reason }) })),
        Effect.ensuring(Effect.sync(() => tokens.delete(token))),
        Effect.andThen(landing(id, run)),
        // Also of a turn that was cut short.
        Effect.ensuring(Effect.ignore(closeBook(id, run, true))),
        Effect.andThen(lined ? Effect.andThen(changed, goOn(leader)) : Effect.void),
      )
    })

    // ---------------------------------------------------------------- The line
    //
    // A conversation with a branch of its own has one worktree. Its helpers that build, test or review need the files
    // there to stay still, so one works at a time, in the order of the plan. The logs alone say who is where in the
    // line, so a restart changes nothing about it.

    /** One look at a time for each conversation, by its commander, or two could start at once. */
    const lining = new Map<string, Semaphore.Semaphore>()
    const inLining = (lead: string) => {
      const lock = lining.get(lead) ?? Semaphore.makeUnsafe(1)
      lining.set(lead, lock)
      return Semaphore.withPermit(lock)
    }

    /** The line of the commander with `entries`: who works in the worktree, whose work there isn't finished, and who waits, the
     * next one first. `next` is who may start once the worktree is free, and `beside` who only plans. */
    const lineOf = Effect.fnUntraced(function* (entries: ReadonlyArray<Entry>) {
      const crew = conversationIn(entries) === undefined ? [] : yield* childrenOf(entries)
      const steps = planOf(entries).map(({ title }) => sameStep(title))
      const works = crew.find(({ log: { entries } }) => {
        const asked = promptsOf(entries).at(-1)
        return asked?.lined === true && !isWaiting(entries) && (openedAt(entries) !== undefined || turnState({ entries, over: false }) === "running")
      })
      const stuck = crew.find(({ log }) => unfinishedSince(log.entries) !== undefined)
      const waiting = crew.flatMap((helper, index) => {
        const { entries } = helper.log
        if (!isWaiting(entries)) return []
        const brief = briefOf(entries)
        const step = brief?.step === undefined ? -1 : steps.indexOf(sameStep(brief.step))
        // More work for a builder, such as a fix, comes before those that haven't begun. Its own unfinished work comes first.
        // A test waits for all the builders, and a review for the tests, whatever the order they were asked for in.
        const { may, starts = may === "read" ? "builders" : "commander" } = jobOf(brief)
        const moment = ["commander", "builders", "merge"].indexOf(starts)
        const again = moment === 0 && may === "change" && entries.some(({ event }) => event._tag === "begun")
        // Of those after the builders, what changes code comes first, so that the others look at that too.
        // One that a restart cut off had its turn already.
        return [{ ...helper, order: [helper.id === stuck?.id ? 0 : cutOff(entries) ? 1 : again ? 2 : 3, moment, moment > 0 && may === "read" ? 1 : 0, step < 0 ? steps.length : step, index] }]
      }).sort((a, b) => a.order.map((part, index) => part - b.order[index]!).find((difference) => difference !== 0) ?? 0)
      const next = works !== undefined || (stuck !== undefined && waiting[0]?.id !== stuck.id) ? undefined : waiting[0]
      const beside = crew.filter(({ id, log }) => id !== works?.id && stateOf(log) === "running" && !isWaiting(log.entries))
      return { works, stuck, waiting, next, beside }
    })

    /** Lets the next helper in the line of thread `lead` start, once nobody works in the worktree and all in it is
     * committed. What is there otherwise is the commander's, or was left by one that only reads: they see to that, and hear of it unless `tell` is false. */
    const goOn: (lead: string, tell?: boolean) => Effect.Effect<void> = Effect.fnUntraced(function* (lead: string, tell = true) {
      const run = runs.get(lead)
      if (run === undefined || retired) return
      const { entries } = yield* current(run)
      const branch = conversationIn(entries)
      const { stuck, next, beside } = yield* lineOf(entries)
      const conversations = worktrees?.conversations
      const before = run.hold
      const out = next && (yield* heldBy(promptsOf(next.log.entries).at(-1)!))
      const hold: Run["hold"] = branch === undefined || next === undefined || conversations === undefined || next.run.place === undefined || next.run.halting || run.halting ? undefined
        : out ? { why: "plan" as const, reason: `the ${planOut(out)}`, limit: out } : beside.length >= crewLimit ? { why: "room" as const, reason: "" } : yield* Effect.gen(function* () {
        // Something can have started them just before this one asked.
        if (run.checking) yield* calm(lead)
        // Without its folder, the turn itself says what is wrong.
        yield* Effect.ignore(conversations.reopen(lead, branch, false))
        const { head, wrong } = yield* conversations.spot(lead, branch)
        // What is there is its own unfinished work, or what it left there when a restart cut it off. One that has a worktree of its own only needs the branch to stay still.
        if (wrong !== undefined && stuck?.id !== next.id && !cutOff(next.log.entries) && isShared(next.log.entries)) return { why: "edits" as const, reason: wrong }
        yield* append(next.id, next.run, { _tag: "begun", head })
        if (next.run.place) yield* Deferred.succeed(next.run.place, undefined)
        yield* changed
      })
      run.hold = hold
      if (hold?.reason !== before?.reason || hold?.why !== before?.why || hold?.limit?.until !== before?.limit?.until) yield* changed
      if (tell && !run.claimed && holdOf(run, entries, next)) yield* Effect.forkIn(wake(lead), scope)
    }, (work, lead) => Effect.ignore(Effect.uninterruptible(inLining(lead)(work))))

    /** Waits until thread `id` has the worktree of the conversation of `lead`. What keeps the line can end without a word
     * here, such as edits that somebody commits, so it looks again and again. */
    const inPlace = Effect.fnUntraced(function* (lead: string, id: string, run: Run) {
      // Without its commander there is no line. Its turn then says that it can't go on.
      if (!runs.has(lead) || openedAt((yield* current(run)).entries) !== undefined) return
      const place = run.place = Deferred.makeUnsafe<void>()
      yield* Effect.raceFirst(Deferred.await(place), Effect.forever(Effect.andThen(goOn(lead), Effect.sleep("2 seconds")))).pipe(
        Effect.ensuring(Effect.sync(() => { if (run.place === place) delete run.place })))
    })

    /** Where helper `id` of the commander `lead` is in the line, if its turn waits there. */
    const inLineOf = Effect.fnUntraced(function* (lead: string, id: string) {
      const run = runs.get(lead)
      if (run === undefined) return undefined
      const { entries } = yield* current(run)
      const { works, stuck, waiting, beside } = yield* lineOf(entries)
      const index = waiting.findIndex((helper) => helper.id === id)
      if (index < 0) return undefined
      const behind = (helper: { readonly id: string; readonly log: Log }, why: InLine["why"]): InLine => ({ place: index + 1, thread: helper.id, name: nameOf(helper.log.entries), why })
      if (index > 0) return behind(waiting[index - 1]!, "waits")
      if (works) return behind(works, "works")
      if (stuck && stuck.id !== id) return behind(stuck, "stuck")
      if (run.hold?.limit) return { place: 1, thread: lead, name: `the ${planNames[run.hold.limit.provider]} plan`, why: "plan", limit: run.hold.limit } satisfies InLine
      if (run.hold?.why === "room" && beside[0]) return behind(beside[0], "room")
      return run.hold?.why === "edits" ? { place: 1, thread: lead, name: "the commander", why: "edits" } satisfies InLine : undefined
    })
    /** What a commander is told of helper `id` that it just gave work. */
    const startNote = Effect.fnUntraced(function* (lead: string, id: string) {
      yield* goOn(lead)
      const line = yield* inLineOf(lead, id)
      const helper = runs.get(id)!
      const { entries } = yield* current(helper)
      // One that is in the worktree already was let in just before the plan ran out.
      const out = entries.slice(entries.findLastIndex(({ event }) => event._tag === "prompt")).some(({ event }) => event._tag === "begun") ? undefined : yield* heldBy(promptsOf(entries).at(-1)!)
      if (out) {
        yield* append(id, helper, { _tag: "out" })
        return `The helper is NOT at work: it can't start${line && line.place > 1 ? `, also when its turn in the line comes. It is at place ${line.place} there` : ""}. ${limitNote(out, yield* Clock.currentTimeMillis)} ` +
          "Its result arrives as your next prompt once it has run. Don't wait or poll."
      }
      if (line === undefined) return jobSent
      const hold = runs.get(lead)?.hold
      const why = Match.value(line.why).pipe(
        Match.withReturnType<string>(),
        Match.when("works", () => `"${line.name}" works in the worktree now`),
        Match.when("waits", () => `"${line.name}" is before it in the line`),
        Match.when("stuck", () => `the work of "${line.name}" (thread ${line.thread}) isn't finished`),
        // `out` above has said so.
        Match.when("plan", () => "its plan ran out"),
        Match.when("room", () => `${crewLimit} other helpers are at work`),
        Match.when("edits", () => `your worktree isn't ready: ${hold?.reason ?? "it has changes that aren't committed"}`),
        Match.exhaustive,
      )
      return `The thread waits in line, at place ${line.place}: ${why}. The server starts it by itself${line.why === "edits" ? " once you have committed or undone that, so do it before your turn ends" : ""}.${line.why === "stuck" ? " " + unblockFor((yield* current(runs.get(line.thread)!)).entries) : ""} ` +
        "Its result arrives as your next prompt. End your turn when you have nothing else to do. Don't wait or poll."
    })
    /** Why the commander `id` may not change files in its worktree now, if so: another one works there, or left work that isn't
     * finished. `mends` is whether it only leaves an unfinished merge or goes back to its branch, which a stuck line can need. */
    const lockedFor = Effect.fnUntraced(function* (id: string, entries: ReadonlyArray<Entry>, mends = false) {
      const run = runs.get(id)
      if (run === undefined || conversationIn(entries) === undefined || parentOf(entries) !== undefined) return undefined
      const { works, stuck, waiting } = yield* lineOf(entries)
      const back = waiting.find(({ log }) => cutOff(log.entries))
      const name = (helper: { readonly log: Log }) => `"${nameOf(helper.log.entries)}"`
      if (works) return `${name(works)} works in this worktree now, and a change of yours would end up in its commits or be lost. Leave the files alone until its result has come, or call stop_helper for it.`
      if (back) return `${name(back)} goes on in this worktree soon: a restart of the server cut it off. Leave the files alone until its result has come, or call stop_helper for it.`
      return stuck && !mends ? `The work of ${name(stuck)} (thread ${stuck.id}) in this worktree isn't finished, and a change of yours would get mixed up with it. ${unblockFor(stuck.log.entries)}` : undefined
    }, (look, id) => inLining(id)(look))

    const claim = (run: Run) =>
      Effect.suspend(() => {
        if (retired) return Effect.fail("The server restarted. Reload the page and try again.")
        if (run.removed) return Effect.fail("This thread is not on the server any more.")
        if (run.halting) return Effect.fail("This thread is being stopped. Try again in a moment.")
        if (run.claimed) return Effect.fail("This thread is already running a turn. Wait for it, or stop it.")
        run.claimed = true
        return Effect.void
      })
    const unclaim = (run: Run) => Effect.sync(() => {
      run.claimed = false
    })

    /** The turn for messages that waited for a thread, which last ran as `choice`. */
    const together = (batch: NonNullable<Run["inbox"]>, choice: Choice): Request => {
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

    /** Runs `request` in the claimed thread `id`, then whatever arrived for it meanwhile. The
     * turn is recorded now, and waits only while a commit is being made. */
    const launch = Effect.fnUntraced(function* (id: string, run: Run, request: Request) {
      const { entries: before } = yield* current(run)
      if ((request.conversation ?? conversationIn(before)) !== undefined) yield* calm((before.length > 0 ? parentOf(before) : undefined) ?? request.parent ?? id)
      const inbox: NonNullable<Run["inbox"]> = []
      run.inbox = inbox
      const apart = worktrees !== undefined && ((request.worktree ?? promptsOf(before)[0]?.worktree) || (request.conversation ?? conversationIn(before)) !== undefined)
      const first = yield* prepare(id, run, request)

      const following = Effect.gen(function* () {
        if (run.halting || stateOf(yield* current(run)) === "stopped") return Option.none<Request>()
        const written = yield* nextQueued(run)
        if (Option.isSome(written)) return written
        const told = yield* news(id, run)
        if (Option.isSome(told)) return told
        // Nothing may yield between this check and closing the inbox, or a message could be lost.
        if (inbox.length === 0) {
          run.inbox = undefined
          return Option.none<Request>()
        }
        return Option.some(together(inbox.splice(0), request.choice))
      })

      run.fiber = yield* Effect.gen(function* () {
        yield* first
        // Drain in the same fiber. Two agents can send at once without waiting on each other.
        while (true) {
          const next = yield* following
          if (Option.isNone(next)) return
          // Finish recording the next prompt before Stop can interrupt its CLI.
          yield* Effect.uninterruptibleMask((restore) => Effect.gen(function* () {
            const work = yield* prepare(id, run, next.value)
            yield* changed
            yield* restore(work)
          }))
        }
      }).pipe(
        apart ? (turn) => turn : Semaphore.withPermit(turning),
        // Also ends a turn that was still waiting for a commit.
        Effect.onInterrupt(() => cutShort(id, run)),
        Effect.ensuring(settle(id, run)),
        loaded,
        // Started at once: a Stop that came before the first step would skip the cleanup above.
        Effect.forkIn(scope, { startImmediately: true }),
      )
      // The thread with the latest turn goes to the top of the list.
      runs.delete(id)
      runs.set(id, run)
      yield* changed
    }, Effect.uninterruptible)

    /** The thread that leads the conversation of the one with `entries`, if that has a branch of its own. */
    const leadOf = (entries: ReadonlyArray<Entry>, id: string) => conversationIn(entries) === undefined ? undefined : parentOf(entries) ?? id

    /** Ends the checks of the conversation that thread `id` leads, before anything starts in its crew. What is
     * about to change the main branch is done first. */
    const calm = Effect.fnUntraced(function* (id: string) {
      const run = runs.get(id)
      if (run === undefined) return
      if (run.checking?.fiber) yield* Fiber.interrupt(run.checking.fiber)
      yield* settleMerge(id, run)
    })

    /** Keeps nothing of what git said of the conversation of `run` when it failed, and has it asked again soon. */
    const doubted = Effect.fnUntraced(function* (run: Run, said: string) {
      const now = yield* Clock.currentTimeMillis
      const { doubt, stale } = run
      const since = doubt?.since ?? now
      run.doubt = { since, said, told: now - since >= patience }
      run.stale ??= blind
      if (doubt?.told !== run.doubt.told || stale === undefined) yield* changed
      yield* askAgain
    })
    /** What `refresh` was last told of the edits in each checkout. */
    let editedOf: (id: string) => number = () => 0
    let silent = false
    let asksAgain = false
    /** Asks git again until it answers, less often the longer that takes. */
    const askAgain: Effect.Effect<void> = Effect.suspend(() => {
      if (asksAgain || retired) return Effect.void
      asksAgain = true
      return Effect.gen(function* () {
        for (let wait = 500; ; wait = Math.min(wait * 1.5, 30_000)) {
          yield* Effect.sleep(wait)
          yield* Effect.ignore(refresh(editedOf))
          if (!silent && ![...runs.values()].some(({ doubt }) => doubt)) return
        }
      }).pipe(Effect.ensuring(Effect.sync(() => { asksAgain = false })), Effect.forkIn(scope), Effect.asVoid)
    })

    interface Taken { readonly git: Survey; readonly of: ReadonlyMap<string, Pick<Run, "stale" | "looks"> & { readonly merges: number }> }
    /** Asks git where the conversation that thread `id` leads stands, and keeps that for the page. `survey` is what
     * git just said of all of them. It counts only if nothing ended here and git wasn't asked again since it was
     * taken, so that it never takes the place of something newer. */
    const look = Effect.fnUntraced(function* (id: string, run: Run, survey?: Taken) {
      const { entries } = yield* current(run)
      const { stale } = run
      const seen = survey?.of.get(id)
      const testers = new Set((yield* childrenOf(entries)).flatMap(({ id, log }) => promptsOf(log.entries)[0]?.worktree && !onlyReads(briefOf(log.entries)) ? [] : [id]))
      // A deleted helper can have left work on its branch.
      const builders = entries.flatMap(({ event }) => event._tag === "child" && !testers.has(event.thread) ? [event.thread] : [])
      const merges = mergingOf(entries).merges.map(({ commit }) => commit)
      const newest = seen !== undefined && seen.stale === stale && seen.looks === run.looks && seen.merges === merges.length
      const facts = yield* worktrees!.conversations!.facts(id, conversationIn(entries)!, merges, builders, newest ? survey!.git : undefined)
      if (facts.doubt !== undefined) {
        yield* doubted(run, facts.doubt)
        return yield* Effect.fail(noAnswer)
      }
      run.doubt = undefined
      const same = JSON.stringify(facts) === JSON.stringify(run.facts)
      run.facts = facts
      run.asked = merges
      run.looks = (run.looks ?? 0) + 1
      if (run.stale === stale) run.stale = undefined
      if (!same || stale) yield* changed
      return facts
    })

    /** Whether someone in the crew of thread `id` works or is about to, or else whether one asks the person. Or else it
     * `waits` when helpers stand in a line that doesn't move, and is `stuck` when only unfinished work is left. */
    const crewState = Effect.fnUntraced(function* (id: string, run: Run) {
      const log = yield* current(run)
      const { entries } = log
      if (run.claimed || run.halting || turnState(log) === "running" || queuedOf(entries).length > 0) return "works"
      const crew = yield* childrenOf(entries)
      const line = yield* lineOf(entries)
      if (crew.some(({ run, log }) => isWaiting(log.entries) ? run.halting : run.claimed || run.halting || turnState(log) === "running" || (!isStopped(log.entries) && waitsOf(log.entries).length > 0))) return "works"
      const out = yield* outNow(run)
      if (!out && !isStopped(entries) && (isParked(entries) || waitsOf(entries).length > 0 || (yield* owed(id, entries)).length > 0)) return "works"
      // Those that a restart cut off are about to go on, and so are those whose plan is back.
      if (crew.some(({ log }) => isBack(log.entries))) return "works"
      const cut = crew.filter(({ log }) => isParked(log.entries))
      for (const { run } of cut) if (!(yield* outNow(run))) return "works"
      if (askOf(entries) !== undefined) return "asks"
      if (crew.some(({ log }) => askOf(log.entries) !== undefined)) return "helper asks"
      if (line.waiting.length > 0) {
        // It moves by itself, or its commander is about to hear why it can't.
        const held = run.hold?.why === "edits" || run.hold?.why === "plan"
        if (line.next && (!held || (!out && !isStopped(entries) && holdOf(run, entries, line.next)))) return "works"
        return "waits"
      }
      if (out || cut.length > 0) return "waits"
      return line.stuck ? "stuck" : "rests"
    })

    /** Records what became of a merge that a restart cut short. Only git knows. One that hadn't moved the main
     * branch yet does so now, unless that has changed since: the person asked for exactly this. */
    const settleMerge = Effect.fnUntraced(function* (id: string, run: Run) {
      const { entries } = yield* current(run)
      const { pending } = mergingOf(entries)
      const conversations = worktrees?.conversations
      if (pending?.state !== "started" || pending.commit === undefined || run.checking || conversations === undefined) return
      const { target, main, doubt } = yield* conversations.facts(id, conversationIn(entries)!, [], [])
      if (doubt !== undefined) return
      const there = yield* conversations.arrived(target, pending.commit)
      const now = there ? { ok: true } : main === pending.main ? yield* conversations.arrive(target, pending.commit) : { ok: false }
      yield* append(id, run, now.ok ? { ...pending, state: "done" }
        : { _tag: "merge", state: "refused", head: pending.head, main: pending.main, reason: ("reason" in now ? now.reason : undefined) ?? `The server restarted before it was merged, and ${target} has changed since.` })
      yield* changed
    }, Effect.uninterruptible)

    /** Checks the conversation that thread `id` leads, unless that was done for the same commits, and merges it
     * into the main branch if the person asked for that, after those that were asked for before it. */
    const carry = (id: string, run: Run, branch: string, merge: Pick<TurnEvent & { _tag: "merge" }, "head" | "main"> | undefined) => Effect.uninterruptibleMask((restore) => Effect.gen(function* () {
      if (merge && !mergingOf((yield* current(run)).entries).pending) {
        yield* append(id, run, { _tag: "merge", state: "asked", ...merge })
        yield* changed
      }
      if (merge) yield* Effect.acquireRelease(inLine(run, restore), () => Semaphore.release(arriving, 1))
      const conversations = worktrees!.conversations!
      const refuse = (reason: string, { head = "", main = "" }: Partial<Pick<Facts, "head" | "main">>) => append(id, run, { _tag: "merge", state: "refused", head, main, reason })
      for (let tries = 0; tries < 3; tries++) {
        let now: Facts | undefined
        for (let asked = 0; asked < 20 && now === undefined; asked++) {
          if (asked > 0) yield* restore(Effect.sleep("500 millis"))
          now = Option.getOrUndefined(yield* Effect.option(look(id, run)))
        }
        if (now === undefined) {
          if (merge) yield* refuse(noAnswer, merge)
          break
        }
        const { entries } = yield* current(run)
        let { checked } = mergingOf(entries)
        // Before main is brought in again, which would hide that.
        const there = merge && (yield* conversations.already(now.target, [merge.head, ...(now.head ? [now.head] : [])]))
        if (there) {
          const at = { head: now.head ?? "", main: now.main ?? "" }
          yield* there.ok ? append(id, run, { _tag: "merge", state: "done", ...at, ...there.made! }) : refuse(there.reason!, at)
          break
        }
        if (!checked?.ok || checked.head !== now.head || (yield* waitingFor(entries)).length > 0 || (merge && checked.main !== now.main)) {
          const reason = (yield* conversations.unready(id, branch)) ?? (yield* takeIn(entries, restore))
          const { ok, head, main, ...why } = reason === undefined ? yield* conversations.check(id, branch, restore) : { ok: false, head: now.head ?? "", main: now.main ?? "", reason }
          checked = { _tag: "checked", ok, head, main, ...why }
          yield* append(id, run, checked)
          if (!ok) break
        }
        if (!merge) break
        const { head, main } = checked
        const arrived = yield* conversations.deliver(now.target, givenOf(entries), checked, (made) => append(id, run, { _tag: "merge", state: "started", head, main, ...made }))
        if (arrived.ok) yield* append(id, run, { _tag: "merge", state: "done", head, main, ...arrived.made! })
        else if (!arrived.moved || tries === 2) yield* refuse(arrived.reason ?? `${now.target} kept changing while the checks ran. Try again.`, checked)
        if (arrived.ok || !arrived.moved) break
      }
      yield* Effect.ignore(look(id, run))
    }).pipe(Effect.scoped)).pipe(
      // After a restart, what the person asked for starts again.
      Effect.onInterrupt(() => retired || !merge ? Effect.void : Effect.flatMap(loaded(current(run)), ({ entries }) => {
        const { pending } = mergingOf(entries)
        return pending === undefined ? Effect.void : loaded(append(id, run, { _tag: "merge", state: "refused", head: pending.head, main: pending.main, reason: "The conversation went on before it was merged." }))
      })),
    )

    /** Waits until the merges that were asked for before are done. Its page says so meanwhile. */
    const inLine = Effect.fnUntraced(function* (run: Run, restore: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>) {
      const waited = arrives !== undefined
      yield* restore(Semaphore.take(arriving, 1))
      arrives = run.checking
      if (waited) yield* changed
    })

    /** The builders whose work waits for the commander's edits. */
    const waitingFor = (entries: ReadonlyArray<Entry>) => Effect.map(childrenOf(entries), (crew) =>
      crew.filter(({ log }) => landedOf(log.entries)?.reason?.startsWith(inTheWay)))

    /** Merges those builders' work. Answers why one still can't be. */
    const takeIn = Effect.fnUntraced(function* (entries: ReadonlyArray<Entry>, restore: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>) {
      for (const { id, run, log } of yield* waitingFor(entries)) {
        const landed = yield* worktrees!.land(id, restore, intoOf(log.entries))
        yield* append(id, run, { _tag: "landed", ...landed })
        if (!landed.ok) return `The work of "${nameOf(log.entries)}" (thread ${id}) isn't in this conversation yet. ${landed.reason ?? ""}`
      }
    })

    /** Starts that work for the claimed-by-nobody thread `id`, or answers none when something is in its way. */
    const work = Effect.fnUntraced(function* (id: string, run: Run, branch: string, merge?: Parameters<typeof carry>[3]) {
      if (retired || run.removed || run.claimed || run.halting || run.checking) return Option.none<Fiber.Fiber<void>>()
      const job: NonNullable<Run["checking"]> = run.checking = { merge: merge !== undefined }
      let decided = Effect.void
      if (merge) arrivals++
      job.fiber = yield* carry(id, run, branch, merge).pipe(
        loaded,
        Effect.ensuring(Effect.sync(() => {
          if (run.checking === job) run.checking = undefined
          // Its commander may be about to hear why they failed.
          decided = undecided(id)
          if (merge && --arrivals === 0) arrives = undefined
        })),
        Effect.andThen(changed),
        Effect.andThen(wake(id)),
        Effect.ensuring(Effect.suspend(() => decided)),
        Effect.forkIn(scope, { startImmediately: true }),
      )
      yield* changed
      return Option.some(job.fiber)
    }, Effect.uninterruptible)

    /** Sees whether the conversation that thread `id` leads is done, and if so, has it checked. `edited` is
     * whether only files or branches changed: what a person left uncommitted there is then none of its business.
     * `seen` is what git said just now of this one, and `survey` of all of them. */
    const consider = Effect.fnUntraced(function* (id: string, edited = false, seen?: Facts, survey?: Taken) {
      const run = runs.get(id)
      if (run === undefined || retired || run.checking || run.claimed || worktrees?.conversations === undefined) return
      const { entries } = yield* current(run)
      const branch = conversationIn(entries)
      if (branch === undefined || parentOf(entries) !== undefined) return
      // A merge that is settled now moves the branches after the survey.
      const fresh = mergingOf(entries).pending === undefined ? survey : undefined
      yield* settleMerge(id, run)
      const crew = yield* crewState(id, run)
      // Also when nothing follows from it, so that the page never keeps an old state.
      const now = run.stale && crew !== "works" ? yield* look(id, run, fresh) : seen
      if (crew !== "rests") return
      const { checked, told, tries, pending, away } = mergingOf(yield* Effect.map(current(run), ({ entries }) => entries))
      // The person can have asked for that after they stopped it.
      if (pending) return yield* Effect.asVoid(work(id, run, branch, pending))
      if (isStopped(entries) || stateOf(yield* current(run)) !== "done" || away || !told || tries >= maxTries) return
      const facts = now ?? (yield* look(id, run, fresh))
      const { builders, merge } = yield* gating(run, entries, facts)
      // The checks of the whole come once the builders' work has passed.
      if (unmetIn(builders)) return yield* wake(id)
      const settled = facts.ahead === 0 || (checked?.ok === true && checked.head === facts.head)
      if (facts.clean ? settled && (yield* waitingFor(entries)).length === 0 : edited) return unmetIn(merge) ? yield* wake(id) : undefined
      yield* worktrees.conversations.reopen(id, branch, false)
      yield* work(id, run, branch)
    }, (work): Effect.Effect<void> => Effect.ignore(Effect.uninterruptible(work)))
    const considerSoon = (entries: ReadonlyArray<Entry>, id: string): Effect.Effect<void> => {
      const lead = leadOf(entries, id)
      return lead === undefined ? Effect.void : Effect.suspend(() => {
        const decided = undecided(lead)
        return Effect.asVoid(Effect.forkIn(Effect.ensuring(consider(lead), decided), scope, { startImmediately: true }))
      })
    }

    /** Every conversation with a branch of its own. */
    const conversing = Effect.map(Effect.suspend(() => Effect.forEach([...runs], ([id, run]) => readable(Effect.map(current(run), ({ entries }) =>
      leadOf(entries, id) === id ? [{ id, run, entries, branch: conversationIn(entries)! }] : [])))), (read) => read.flat(2))

    /** What git says of all conversations at once, and how far each was known just before. */
    const surveyOf = Effect.fnUntraced(function* (all: Effect.Success<typeof conversing>) {
      const of = new Map(all.map(({ id, run: { stale, looks }, entries }) => [id, { stale, looks, merges: mergingOf(entries).merges.length }]))
      return { of, git: yield* worktrees!.conversations!.survey(all, all.flatMap(({ entries }) => mergingOf(entries).merges.map(({ commit }) => commit))) }
    })
    /** Asks git again about each conversation whose commits or files changed, as `edited` counts them. */
    const refresh: (edited: (id: string) => number) => Effect.Effect<void, string> = Effect.fnUntraced(function* (edited: (id: string) => number) {
      editedOf = edited
      const all = yield* conversing
      if (all.length === 0 || worktrees?.conversations === undefined) return
      const survey = yield* surveyOf(all)
      const { heads, doubt } = survey.git
      silent = doubt !== undefined
      if (doubt !== undefined) {
        for (const { run } of all) if (run.stale || !run.facts) yield* doubted(run, doubt)
        return yield* askAgain
      }
      // Git is only asked here, so several at once, or forty conversations would take a minute after a start.
      const seen = yield* Effect.forEach(all, ({ id, run, entries, branch }) => Effect.gen(function* () {
        // Also of deleted helpers, whose branches can still have work.
        const theirs = entries.flatMap(({ event }) => event._tag === "child" ? [branchOf(event.thread)] : [])
        const crew = theirs.length === 0 ? [] : [...heads].flatMap(([name, commit]) => theirs.some((own) => name === own || name.startsWith(own + "-")) ? [name, commit] : [])
        const now = () => [heads.get(branch), run.facts && heads.get(run.facts.target), edited(id), mergingOf(entries).merges.length, ...crew].join(" ")
        if (run.facts && !run.stale && run.read === now()) return []
        const decided = undecided(id, run.facts ? "glancing" : "deciding")
        // Its turn ended while git didn't answer, so its commander hasn't heard yet what is wrong with it.
        const ended = run.doubt !== undefined && run.stale !== undefined && run.stale !== blind
        const facts = yield* Effect.option(look(id, run, survey))
        if (Option.isNone(facts)) return yield* Effect.as(decided, [])
        run.read = now()
        return [{ id, decided, ended, facts: facts.value }]
      }), { concurrency: 8 })
      // What follows from it can start checks and move the main branch, so one after the other.
      for (const { id, decided, ended, facts } of seen.flat()) yield* Effect.ensuring(consider(id, !ended, facts), decided)
    })

    /** Why a conversation with nothing of its own to merge isn't over: its helpers have work that it doesn't have. */
    const leftOut = Effect.fnUntraced(function* (entries: ReadonlyArray<Entry>, { left, leftOn = [] }: Facts) {
      const crew = yield* childrenOf(entries)
      const names = [...new Set(left.map((id) => {
        const helper = crew.find((child) => child.id === id)
        return helper ? `"${nameOf(helper.log.entries)}"` : "a deleted helper"
      }))]
      return `The work of ${names.join(" and ")} isn't in this conversation. It is on ${leftOn.join(" and ")}. Ask for it here, or put this conversation away.`
    })

    /** Merges the conversation that thread `id` leads into the main branch, as one commit, if its branch is still
     * at `head`, as the person was shown. Answers with that commit, or "" while others are merged before it, or the
     * checks run again first, because the main branch has moved, or because they failed before and the person may have
     * fixed that by hand. */
    const merge = Effect.fn("Turns.merge")(function* (id: string, head: string) {
      const run = runs.get(id)
      if (run === undefined) return yield* Effect.fail("This thread is not on the server any more.")
      const { entries } = yield* current(run)
      const branch = conversationIn(entries)
      if (branch === undefined || parentOf(entries) !== undefined || worktrees?.conversations === undefined) return yield* Effect.fail("This thread has no branch of its own to merge.")
      const { conversations } = worktrees
      const before = mergingOf(entries)
      if (before.pending || run.pressed) return yield* Effect.fail("This conversation is already being merged.")
      if (run.checking) return yield* Effect.fail("This conversation is being checked. Wait for that.")
      const crew = yield* crewState(id, run)
      if (crew !== "rests") return yield* Effect.fail(crew === "works" ? "Somebody works on this conversation again. Wait until that is done." : crew === "waits" || crew === "stuck" ? "Not all of the work in this conversation is finished. Ask for that first." : "This conversation asks you something first.")
      run.pressed = true
      const { behind, facts, job } = yield* Effect.gen(function* () {
        const facts = yield* look(id, run)
        if (facts.head !== head) return yield* Effect.fail("This conversation has changed since. Look at it again before you merge it.")
        if (facts.main === undefined) return yield* Effect.fail(noTarget(facts.target))
        if (!facts.clean) return yield* Effect.fail("This conversation isn't ready to be merged: its worktree has changes that aren't committed. Commit them, or undo them.")
        if (facts.ahead === 0) return yield* Effect.fail(facts.left.length > 0 ? yield* leftOut(entries, facts) : `All of this conversation is already on ${facts.target}.`)
        const { builders, merge } = yield* gating(run, entries, facts)
        const untested = unmetIn(builders)
        if (untested) return yield* Effect.fail(gateWords(untested))
        const unmet = unmetIn(merge)
        if (unmet && before.checked?.ok && before.checked.head === facts.head) return yield* Effect.fail(gateWords(unmet))
        const reason = yield* conversations.away(facts.target)
        if (reason !== undefined) return yield* Effect.fail(reason)
        // The checks merge the main branch in its worktree.
        yield* conversations.reopen(id, branch, false)
        const behind = arrivals > 0
        // Before a job that has still to pass, the checks only run again.
        const job = yield* work(id, run, branch, unmet ? undefined : { head, main: facts.main ?? "" })
        if (Option.isNone(job)) return yield* Effect.fail("This conversation went on meanwhile. Look at it again.")
        return { behind, facts, job: job.value }
      }).pipe(
        Effect.ensuring(Effect.sync(() => { run.pressed = false })),
        // A page can have been drawn meanwhile.
        Effect.tapError(() => changed),
      )
      // Without new checks it takes a moment. With them, or after others, the page follows it by itself.
      if (behind || !before.checked?.ok || before.checked.head !== head || before.checked.main !== facts.main) return ""
      yield* Effect.timeoutOption(Fiber.await(job), "20 seconds")
      const after = mergingOf((yield* current(run)).entries)
      if (after.refused !== undefined) return yield* Effect.fail(after.refused)
      return after.merges.length > before.merges.length ? after.merges.at(-1)!.commit : ""
    }, Effect.uninterruptible)

    /** Puts the conversation that thread `id` leads away, which the person doesn't want for now, or takes it back.
     * Its branch and its worktree stay. */
    const putAway = Effect.fn("Turns.putAway")(function* (id: string, away: boolean) {
      const run = runs.get(id)
      if (run === undefined) return yield* Effect.fail("This thread is not on the server any more.")
      const { entries } = yield* current(run)
      if (leadOf(entries, id) !== id) return yield* Effect.fail("Only a conversation with a branch of its own can be put away.")
      if (mergingOf(entries).away === away) return
      if (away && (yield* crewState(id, run)) === "works") return yield* Effect.fail("Somebody works on this conversation. Stop that first.")
      if (away) yield* calm(id)
      yield* quietly(id, run, { at: 0, event: { _tag: "away", away } })
      if (!away) yield* considerSoon(entries, id)
    })

    /** Closes the tabs of threads, or brings them back. It stops and deletes nothing. `over` leaves those that still
     * have something to merge, whatever the page that asked for it knew. */
    const closeTabs = Effect.fn("Turns.closeTabs")(function* (ids: ReadonlyArray<string>, to: "closed" | "over" | "back") {
      const closed = to !== "back"
      // A page can be behind, and so can what git last said here.
      const asked = to === "over" && worktrees?.conversations ? (yield* conversing).filter(({ id }) => ids.includes(id)) : []
      if (asked.length > 0) {
        const survey = yield* surveyOf(asked)
        yield* Effect.forEach(asked, ({ id, run }) => Effect.ignore(look(id, run, survey)), { concurrency: 8, discard: true })
      }
      for (const id of ids) {
        const run = runs.get(id)
        if (run === undefined || (yield* helps(id))) continue
        const { entries } = yield* current(run)
        if (closedOf(entries, (yield* childrenOf(entries)).map(({ log }) => log)) === closed) continue
        const state = to === "over" ? (yield* standing(id, run))?.state : "merged"
        if (state !== "merged" && state !== "unchanged") continue
        // What a helper hasn't committed is on no branch, so what git said of those doesn't tell.
        const helpers = entries.flatMap(({ event }) => event._tag === "child" ? [event.thread] : [])
        if (to === "over" && worktrees?.conversations && (yield* worktrees.conversations.unsaved(helpers))) continue
        yield* quietly(id, run, { at: 0, event: { _tag: "closed", closed, at: yield* Clock.currentTimeMillis } })
      }
    })

    /** Removes the folders of conversations that were merged long ago. */
    const tidy = Effect.gen(function* () {
      const conversations = worktrees?.conversations
      if (conversations === undefined) return
      for (const { id, run, entries, branch } of yield* conversing) {
        const { merges } = mergingOf(entries)
        const last = merges.at(-1)
        const quiet = last === undefined ? 0 : (yield* Clock.currentTimeMillis) - Math.max(last.at, timesIn({ entries, over: true }, undefined).updated ?? 0)
        if (last === undefined || quiet < Duration.toMillis(keepFor) || run.checking || (yield* crewState(id, run)) !== "rests") continue
        const { target } = yield* look(id, run)
        for (const { id: helper, log } of yield* childrenOf(entries)) if (promptsOf(log.entries)[0]?.worktree) yield* conversations.retire(helper, branchOf(helper), target)
        yield* conversations.retire(id, branch, target)
      }
    }).pipe(Effect.ignore)

    /** Where the conversation that thread `id` leads stands. The log says it, and what git last said. */
    const standing = Effect.fnUntraced(function* (id: string, run: Run) {
      const log = yield* current(run)
      const { entries } = log
      const branch = conversationIn(entries)
      if (leadOf(entries, id) !== id || branch === undefined) return undefined
      const { checked, checkedAt, tries, pending, refused, away, over, merges } = mergingOf(entries)
      const { facts } = run
      const crew = yield* crewState(id, run)
      const { stuck, waiting } = yield* lineOf(entries)
      const blocked = stuck ? `The work of "${nameOf(stuck.log.entries)}" isn't finished.` + (waiting.length > 0 ? ` ${waiting.length === 1 ? "Another helper waits" : `${waiting.length} other helpers wait`} for it.` : "")
        : crew === "waits" ? `Its helpers can't start: ${run.hold?.reason ?? "its worktree isn't ready"}.` : undefined
      // Its own plan, or that of a helper which waits for it.
      const cut = cutOf(entries) ? log : crew === "waits" ? (yield* childrenOf(entries)).find(({ log }) => isParked(log.entries))?.log : undefined
      const limit = cut ? yield* limitOf(cut.entries) : crew === "waits" ? run.hold?.limit : undefined
      // In doubt it isn't over: the person closes what is.
      const gone = facts?.main === undefined ? facts && noTarget(facts.target)
        // Long after its merge, the person can have deleted its branch.
        : facts.head === undefined && !(over && facts.clean && merges.length > 0 && facts.landed.includes(merges.at(-1)!.commit)) ? `Its branch, ${branch}, isn't there any more. Was it renamed?` : undefined
      const nothing = facts?.ahead === 0 && facts.clean
      const left = facts?.left ?? []
      const waits = nothing && left.length > 0 ? yield* leftOut(entries, facts) : undefined
      const ready = checked?.ok === true && checked.head === facts?.head && facts?.clean === true
      const { builders, merge } = yield* gating(run, entries)
      const [untested, unmet] = [unmetIn(builders), unmetIn(merge)]
      const needs = Option.getOrUndefined(Option.map(Option.fromUndefinedOr(untested ?? unmet), gateWords))
      const state = stateOf(log)
      const [now, why] = Match.value({ crew, state }).pipe(
        Match.withReturnType<readonly [Conversation["state"], string?]>(),
        // From the press until git has been read after it, so that nothing else shows in between.
        Match.when(() => pending !== undefined || run.pressed === true || run.checking?.merge === true, () => ["merging", waitsForTurn(run) ? inTurn : undefined]),
        Match.when(() => run.checking !== undefined, () => ["checking"]),
        Match.when({ crew: "works" }, () => ["working"]),
        Match.when(() => run.doubt?.told === true, () => ["held", `Git gives no answer. The server asks it again by itself. It said: ${run.doubt?.said}`]),
        // Only git knows what it changed.
        Match.when(() => facts === undefined || run.stale !== undefined, () => ["working"]),
        Match.when(() => gone !== undefined, () => ["held", gone]),
        Match.when(() => nothing && left.length === 0 && crew !== "waits", () => [merges.length > 0 ? "merged" : "unchanged"]),
        Match.when({ crew: Match.is("asks", "helper asks") }, ({ crew }) => ["held", crew === "asks" ? "It asks you something." : "One of its helpers asks you something."]),
        // Before what was checked: that passed, and is on the main branch since.
        Match.when(() => waits !== undefined, () => ["held", waits]),
        Match.when(() => ready && crew === "rests" && needs === undefined, () => ["ready"]),
        Match.when(({ state }) => limit !== undefined || state === "stopped" || state === "failed", ({ state }) => ["held", limit ? `The ${planOut(limit)}.` : state === "stopped" ? "It was stopped." : "Its last turn failed."]),
        Match.when(() => blocked !== undefined, () => ["held", blocked]),
        // Its checks, or the turn that hears why they failed, can be about to start.
        Match.when(() => (run.deciding ?? 0) > 0 && tries < maxTries, () => ["working"]),
        Match.when(() => untested !== undefined, () => ["held", needs]),
        Match.when(() => checked?.ok === false, () => ["held", checked?.reason]),
        Match.when(() => facts?.clean === false, () => ["held", "It has changes that aren't committed."]),
        // What a person commits there by hand is checked at once too.
        Match.when(() => (run.glancing ?? 0) > 0, () => ["working"]),
        Match.when(() => ready && unmet !== undefined, () => ["held", needs]),
        Match.orElse(() => ["held", unchecked]),
      )
      return {
        branch, target: facts?.target, state: now, why, refused, head: facts?.head, clean: facts?.clean, ahead: facts?.ahead, behind: facts?.behind, added: facts?.added, removed: facts?.removed,
        limit: limit !== undefined && why === `The ${planOut(limit)}.` ? limit : undefined,
        tries, checkedAt, needs: now === "held" ? needs : undefined, checks: now === "held" && checked?.ok === false && untested === undefined ? checked.checks : undefined,
        merges: merges.map((merge) => ({ ...merge, on: run.asked?.includes(merge.commit) ? facts?.landed.includes(merge.commit) : undefined })), left, away: away || undefined,
      } satisfies Conversation
    })

    /** Gives thread `id` what the person wrote meanwhile, or else the results waiting for it. A busy
     * thread takes them itself as its turn ends. After a person stopped it, results wait until its
     * next turn. */
    const wake = (id: string): Effect.Effect<void> =>
      Effect.suspend(() => {
        const run = runs.get(id)
        if (run === undefined) return Effect.void
        const waiting = Effect.gen(function* () {
          // Whoever stops it wakes it after that.
          if (run.halting) return Option.none<Request>()
          const written = yield* nextQueued(run)
          if (Option.isSome(written)) return written
          return isStopped((yield* current(run)).entries) ? Option.none<Request>() : yield* news(id, run)
        })
        // Look before claiming, so a thread with nothing waiting never refuses a person's message.
        return Effect.flatMap(waiting, Option.match({
          onNone: () => Effect.void,
          onSome: () => claim(run).pipe(
            Effect.andThen(waiting),
            Effect.flatMap(Option.match({ onNone: () => unclaim(run), onSome: (request) => launch(id, run, request) })),
          ),
        }))
      }).pipe(Effect.ignore, Semaphore.withPermit(waking))

    /** Once claimed, a thread always gets its turn, also when the person leaves the page. */
    const begin = Effect.fn("Turns.begin")((id: string, run: Run, request: Request) =>
      Effect.uninterruptible(Effect.andThen(claim(run), launch(id, run, request))))

    const fresh = Effect.fnUntraced(function* (entries: ReadonlyArray<Entry>) {
      return {
        log: Effect.succeed(yield* SubscriptionRef.make<Log>({ entries, over: true })),
        readers: yield* SubscriptionRef.make(0),
      } satisfies Run as Run
    })

    /** Starts a thread with its first turn, and answers with its ID. `jobs` is its crew, if that isn't the usual one. */
    const start = Effect.fn("Turns.start")(function* (prompt: string, choice: Choice, jobs?: Jobs) {
      const id = crypto.randomUUID()
      const run = yield* fresh([])
      if (retired) return yield* Effect.fail("The server restarted. Reload the page and try again.")
      // Before its first turn, since it can't move later: Claude Code finds a session only from the folder it
      // began in. A restart between the two leaves a folder without work in it.
      const conversation = branches && worktrees?.conversations ? yield* worktrees.conversations.begin(id, prompt) : undefined
      // Its own from here on, whatever becomes of the usual one.
      if (messages) yield* append(id, run, { _tag: "crew", jobs: jobs === undefined ? yield* usualJobs : completeJobs(jobs) })
      yield* begin(id, run, { prompt, choice, hops: 0, conversation, gated: conversation === undefined ? undefined : true })
      return id
    }, Effect.uninterruptible)

    /** Whether thread `id` works for another one that is still here. Only that one gives it
     * instructions: a person who wants to step in writes to the commander. */
    const helps = Effect.fnUntraced(function* (id: string) {
      const run = runs.get(id)
      const lead = run && parentOf((yield* current(run)).entries)
      return lead !== undefined && runs.has(lead)
    })
    const refuseHelper = (id: string) => Effect.flatMap(helps(id), (helper) =>
      helper ? Effect.fail("Only its commander gives this thread instructions. Write to the commander instead.") : Effect.void)

    /** A person's follow-up, which may be `about` one of the thread's helpers. While the thread is
     * busy it waits in the log, so a restart keeps it. */
    const reply = Effect.fn("Turns.reply")(function* (id: string, prompt: string, choice: Choice, about?: string) {
      yield* refuseHelper(id)
      const run = runs.get(id)
      if (run === undefined || run.removed || retired) return yield* follow(id, prompt, choice)
      const log = yield* current(run)
      if (about !== undefined && !(runs.has(about) && log.entries.some(({ event }) => event._tag === "child" && event.thread === about)))
        return yield* Effect.fail("That helper was deleted. Remove its name to send this to the commander alone.")
      const queue = Effect.gen(function* () {
        yield* append(id, run, { _tag: "queued", id: crypto.randomUUID(), text: prompt, about, ...choice })
        yield* changed
        // The turn may have ended just before this was written.
        yield* wake(id)
        return id
      })
      if (run.claimed || run.halting || stateOf(log) === "running" || queuedOf(log.entries).length > 0) return yield* queue
      // Another message can take the thread between that look and this one's turn.
      return yield* Effect.catch(follow(id, prompt, choice, { hops: 0, about }), (reason) => run.claimed || run.halting ? queue : Effect.fail(reason))
    })

    /** A follow-up can recover even when the first CLI never established a session. */
    const follow = Effect.fn("Turns.follow")(function* (id: string, prompt: string, choice: Choice, from?: Omit<Request, "prompt" | "choice">) {
      const run = runs.get(id)
      if (run === undefined) return yield* Effect.fail("This thread is not on the server any more.")
      const log = yield* current(run)
      if (unlanded(log.entries)) return yield* Effect.fail("This thread is already running the checks on its work. Wait for them, or stop them.")
      if (stateOf(log) === "running") return yield* Effect.fail("This thread is already running a turn. Wait for it, or stop it.")
      yield* begin(id, run, { hops: 0, ...from, prompt, choice })
      return id
    })

    const find = (id: string) => Option.fromUndefinedOr(runs.get(id))

    /** What thread `id`'s log comes to so far, as `read` would have sent it by now. */
    const soFar = (id: string) =>
      Option.map(find(id), (run) => Effect.map(Effect.orDie(current(run)), (log) =>
        // Its last result waits until the thread is free, as in `read`.
        log.entries.slice(0, log.over || stateOf(log) === "running" ? undefined : Math.max(0, log.entries.findLastIndex(terminal))).reduce(readOn, unread(id))))

    /** Turn `id`'s log after the first `after` entries, numbered from 1, ending with its last entry. */
    const read = (id: string, after: number) =>
      Option.map(find(id), ({ log, readers }) => {
        let sent = after
        const counted = Effect.acquireRelease(SubscriptionRef.update(readers, (n) => n + 1), () =>
          SubscriptionRef.update(readers, (n) => n - 1),
        )
        const entries = Stream.unwrap(Effect.map(log, SubscriptionRef.changes)).pipe(
          Stream.takeUntil((state) => state.over),
          // The CLI can still be flushing its session after reporting a result. Publish
          // that result once the thread is free or the next queued prompt is recorded.
          Stream.filter(state => state.over || stateOf(state) === "running"),
          Stream.flatMap((state) => {
            const fresh = state.entries.slice(sent).map((entry, i) => ({ id: String(sent + i + 1), entry }))
            sent = Math.max(sent, state.entries.length)
            return Stream.fromIterable(fresh)
          }),
        )
        // Counts as a reader while the connection is open, so a watched turn is never idle.
        return Stream.orDie(Stream.unwrap(Effect.as(counted, entries)))
      })

    /** Ends what thread `id` does or is about to do, and records who stopped it. The record comes first, so
     * that it holds over a restart in the middle of this. */
    const halt = (id: string, run: Run, by: StoppedBy) => Effect.gen(function* () {
      run.halting = by
      // What it hasn't read goes with its turn, and those who asked it still have to hear that.
      const unread = run.inbox
      if (run.checking) yield* calm(id)
      const record = Effect.flatMap(current(run), ({ entries }) =>
        entries.length === 0 || haltOf(entries) !== undefined ? Effect.void : append(id, run, { _tag: "halted", by }))
      yield* record
      // A turn can be claimed and not have begun yet. A merge that is nearly in finishes first.
      while (run.claimed) {
        if (run.fiber) yield* Fiber.interrupt(run.fiber)
        if (run.claimed) yield* Effect.sleep("10 millis")
      }
      // After a restart, a merge that hasn't started again has no fiber to end.
      yield* cutShort(id, run)
      // A turn that began just before this has a prompt after the first record.
      yield* record
      return askersOf((yield* current(run)).entries, unread)
    }).pipe(
      Effect.ensuring(Effect.sync(() => { run.halting = undefined })),
      Effect.flatMap((askers) => Effect.forEach(askers, wake, { discard: true })),
    )

    /** Stops thread `id`, and the helpers of a commander with it. */
    const stop = Effect.fn("Turns.stop")(function* (id: string) {
      const run = runs.get(id)
      if (run === undefined) return yield* Effect.fail("This turn is not on the server any more.")
      const { entries } = yield* current(run)
      // At work, or at rest until an answer comes that would start it again.
      const active = (run: Run, log: Log) => run.claimed === true || run.checking !== undefined || turnState(log) === "running" || isParked(log.entries) || isBack(log.entries) ||
        (!isStopped(log.entries) && (waitsOf(log.entries).length > 0 || (parentOf(log.entries) !== undefined && askOf(log.entries) !== undefined)))
      const busy = Effect.map(childrenOf(entries), (crew) => crew.filter(({ run, log }) => active(run, log)))
      // A page can be behind, and what has ended needs no stop. A result on its way does.
      if (!active(run, yield* current(run)) && (yield* busy).length === 0 && (yield* owed(id, entries)).length === 0) return
      const helper = yield* helps(id)
      // The thread itself first, so it can't answer its helpers' ends with more work.
      yield* halt(id, run, "person")
      const crew = (yield* childrenOf((yield* current(run)).entries)).filter(({ run, log }) => active(run, log))
      // All at once, or the end of one would start another that waits for it.
      for (const { run } of crew) run.halting = "crew"
      yield* Effect.forEach(crew, ({ id, run }) => halt(id, run, "crew"), { concurrency: "unbounded", discard: true })
      yield* changed
      // A commander hears that its helper was stopped, and what the person wrote meanwhile goes on.
      const lead = helper ? parentOf(entries) : undefined
      if (lead !== undefined) yield* wake(lead)
      yield* wake(id)
    })

    /** Adds an entry that isn't activity: the file keeps its time, so the thread keeps its place after a
     * restart. */
    const quietly = Effect.fnUntraced(function* (id: string, run: Run, entry: Entry) {
      yield* record(yield* run.log, () => entry, () => disk("change thread " + id, (dir) => Effect.gen(function* () {
        const file = join(dir, id + ".jsonl")
        const { atime, mtime } = yield* timesOf(file)
        yield* files.writeFileString(file, encodeEntry(entry) + "\n", { flag: "a" })
        yield* files.utimes(file, atime, mtime)
      }))).pipe(Effect.uninterruptible)
      yield* changed
    })

    /** Names thread `id`. The name is an entry of its log, so it survives a restart. */
    const rename = Effect.fn("Turns.rename")(function* (id: string, title: string) {
      const run = runs.get(id)
      if (run === undefined) return yield* Effect.fail("This thread is not on the server any more.")
      yield* quietly(id, run, { at: 0, event: { _tag: "title", text: title } })
      return title
    })

    /** Deletes thread `id` and its file, stopping its turn first if one is running. */
    const remove = Effect.fn("Turns.remove")(function* (id: string) {
      const run = runs.get(id)
      if (run === undefined) return
      run.removed = true
      // Finish any log repair and the turn's last write before removing its file.
      yield* run.log
      yield* Effect.ignore(stop(id))
      const before = (yield* current(run)).entries
      const first = promptsOf(before)[0]
      if (first?.worktree) yield* worktrees?.remove(id, intoOf(before)) ?? Effect.void
      else if (first?.conversation !== undefined && first.parent === undefined) yield* worktrees?.conversations?.discard(id, first.conversation) ?? Effect.void
      if (browsers !== undefined) yield* Effect.ignore(files.remove(join(browsers, id), { recursive: true, force: true }))
      const { entries } = yield* current(run)
      const askers = askersOf(entries)
      runs.delete(id)
      yield* forget(id)
      const lead = leadOf(entries, id)
      outdate(lead)
      if (lead !== undefined) yield* Effect.forkIn(consider(lead, true), scope)
      yield* changed
      yield* Effect.forEach(askers, wake, { discard: true })
    })

    const summary = (id: string, run: Run) =>
      Effect.gen(function* (): Effect.fn.Return<ThreadSummary, string> {
        const log = yield* current(run)
        const prompts = promptsOf(log.entries)
        const latest = prompts.at(-1)
        const index = log.entries.findLastIndex(({ event }) => event._tag === "prompt")
        const { began, updated } = timesIn(log, run.modified)
        const state = stateOf(log)
        const last = lastTurnEntry(log.entries)
        const effort = effortOf(log.entries)
        const now = yield* Clock.currentTimeMillis
        const reply = log.entries.slice(index + 1).map(({ event }) =>
          event._tag === "text" ? event.text : event._tag === "text-start" ? "\n" : "",
        ).join("")
        const work = workOf(log, state)
        const parent = prompts[0]?.parent
        const leads = leadOf(log.entries, id) === id
        const askedOf = state === "done" && !isStopped(log.entries) ? waitsOf(log.entries).flatMap(({ thread }) => runs.get(thread) ?? [])[0] : undefined
        const inLine = parent !== undefined && isWaiting(log.entries) ? yield* inLineOf(parent, id) : undefined
        const shared = isShared(log.entries)
        const stuck = state !== "running" && unfinishedSince(log.entries) !== undefined
        const aside = asideOf(log.entries)
        const leader = parent === undefined || state !== "done" || !shared || stuck || onlyReads(briefOf(log.entries)) ? undefined : runs.get(parent)
        const untested = leader !== undefined && (yield* gating(leader, (yield* current(leader)).entries)).untested.has(id) ? true : undefined
        const verdict = state === "done" ? verdictOf(log.entries, log.entries.slice(index))?.ok : undefined
        const waitsFor = askedOf && (yield* readable(current(askedOf))).map(({ entries }) => nameOf(entries))[0]
        const worktree: Worktree | undefined = work ? {
          branch: shared ? conversationIn(log.entries)! : branchOf(id),
          target: shared ? conversationIn(log.entries) : (yield* worktrees?.target(id) ?? Effect.succeed("")) || undefined,
          checks: work.state === "merging" ? worktrees?.checks.map((command) => ({ command })) : work.landed?.checks,
          state: work.state,
          detail: work.landed?.commit ?? work.landed?.reason,
          helps: conversationIn(log.entries) !== undefined || undefined,
          shared: shared || undefined,
        } : undefined
        const ask = askOf(log.entries)
        /** Only the person merges a conversation, so in one a helper whose work is in its branch is just finished. */
        const inOne = (pulse: ReturnType<typeof pulseOf>): typeof pulse => worktree?.helps && pulse.health.word === "Done" ? { ...pulse, health: { ...pulse.health, word: "Finished", reason: "" } } : pulse
        const stopped = state === "stopped" ? haltOf(log.entries) : undefined
        const waiting = last?.event._tag === "waiting"
        const failure = state === "failed" ? reasonOf(log.entries) ?? "The agent reported an error." : undefined
        // A commander's can also be one that nobody goes on with but the person.
        const limit = inLine?.limit ?? (inLine && latest ? yield* heldBy(latest) : state === "failed" ? yield* limitOf(log.entries) : undefined)
        const waitsForPlan = parent !== undefined && (inLine?.limit !== undefined || isParked(log.entries)) ? limit : undefined
        // Its first message is its job.
        const told = prompts.slice(1).flatMap((prompt) => prompt.from ?? []).findLast(({ thread }) => thread === parent)
        return {
          id,
          prompt: prompts[0]?.text ?? "",
          title: titleOf(log.entries),
          latest: latest?.text ?? "",
          preview: previewLine(reply),
          inactive: isInactive(state, updated, now),
          created: log.entries.find(({ event }) => event._tag === "prompt")?.began,
          began,
          updated,
          ...effort,
          turns: prompts.length,
          state,
          waiting,
          inLine,
          stuck: stuck || undefined,
          aside,
          stopped,
          failure,
          limit,
          parent,
          pulse: parent === undefined ? undefined : {
            ...inOne(pulseOf({ state, waiting, failure, worktree, ask, waitsFor, stopped, behind: isWaiting(log.entries) ? inLine?.name ?? "" : undefined, aside, untested, verdict, limit: waitsForPlan }, log.entries, now, limits, told && { text: told.text.slice(0, 400), at: told.at })),
            tokens: effort.tokens, cached: effort.cached,
          },
          goals: goalsOf(log.entries),
          job: parent === undefined ? undefined : { id: jobOf(briefOf(log.entries)).id, name: jobOf(briefOf(log.entries)).name },
          step: briefOf(log.entries)?.step,
          helpers: (yield* working(id, log.entries)).length,
          ask,
          askedAt: ask && askedAtOf(log.entries),
          worktree,
          conversation: yield* standing(id, run),
          closed: closedOf(log.entries, (yield* childrenOf(log.entries)).map(({ log }) => log)) || undefined,
          apart: prompts[0]?.worktree || leads || undefined,
          shares: leads || prompts[0]?.worktree ? undefined : leadOf(log.entries, id),
          mode: latest?.mode ?? "plan",
          model: latest?.model ?? "default",
          effort: latest?.effort,
        }
      })

    /** The threads that aren't recent and need the person, newest first, each helper after its commander.
     * The first listing of a server reads their files, once; after that this looks at logs in memory. */
    const needy = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      const found = yield* Effect.forEach([...runs].slice(0, -recent), ([id, run]) => readable(Effect.map(current(run), (log) => {
        const { parent, ...need } = needIn(log)
        const lead = parent !== undefined && runs.has(parent) ? parent : undefined
        const trouble = troubleOf({ ...need, inactive: isInactive(need.state, timesIn(log, run.modified).updated, now) })
        // A helper's failure or held work is its commander's to see to.
        if (trouble === undefined || (lead !== undefined && need.ask === undefined)) return []
        return lead === undefined ? [id] : [lead, id]
      })))
      return found.reverse().flat(2)
    })

    /** The recent threads, newest first, and older ones that need the person, then any that created or were
     * created by one of them. */
    const list = Effect.gen(function* () {
      // Looked for first, so that what the newest logs say of a model's limit is learned last.
      const older = yield* needy
      const ids = new Set([...[...runs.keys()].slice(-recent).reverse(), ...older])
      for (const id of [...ids]) {
        const run = runs.get(id)
        if (run === undefined) continue
        for (const { entries } of yield* readable(current(run))) {
          const parent = parentOf(entries)
          if (parent) ids.add(parent)
          for (const child of yield* childrenOf(entries)) ids.add(child.id)
        }
      }
      return (yield* Effect.forEach([...ids].flatMap((id) => Option.toArray(get(id))), readable)).flat()
    })
    /** Every thread that isn't in `listed`, what `list` gave, with only what a tab needs. So a thread is always
     * in one of the two. The first listing has read their files, so this looks at logs in memory. */
    const older = (listed: ReadonlyArray<ThreadSummary>) => Effect.suspend(() => {
      const known = new Set(listed.map(({ id }) => id))
      return Effect.map(Effect.forEach([...runs].filter(([id]) => !known.has(id)), ([id, run]) => readable(summary(id, run))), (read) =>
        read.flat().map((thread): ThreadSummary => ({ ...thread, title: thread.title.split("\n")[0]!, prompt: "", latest: "", pulse: undefined, goals: undefined, step: undefined })))
    })
    const get = (id: string) => Option.map(find(id), (run) => summary(id, run))

    /** What each helper has merged, oldest first, and into which branch. */
    const merges = Effect.map(Effect.suspend(() => Effect.forEach([...runs], ([thread, run]) => readable(Effect.gen(function* () {
      let since: number | undefined
      const { entries } = yield* current(run)
      // What it commits is on the conversation's branch at once.
      if (isShared(entries)) {
        const made = rangesOf(entries).map(({ from, to, at }): Made => ({ commit: to.slice(0, 7), base: from, at }))
        return made.length === 0 ? [] : [{ thread, target: conversationIn(entries)!, made }]
      }
      const made = entries.flatMap(({ at, began, event }): Array<Made> => {
        since = began ?? since
        return event._tag === "landed" && event.ok && event.commit !== undefined ? [{ commit: event.commit, base: event.base, ...(since !== undefined && { at: since + at * 1000 }) }] : []
      })
      return made.length === 0 ? [] : [{ thread, target: yield* worktrees?.target(thread) ?? Effect.succeed(""), made }]
    })))), (read) => read.flat(2))

    /** The pulses of the helpers that work or wait for an answer, every two seconds. What an agent does
     * doesn't change the thread list, so the feed that reads that again doesn't tell. */
    const pulses = Stream.fromEffectSchedule(Effect.gen(function* () {
      const read = yield* Effect.forEach([...runs], ([id, run]) => readable(Effect.gen(function* () {
        const { entries } = yield* current(run)
        return parentOf(entries) !== undefined && (run.claimed || askOf(entries)) ? [yield* summary(id, run)] : []
      })))
      return Object.fromEntries(read.flat(2).flatMap(({ id, pulse }) => (pulse ? [[id, pulse] as const] : []))) as Pulses
    }), Schedule.spaced("2 seconds")).pipe(Stream.filter((read) => Object.keys(read).length > 0))

    /** What the newest actions of thread `id` were. */
    const acts = (id: string) => Effect.gen(function* () {
      const run = Option.getOrUndefined(find(id))
      const entries = run === undefined ? [] : yield* Effect.map(readable(current(run)), (logs) => logs.flatMap(({ entries }) => entries))
      return { now: yield* Clock.currentTimeMillis, acts: actsOf(entries) }
    })

    /** Thread `id` for its own page. */
    const open = (id: string) => Option.map(find(id), (run) => Effect.gen(function* (): Effect.fn.Return<Omit<OpenThread, "place">, string> {
      const { entries } = yield* current(run)
      const prompts = promptsOf(entries)
      const named = new Set([...prompts.flatMap((prompt) => namedIn(readPrompt(prompt))), ...(prompts[0]?.parent ? [prompts[0].parent] : [])])
      const children = yield* childrenOf(entries)
      const helpers = yield* Effect.forEach(children.filter(({ log }) => askOf(log.entries)), ({ id, run }) => readable(summary(id, run)))
      const crewed = children.map(({ id: helper, log }): HelperName => ({ id: helper, title: titleOf(log.entries), model: promptsOf(log.entries).at(-1)?.model ?? "default", state: stateOf(log), waiting: isWaiting(log.entries) || undefined, parent: id }))
      const passed = entries.flatMap(({ event }): ReadonlyArray<Passed> => {
        const helper = children.find((child) => event._tag === "passed" && child.id === event.thread)
        if (event._tag !== "passed" || helper === undefined) return []
        const { thread, turn, at, text } = event
        const same = (message: Message) => message.thread === id && message.at === at && message.text === text
        const reading = turnsOf(helper.log.entries).find((turn) => promptsOf(turn)[0]?.from?.some(same))
        const state = reading && stateOf({ entries: reading, over: false, brief: briefOf(helper.log.entries) })
        return [{ thread, turn, at, text, state: reading === undefined || state === undefined ? (helper.run.inbox?.some(({ message }) => same(message)) ? "waiting" : "lost")
          : state !== "running" ? (state === "done" && landedOf(reading)?.ok === false ? "held" : state)
          : reading.some(({ event }) => event._tag === "start") ? "working" : "waiting" }]
      })
      const others = yield* Effect.forEach([...named].flatMap((other) => Option.toArray(get(other))), readable)
      const asked = new Map([[id, prompts]])
      const leader = (yield* helps(id)) ? runs.get(parentOf(entries)!) : run
      const led = leader === undefined || leader === run ? entries : (yield* current(leader)).entries
      const jobs = yield* jobsOf(led)
      const waiting = (yield* Effect.forEach((leader === run ? children : yield* childrenOf(led)).filter(({ log }) => isWaiting(log.entries)), ({ id, run }) => readable(summary(id, run)))).flat()
      const first = waiting.find(({ inLine }) => inLine?.place === 1)
      const line = first === undefined ? [] : [first, ...(yield* Effect.forEach(Option.toArray(get(first.inLine!.thread)), readable)).flat()]
      for (const { id: other } of others.flat()) for (const { entries } of yield* readable(current(runs.get(other)!))) asked.set(other, promptsOf(entries))
      return {
        ...(yield* summary(id, run)), asked: readPrompt(prompts.at(-1) ?? { text: "" }), others: others.flat(),
        exchanges: exchangesOf(id, (thread) => asked.get(thread) ?? [], entries.flatMap(({ event }) => event._tag === "asked" ? [event] : [])),
        asking: requestsOf(helpers.flat()),
        jobs: { list: jobs, usual: sameJobs(jobs, yield* usualJobs) },
        crewed, line, passed, queued: queuedOf(entries).map(({ id, text, about }) => ({ id, text, about })),
      }
    }))

    /** The crew that thread `id` is in: the threads it started, or its commander's. */
    const crew = Effect.fn("Turns.crew")(function* (id: string) {
      const logOf = (thread: string) => {
        const run = runs.get(thread)
        return run === undefined ? Effect.succeedNone : Effect.option(Effect.map(current(run), ({ entries }) => ({ run, entries })))
      }
      const own = yield* logOf(id)
      const leadId = Option.getOrUndefined(own) && (parentOf(Option.getOrThrow(own).entries) ?? id)
      const lead = leadId === undefined ? Option.none() : yield* logOf(leadId)
      if (leadId === undefined || Option.isNone(lead)) return Option.none<CrewView>()
      const children = (yield* childrenOf(lead.value.entries)).map(({ id, run, log: { entries } }) => ({ id, run, entries }))
      if (children.length === 0) return Option.none<CrewView>()
      const members = [{ id: leadId, ...lead.value }, ...children]
      const doing = members.flatMap(({ id, entries }) => {
        const event = lastTurnEntry(entries)?.event
        return event?._tag === "tool" ? [[id, doingNow(event)] as const] : []
      })
      return yield* Effect.option(Effect.gen(function* (): Effect.fn.Return<CrewView, string> {
        const commander = yield* summary(leadId, lead.value.run)
        const helpers = (yield* Effect.forEach(children, ({ id, run }) => readable(summary(id, run)))).flat().sort((a, b) => (a.created ?? 0) - (b.created ?? 0))
        return { now: yield* Clock.currentTimeMillis, lead: commander, helpers, doing: Object.fromEntries(doing), events: eventsOf(members), plan: planOf(lead.value.entries), report: reportOf(lead.value.entries) }
      }))
    })

    const jobPrompt = (from: string, text: string, worktree = false, { goals = [], files = [], testsOnly = false, plans = false, does = "" }: Pick<Message, "goals" | "files"> & { readonly testsOnly?: boolean; readonly plans?: boolean; readonly does?: string } = {}, conversation?: string) =>
      `${agentHeader}${from}\nDo this in your own thread. Your final reply returns to the sender when your turn ends, so don't also send it with send_message.` + does +
      (conversation !== undefined
        ? (worktree && !testsOnly
          ? ` You work in your own git worktree, on your own branch, made from this conversation's branch, ${conversation}. Commit your work with git add and git commit before your turn ends. The server then runs the checks and merges it into ${conversation}, so don't merge or push yourself. Only the user merges the conversation into the main branch.`
          : !testsOnly && !plans
          ? ` You work in the worktree of this conversation, on its branch, ${conversation}, which you share with your commander and its other helpers. Nobody else changes files there while you work, and you start from the finished work of those before you. ` +
            `Commit all of your work with git add and git commit before your turn ends, in commits of your own: don't amend, rebase or reset what is there, and don't switch branches, merge or push. Your turn isn't over while something isn't committed. The server then runs the type check and the automatic tests. If one fails, you get your work back to fix it, and the next helper waits. Only the user merges the conversation into the main branch.`
          : (worktree
            ? ` You work in your own git worktree, made from this conversation's branch, ${conversation}, so you can check out any commit there.`
            : ` You work in the worktree of your commander, on this conversation's branch, ${conversation}, and see its files as they are. ` + (plans ? "Only read there. A builder can be at work beside you, so files can change while you read." : "Nobody else changes files there while you work. Don't check out anything else there, and don't commit: to compare with an older commit, use git show and git diff, or git archive into a temporary folder. The server compares the files before and after your turn, and tells your commander of each that differs.")) +
            (testsOnly ? " Test or review what the job names, and no more: stop once you can answer each point. When you are asked to check a fix, check only that and what it touches. Report what you find with the steps and what you saw. Leave the code as it is, also when you know the fix: whoever built it fixes it. Remove any file that you add." + (plans ? "" : " " +
              "At the end of each turn, call verdict once to say whether it passes, and what is wrong in a sentence or two. Fail it only for what has to be fixed first: when all you found is minor, pass it and name that in your reply.") : ""))
        : worktree
        ? (testsOnly
          ? " You work in your own git worktree, made from the main branch. First check with git log that it has the commit to test, and check that commit out if it doesn't. Test or review what the job names, and no more: stop once you can answer each point. When you are asked to check a fix, check only that and what it touches. Report what you find with the steps and what you saw. Leave the code as it is, also when you know the fix: whoever built it fixes it. Nothing you change here is merged."
          : " You work in your own git worktree, on your own branch. Commit your work with git add and git commit before your turn ends. The server then merges it, runs the checks and moves the main branch, so don't merge or push yourself.") +
          " Don't add or upgrade packages: node_modules is shared. If you start a dev server, give it a free port of its own, since the usual one belongs to the main checkout. Start it as a command by itself, with nothing chained, piped or set in front, or a sandbox can crash it with EMFILE. Run it with your shell tool's own background option or session, never with nohup or &, which the server can't stop. Stop it before your turn ends: your turn isn't over while it runs."
        : "") + `\n\n${text}` +
      (goals.length ? `\n\nGoals:\n${goals.map((goal, index) => `${index + 1}. ${goal}`).join("\n")}\nOnce you have checked that one is reached, call goal_done with its number. Leave the others, and say in your final reply what is missing.` : "") +
      (files.length ? `\n\nChange only these files and folders: ${files.join(", ")}. If the job needs a change elsewhere, ask the sender first, with send_message and needs_reply.` : "")
    const jobSent = "The thread is working. Its result arrives as your next prompt, so end your turn when you have nothing else to do. Don't wait or poll."

    /** What `to` asked `from`, which has read it and hasn't answered. What its newest turn read comes first,
     * then the oldest. */
    const questionTo = Effect.fnUntraced(function* (to: string, from: string) {
      const [asker, reader] = [runs.get(to), runs.get(from)]
      if (asker === undefined || reader === undefined) return undefined
      const prompts = promptsOf((yield* current(reader)).entries)
      const read = (of: ReadonlyArray<Prompt>) => new Set(of.flatMap(({ from = [] }) => from.flatMap(({ thread, at }) => thread === to ? [at] : [])))
      // An answer that waits until the asking thread is free is an answer too.
      const answered = new Set([...(asker.inbox ?? []), ...(asker.unread ?? [])].flatMap(({ message }) => message.thread === from ? [message.answers] : []))
      const [all, newest] = [read(prompts), read(prompts.slice(-1))]
      const open = waitsOf((yield* current(asker)).entries).filter(({ thread, at }) => thread === from && all.has(at) && !answered.has(at))
      return (open.find(({ at }) => newest.has(at)) ?? open[0])?.at
    })

    /** Refuses to start one more helper of the thread with `entries` while as many work as may. */
    const refuseFull = Effect.fnUntraced(function* (entries: ReadonlyArray<Entry>, then: string) {
      const busy = (yield* childrenOf(entries)).filter(({ log }) => stateOf(log) === "running" && !isWaiting(log.entries))
      if (busy.length >= crewLimit) return yield* Effect.fail(`${busy.length} helpers of this crew are at work, and at most ${crewLimit} may be: ${busy.map(({ log }) => `"${nameOf(log.entries)}"`).join(", ")}. ${then}`)
    })

    /** Refuses a message from agent `from` that would start a stopped helper again. Only its commander can
     * do that, and once the person has stopped it, only after they wrote to the commander again. */
    const refuseStopped = Effect.fnUntraced(function* (from: string, to: string, job: boolean) {
      const [sender, receiver] = [runs.get(from), runs.get(to)]
      if (sender === undefined || receiver === undefined || !(yield* helps(to))) return
      const halt = haltOf((yield* current(receiver)).entries)
      if (halt === undefined) return
      if (!job) return yield* Effect.fail("That thread was stopped, so it can't read this. Only its commander can start it again. Go on without it.")
      if (halt.by === "person" && writtenAt((yield* current(sender)).entries) <= halt.at)
        return yield* Effect.fail("The user stopped this helper. Leave it stopped until they ask for it again, and go on with the work that doesn't need it.")
    })

    /** Sends `text` from thread `from` to thread `to`, where it arrives as a follow-up, in the
     * mode and on the model `to` last ran with. A person sends a reply as it is; an agent's
     * message is one more hop in a conversation between threads. */
    const send = Effect.fn("Turns.send")(function* (from: string, to: string, text: string, by: "person" | "agent" = "person", needsReply = false) {
      if (from === to) return yield* Effect.fail("A thread can't send a message to itself.")
      const summaryOf = (id: string) =>
        Option.match(get(id), { onNone: () => Effect.fail("That thread is not on the server any more."), onSome: (read) => read })
      const sender = yield* summaryOf(from)
      const receiver = yield* summaryOf(to)
      const { entries: before } = yield* current(runs.get(to)!)
      const name = sender.title.split("\n")[0]!.trim()
      // More work for a thread the sender created. Its result comes back on its own.
      const job = by === "agent" && receiver.parent === from
      const sent = runs.get(from)?.hops ?? 0
      const question = by === "agent" ? yield* questionTo(to, from) : undefined
      // A question back is no answer, so the first one stays open.
      const answers = needsReply ? undefined : question
      // The limit was counted for the question, so its answer still goes through. A question back doesn't.
      if (by === "agent" && !job && sent >= maxHops && answers === undefined)
        return yield* Effect.fail(
          `This conversation has already passed ${maxHops} messages between threads. ` + (question === undefined
            ? "Tell the user what you need instead; they can carry it on."
            : "You can still answer what that thread asked you: send this again with needs_reply false."),
        )
      const hops = by === "person" ? 0 : job ? sent : sent + 1
      // What another thread has a helper do is part of its crew's work too.
      const parent = job ? from : by === "agent" && receiver.parent !== undefined && runs.has(receiver.parent) ? receiver.parent : undefined
      const asks = by === "agent" && !job && needsReply ? true : undefined
      const owes = by === "agent" && (yield* questionTo(from, to)) !== undefined
      const branched = conversationIn(before)
      // A question only needs an answer, so it doesn't wait in the line: whoever asked can be the one that the line waits for.
      const beside = asks === true && branched !== undefined && receiver.parent !== undefined
      // A question like that lowered the mode of its last turn only.
      const own = branched !== undefined && receiver.parent !== undefined ? promptsOf(before)[0]!.mode : receiver.mode
      // An agent can't have another thread do what it may not do itself.
      const mode = by === "agent" ? beside ? "plan" as const : lesserMode(sender.mode, own) : receiver.mode
      const prompt = Match.value(by).pipe(
        Match.when("person", () => `A message from the thread "${name}", which is open beside this one:\n\n${text}`),
        Match.when(
          "agent",
          () =>
            job
              ? jobPrompt(from, text, promptsOf(before)[0]?.worktree, { testsOnly: onlyReads(briefOf(before)), plans: mode === "plan" }, conversationIn(before))
              : `${agentHeader}${from}\n${beside ? "The sender can't go on without your answer. This turn only reads, so write the answer as your reply: the server gives it to the sender."
                : asks ? "The sender can't go on without your answer. Send it with send_message, with thread set to the sender ID: your reply alone doesn't reach it."
                : answers !== undefined ? "This answers what you asked. Go on with your work." + (owes ? " The sender still waits for your answer to its own question: send it with send_message, with thread set to the sender ID." : "")
                : "If asked to reply, use send_message with thread set to the sender ID."}\n\n${text}`,
        ),
        Match.exhaustive,
      )
      const lines = branched !== undefined && receiver.parent !== undefined && mode !== "plan"
      const asked = promptsOf((yield* current(runs.get(from)!)).entries).at(-1)
      const yours = by === "agent" && !asked?.forwarded && asked?.about === to ? true : undefined
      const message: Message = { thread: from, turn: sender.turns, at: yield* stamp, text, yours, asks, answers }
      const pass = yours ? append(from, runs.get(from)!, { _tag: "passed", thread: to, turn: message.turn, at: message.at, text })
        : asks ? append(from, runs.get(from)!, { _tag: "asked", thread: to, at: message.at, text }) : Effect.void
      const thenWait = "The answer arrives as your next prompt. Finish what doesn't depend on it, then end your turn. Don't wait or poll."
      if (by === "agent") yield* refuseStopped(from, to, job)
      if (job && lines) yield* refuseGate(runs.get(from)!, (yield* current(runs.get(from)!)).entries, jobOf(briefOf(before)).id)
      const inbox = runs.get(to)?.inbox
      if (by === "agent" && inbox) {
        inbox.push({ prompt, message, hops, mode, parent })
        yield* pass
        yield* changed
        return "Queued for the next turn. Stop or server restart cancels queued messages." + (asks ? " " + thenWait : "")
      }
      // It would start. An answer may, or the helper that asked would wait for ever.
      const lead = by === "agent" && answers === undefined && (yield* helps(to)) ? runs.get(receiver.parent!) : undefined
      // One that waits in line isn't at work.
      if (lead && !lines) yield* refuseFull((yield* current(lead)).entries, job
        ? "So this was not sent. Send it again once one of their results has come: end your turn when you have nothing else to do."
        : "So this was not sent, since it would start another. Go on without it, and say in your final reply what stays open.")
      const id = yield* follow(to, prompt, { mode, model: receiver.model, effort: receiver.effort ?? defaultEffort }, { hops, forwarded: true, from: [message], parent, senders: job || answers !== undefined ? [] : [from] })
      yield* Effect.andThen(pass, yours ? changed : Effect.void)
      return by === "person" ? id : job ? yield* startNote(from, id) : asks ? "Sent. " + thenWait : "Sent. The thread answers it in a turn of its own."
    }, Semaphore.withPermit(hiring))

    /** The thread whose running turn holds `token`. */
    const caller = (token: string) =>
      Option.match(Option.fromUndefinedOr(tokens.get(token)), {
        onNone: () => Effect.fail("This turn has ended, so it can't reach other threads."),
        onSome: Effect.succeed,
      })

    /** What the agent of a running turn, holding `token`, sends to thread `to`. */
    const message = Effect.fn("Turns.message")(function* (token: string, to: string, text: string, needsReply = false) {
      return yield* send(yield* caller(token), to, text, "agent", needsReply)
    })

    /** Creates a thread for the agent of a running turn, holding `token`, and gives it `brief`. What the person set for
     * its job wins over what the agent names. */
    const create = Effect.fn("Turns.create")(function* (
      token: string,
      { title, brief, job: jobId, step, goals, files, model, mode, effort }: { readonly title: string; readonly brief: string; /** The job's id. */ readonly job: string; readonly step?: number } & Pick<Message, "goals" | "files"> & Partial<Choice>,
    ) {
      const from = yield* caller(token)
      const run = runs.get(from)!
      const { entries } = yield* current(run)
      const asked = promptsOf(entries).at(-1)!
      if (asked.mode === "plan") return yield* Effect.fail("This thread is in Plan mode, so it can't create threads. Ask the user to continue in Build mode.")
      if (parentOf(entries)) return yield* Effect.fail("A thread created by another thread can't create its own. Say in your reply what else is needed.")
      const plan = planOf(entries)
      if (step !== undefined && plan[step - 1] === undefined)
        return yield* Effect.fail(plan.length ? `Your plan has steps 1 to ${plan.length}, not ${step}. Name one of those, or set the plan again with set_plan.` : "You have no plan yet, so there is no step to name. Call set_plan first, or leave step out.")
      const jobs = yield* settleCrew(from, run)
      const job = jobs.find(({ id }) => id === jobId)
      if (!job?.on) {
        const on = jobs.filter(({ on }) => on)
        return yield* Effect.fail((job ? `The user has turned off the job "${job.id}" in this crew.` : `This crew has no job "${jobId}".`) +
          (on.length ? ` Those that are on: ${on.map(({ id, name }) => `"${id}" (${name})`).join(", ")}.` : " No job is on.") +
          " Don't give the work to a helper of another job instead: do it yourself, or leave it out and say so.")
      }
      yield* refuseGate(run, entries, job.id)
      const [testsOnly, own] = [job.may === "read", isOwn(job.id)]
      // Plan mode has no browser and no dev server, which a test needs.
      const how = testsOnly ? "build" : mode ?? asked.mode
      const conversation = conversationIn(entries)
      const lines = conversation !== undefined && how !== "plan"
      // One that waits in line isn't at work.
      if (!lines) yield* refuseFull(entries, "So this one was not started. Start it once one of their results has come: end your turn when you have nothing else to do.")
      const plansNow = yield* plans
      const isGone = (model: Model) => isAway(model, { providers: { claude: true, codex: true }, plans: plansNow })
      const planOfModel = (model: Model) => `the user's ${planNames[providerOf(model)]} plan isn't connected`
      const gone = job.runs && isGone(job.runs.model) ? job.runs.model : undefined
      if (gone !== undefined && !mayDecide(job.id)) return yield* Effect.fail(
        `This was not started: the user set ${gone} for the job ${job.name}, and ${planOfModel(gone)}. Only the user picks a model for this job. Call ask_user now: they can pick another one for ${job.name} in Crew, or connect that plan again. Start it after they have.`)
      const set = gone === undefined ? job.runs : undefined
      const runsOn = set ?? { model: model ?? asked.model, effort: effort ?? asked.effort ?? defaultEffort }
      if (isGone(runsOn.model)) return yield* Effect.fail(`This was not started: ${planOfModel(runsOn.model)}, so nothing runs on ${pinnedModel(runsOn.model)}. Name a model of the other plan, or ask the user with ask_user to connect it again.`)
      const id = crypto.randomUUID()
      // Only builders need one: a thread that just reads works from the main checkout. In a conversation with a branch of its
      // own, all share the worktree of that.
      const worktree = worktrees !== undefined && how !== "plan" && conversation === undefined
      if (worktree) yield* worktrees.open(id)
      // The parent's note comes first: a restart between the two finds no thread, not a lost one.
      yield* append(from, run, { _tag: "child", thread: id })
      const child = yield* fresh([])
      yield* append(id, child, { _tag: "title", text: title })
      const otherwise = set && ((model !== undefined && pinnedModel(model) !== pinnedModel(set.model)) || (effort !== undefined && effort !== set.effort))
      const runsNote = ` It runs on ${pinnedModel(runsOn.model)} at ${runsOn.effort} effort` +
        (gone !== undefined ? `. The user set ${gone} for the job ${job.name}, but ${planOfModel(gone)}, so until it is you decide.` : set ? `, which the user set for the job ${job.name}${otherwise ? ". That wins over what you named" : ""}.` : ".")
      yield* begin(id, child, {
        prompt: jobPrompt(from, own ? withOwnWords(job.does, brief) : brief, worktree, { goals, files, testsOnly, plans: how === "plan",
          does: ` Your job is ${job.name}` + (own ? ", which the user made themselves. Their own words for it are below, then the brief of your commander. Where the two differ, the user's words count." : `: ${job.does}`) }, conversation),
        worktree,
        conversation,
        choice: { ...runsOn, mode: how },
        hops: run.hops ?? 0,
        forwarded: true,
        from: [{ thread: from, turn: promptsOf(entries).length, at: yield* stamp, text: brief, step: step === undefined ? undefined : plan[step - 1]!.title, goals, files, job: { id: job.id, name: job.name, may: job.may, starts: job.starts, ...(own && { does: job.does }) } }],
        parent: from,
      })
      return { id, note: (yield* startNote(from, id)) + runsNote + (worktree ? " It started from the last commit, so it can't see uncommitted edits."
        : lines ? ` It works in your worktree, from what is committed there. Change no files in it while it works: the server refuses your edits and commits then, and what you change another way can end up in its commits.`
        : conversation === undefined ? "" : " It only reads in your worktree, beside whoever works there.") }
    }, Semaphore.withPermit(hiring))

    /** The running turn that holds `token`, if its thread may have helpers. */
    const commander = Effect.fnUntraced(function* (token: string) {
      const id = yield* caller(token)
      const run = runs.get(id)!
      const { entries } = yield* current(run)
      if (yield* helps(id)) return yield* Effect.fail("Only the thread that gave you this job can do that. Say what you need in your final reply.")
      return { id, run, entries }
    })
    /** Helper `thread` of the running turn that holds `token`. */
    const helperOf = Effect.fnUntraced(function* (token: string, thread: string) {
      const lead = yield* commander(token)
      const helper = (yield* childrenOf(lead.entries)).find(({ id }) => id === thread)
      return helper ?? (yield* Effect.fail("You didn't create a thread with that ID. list_threads names those that exist."))
    })

    /** Sets the plan of the running turn's thread. */
    const setPlan = Effect.fn("Turns.setPlan")(function* (token: string, steps: ReadonlyArray<PlanStep>) {
      const { id, run } = yield* commander(token)
      if (steps.some(({ title }) => title.trim() === "")) return yield* Effect.fail("Each step needs a title. The plan wasn't changed.")
      const wrong = steps.findIndex(({ based_on }, index) => based_on.some((step) => !Number.isInteger(step) || step < 1 || step > index))
      if (wrong >= 0) return yield* Effect.fail(`Step ${wrong + 1} can only be based on steps before it, counted from 1. Put the steps in the order in which they can be done. The plan wasn't changed.`)
      const titles = steps.map(({ title }) => sameStep(title))
      const twice = titles.findIndex((title, index) => titles.indexOf(title) !== index)
      if (twice >= 0) return yield* Effect.fail(`Two steps are called "${steps[twice]!.title}". Give each a title of its own. The plan wasn't changed.`)
      const entries = yield* append(id, run, { _tag: "plan", steps })
      yield* changed
      const lost = (yield* childrenOf(entries)).flatMap(({ log }) => {
        const step = briefOf(log.entries)?.step
        return step === undefined || titles.includes(sameStep(step)) ? [] : [`"${nameOf(log.entries)}" had "${step}"`]
      })
      return `The plan has ${steps.length} ${steps.length === 1 ? "step" : "steps"}.` +
        (lost.length ? ` These helpers have a step that is no longer in it: ${lost.join(", ")}. To keep them in the plan, set it again with those titles as they were.` : "")
    })

    /** Keeps the report of the running turn's thread on its crew. */
    const report = Effect.fn("Turns.report")(function* (token: string, text: string) {
      const { id, run, entries } = yield* commander(token)
      if ((yield* childrenOf(entries)).length === 0) return yield* Effect.fail("You have no helpers, so there is no report to show. Say this in your reply.")
      if (text.trim() === "") return yield* Effect.fail("This report is empty. The user still sees your last one.")
      yield* append(id, run, { _tag: "report", text })
      yield* changed
      return "The user sees this report above your crew now."
    })

    /** Marks a goal of the running turn's thread as reached. */
    const goalDone = Effect.fn("Turns.goalDone")(function* (token: string, goal: number) {
      const id = yield* caller(token)
      const run = runs.get(id)!
      const goals = goalsOf((yield* current(run)).entries) ?? []
      if (goals[goal - 1] === undefined) return yield* Effect.fail(goals.length ? `Your goals are numbered 1 to ${goals.length}.` : "You were given no goals to mark. Say in your final reply what you reached.")
      // An agent can mark several at once, so only the log after this one says what is left.
      const after = yield* append(id, run, { _tag: "goal", goal, done: true })
      yield* changed
      const left = (goalsOf(after) ?? []).flatMap(({ done }, index) => done === undefined ? [index + 1] : [])
      return `Goal ${goal} is marked as done. ` + (left.length ? "Not done yet: " + left.join(", ") + "." : "All of your goals are.")
    })

    /** Keeps what the running turn's thread, which only reads and runs, says of the work it looked at. */
    const verdict = Effect.fn("Turns.verdict")(function* (token: string, ok: boolean, text: string) {
      const id = yield* caller(token)
      const run = runs.get(id)!
      const { entries } = yield* current(run)
      const begun = entries.findLast(({ event }) => event._tag === "begun" || event._tag === "prompt")?.event
      if (!onlyReads(briefOf(entries)) || begun?._tag !== "begun") return yield* Effect.fail("Only a helper that tests or reviews says this, in a turn that has the worktree. Say in your final reply what you found.")
      yield* append(id, run, { _tag: "verdict", ok, text, head: begun.head })
      yield* changed
      return `Kept: it ${ok ? "passes" : "does not pass"}. Your commander gets this with your final reply.`
    })

    /** Undoes that a helper of the running turn's thread marked a goal. */
    const reopenGoal = Effect.fn("Turns.reopenGoal")(function* (token: string, thread: string, goal: number) {
      const { id, run, log } = yield* helperOf(token, thread)
      const found = goalsOf(log.entries)?.[goal - 1]
      if (found?.done === undefined) return yield* Effect.fail("That helper has no such goal marked as done.")
      yield* append(id, run, { _tag: "goal", goal, done: false })
      yield* changed
      return `Goal ${goal} counts as not done. The helper doesn't know that: tell it with send_message what is missing.`
    })

    /** Stops the turn of a helper of the running turn's thread. What it was sent and hasn't read, it
     * reads next. */
    const stopHelper = Effect.fn("Turns.stopHelper")(function* (token: string, thread: string) {
      const { id, run, log } = yield* helperOf(token, thread)
      if (stateOf(log) !== "running" && !isParked(log.entries)) return yield* Effect.fail("That helper isn't working now. send_message starts its next turn.")
      const { mode, model, effort } = promptsOf(log.entries).at(-1)!
      const merging = unlanded(log.entries)
      const waited = isWaiting(log.entries)
      const unread = run.unread = run.inbox?.splice(0) ?? []
      const name = nameOf(log.entries)
      const next = Effect.suspend(() => unread.length === 0 ? Effect.void : begin(id, run, together(unread, { mode, model, effort: effort ?? defaultEffort })))
      yield* halt(id, run, "commander").pipe(Effect.andThen(next), Effect.ensuring(Effect.sync(() => { run.unread = undefined })))
      if (unread.length === 0 && waited) return `"${name}" is stopped and out of the line. It had not begun, so it changed nothing. send_message puts it back.`
      if (unread.length === 0 && isShared(log.entries)) {
        const { entries } = yield* current(run)
        return `"${name}" is stopped. It keeps what it knows.${unfinishedSince(entries) === undefined ? " send_message starts its next turn." : " What it did stays in your worktree as it is, and isn't finished. " + unblock}${leftNote(entries)}`
      }
      if (unread.length === 0) return `"${name}" is stopped. ${merging ? "Its work isn't merged. " : ""}It keeps its files and what it knows. send_message starts its next turn.`
      return `"${name}" is stopped, and now goes on with what you sent it before.`
    })

    /** Has a helper of the running turn's thread, which waits for a plan that ran out or isn't connected, go on with `model`,
     * once the person has said so. */
    const changeModel = Effect.fn("Turns.changeModel")(function* (token: string, thread: string, model: Model, effort?: Choice["effort"]) {
      const { id, run, log: { entries } } = yield* helperOf(token, thread)
      const lead = yield* commander(token)
      const plansNow = yield* plans
      const isGone = (model: Model) => isAway(model, { providers: { claude: true, codex: true }, plans: plansNow })
      const waits = isWaiting(entries)
      const cut = cutOf(entries)
      const asked = cut?.prompt ?? promptsOf(entries).at(-1)!
      const out = yield* heldBy(asked)
      if (run.claimed && !waits) return yield* Effect.fail("That helper is at work now, so its model stays. Call stop_helper for it first if the user wants that.")
      if (!(waits ? out !== undefined || isGone(asked.model) : cut !== undefined || (stateOf({ entries, over: true }) === "failed" && isGone(asked.model))))
        return yield* Effect.fail("That helper doesn't wait for a plan, so its model stays. send_message gives it more work.")
      const since = Math.max(entries.findLast(({ event }) => event._tag === "prompt")?.began ?? 0, cut?.at ?? 0)
      if (writtenAt(lead.entries) <= since) return yield* Effect.fail("Not yet: the user decides this, and they haven't written since. Ask them with ask_user whether to wait or which model to use. Their answer arrives as your next prompt.")
      if (isGone(model)) return yield* Effect.fail(`The user's ${planNames[providerOf(model)]} plan isn't connected, so nothing runs on ${pinnedModel(model)}. Ask them for another model.`)
      if (!asked.lined) yield* refuseFull(lead.entries, "Try again once one of their results has come.")
      const unread = run.unread = run.inbox?.splice(0) ?? []
      const again = Effect.suspend(() => begin(id, run, { ...resumption(asked, { model: pinnedModel(model), ...(effort && { effort }) }), hops: lead.run.hops ?? 0, parent: lead.id }))
      yield* (waits ? Effect.andThen(halt(id, run, "commander"), again) : again).pipe(
        Effect.andThen(Effect.sync(() => { run.inbox?.push(...unread) })), Effect.ensuring(Effect.sync(() => { run.unread = undefined })), Effect.uninterruptible)
      return `"${nameOf(entries)}" goes on with ${pinnedModel(model)}. ` + (yield* startNote(lead.id, id))
    }, Semaphore.withPermit(hiring))

    /** Takes the work of a helper of the running turn's thread back out of the conversation's worktree, so that the next
     * one in the line can start. */
    const setAside: (token: string, thread: string) => Effect.Effect<string, string> = Effect.fn("Turns.setAside")(function* (token: string, thread: string) {
      const { id, run, log } = yield* helperOf(token, thread)
      const lead = yield* caller(token)
      const into = intoOf(log.entries)
      const name = nameOf(log.entries)
      if (into === undefined || !isShared(log.entries) || worktrees?.conversations === undefined) return yield* Effect.fail("That helper has a worktree of its own, so nothing waits for it. What isn't merged stays on its branch.")
      if (onlyReads(briefOf(log.entries))) return yield* Effect.fail("That helper only reads and runs, so it has no work to set aside. Look at the files yourself.")
      const done = yield* inLining(lead)(Effect.uninterruptible(Effect.gen(function* () {
        const { works, stuck } = yield* lineOf((yield* current(runs.get(lead)!)).entries)
        const { entries } = yield* current(run)
        if (works?.id === id || run.claimed || run.halting) return yield* Effect.fail(`"${name}" works or waits in the line now. Call stop_helper for it first.`)
        if (works) return yield* Effect.fail(`"${nameOf(works.log.entries)}" works in the worktree now. Wait for its result, then try again.`)
        const { wrong } = yield* worktrees.conversations!.spot(into.lead, into.branch)
        if (stuck?.id !== id && wrong !== undefined) return yield* Effect.fail(`Not now, because your worktree isn't ready: ${wrong}. Put that right first, or it would be taken for work of "${name}".`)
        const ranges = rangesOf(entries)
        if (stuck?.id !== id && ranges.length === 0) return yield* Effect.fail(`"${name}" has no work in this conversation to set aside.`)
        const made = yield* worktrees.conversations!.setAside(into.lead, into.branch, ranges, name)
        yield* append(id, run, { _tag: "aside", ...(made && { commit: made.commit }) })
        yield* changed
        return made
      })))
      yield* goOn(lead)
      const { waiting, works } = yield* lineOf((yield* current(runs.get(lead)!)).entries)
      const then = works ? `"${nameOf(works.log.entries)}" works now.` : waiting[0] ? `"${nameOf(waiting[0].log.entries)}" is next.` : "Nobody waits in the line."
      return (done === undefined ? `"${name}" had changed nothing, so its work counts as set aside. ` : `The work of "${name}" is set aside: commit ${done.commit.slice(0, 7)} takes back ${done.undone} ${done.undone === 1 ? "commit" : "commits"} of it, and the history keeps them. `) + then +
        " If a step that comes after needs that work, stop its helper or tell it. Tell the user what you set aside and why."
    })

    /** Puts a question from the agent of a running turn, holding `token`, in the user's inbox. */
    const ask = Effect.fn("Turns.ask")(function* (token: string, question: Ask) {
      const from = yield* caller(token)
      const replaced = yield* putQuestion(from, runs.get(from)!, question)
      return (replaced ? "This replaced your earlier question. " : "") +
        "The question is in the user's inbox. Their answer arrives as your next prompt, so finish what doesn't depend on it, then end your turn. Don't wait or poll."
    })

    /** Lets the running turn that holds `token` run `command`, or holds it back and asks the user,
     * whichever thread it is: a helper's lead can't approve this. */
    const guard = Effect.fn("Turns.guard")(function* (token: string, command: string, cwd?: string) {
      const id = yield* caller(token)
      const run = runs.get(id)!
      const git = movesFiles(command)
      const locked = git && (yield* lockedFor(id, (yield* current(run)).entries, git === "mends"))
      if (locked) return yield* Effect.fail("Adeptus Code did not run this. " + locked)
      const first = promptsOf((yield* current(run)).entries)[0]
      const main = first?.conversation === undefined || worktrees?.conversations === undefined ? {} : yield* Effect.gen(function* () {
        const { cwd: own, root, target } = yield* worktrees.conversations!.home(first.worktree ? id : first.parent ?? id, { lead: first.parent ?? id, branch: first.conversation! })
        return mainRiskOf(command, { cwd: cwd ?? own, own, root, worktrees: join(root, worktreesDir), target, branch: first.worktree ? branchOf(id) : first.conversation! })
      })
      if (main.refused !== undefined) return yield* Effect.fail("Adeptus Code did not run this. " + main.refused)
      const question = riskOf(command) ?? main.asked
      if (question === undefined) return
      if (run.approved?.trim() === command.trim()) {
        run.approved = undefined
        return
      }
      const { entries } = yield* current(run)
      if (promptsOf(entries).at(-1)?.mode === "plan") return yield* Effect.fail("Adeptus Code did not run this. " + question + " This turn only plans.")
      // The inbox shows one request for each thread, and the user hasn't seen to the first one yet.
      const open = askOf(entries)
      if (open !== undefined) return yield* Effect.fail(
        `Adeptus Code did not run this. ${question} It needs the user's approval, but it was NOT added to their inbox, because ` +
        (open.command === undefined ? "a question of yours" : open.command === command ? "this same command" : "another command of yours") +
        " already waits there. Don't run it another way. Say in your final reply that this one is still to be approved, then end your turn. Once they have answered, run it again to ask for it.",
      )
      yield* append(id, run, { _tag: "ask", question, command, recommended: "Yes, run it once", others: ["No, don't run it"] })
      yield* changed
      return yield* Effect.fail(
        `Adeptus Code did not run this. ${question} It needs the user's approval, and the request is now in their inbox. ` +
        "Don't run it another way, give it to another thread or ask again. Finish what doesn't depend on it, say in your final reply that it waits for them to approve it in their inbox, then end your turn. " +
        // Told that a reply in the thread doesn't approve it, Codex took the approval for such a reply.
        `If they approve it, your next prompt starts with "${approvedPrompt}" Then run exactly this command, once. This server checks the approval again as it runs.`,
      )
    }, Semaphore.withPermit(asking))

    /** Lets the running turn that holds `token` change files with its editing tools, unless it is a commander whose
     * worktree a helper has now. `paths` are those files, as far as the tool names them. */
    const guardEdit = Effect.fn("Turns.guardEdit")(function* (token: string, paths: ReadonlyArray<string>) {
      const id = yield* caller(token)
      const run = runs.get(id)!
      const { entries } = yield* current(run)
      const locked = yield* lockedFor(id, entries)
      if (locked === undefined || worktrees === undefined) return
      // An agent names its folder without the links in the path to it.
      const own = [worktrees.path(id), real(worktrees.path(id))]
      const inside = (path: string) => !isAbsolute(path) || own.some((own) => path === own || path.startsWith(own + sep))
      if (paths.length > 0 && !paths.some(inside)) return
      const refused = "Adeptus Code did not change this. " + locked
      // Codex says nothing of a patch that its hook refused. Claude reports it as a step that failed.
      if (providerOf(promptsOf(entries).at(-1)!.model) === "codex") {
        const step = crypto.randomUUID()
        const short = (path: string) => own.reduce((path, own) => path.startsWith(own + sep) ? path.slice(own.length + 1) : path, path)
        yield* append(id, run, { _tag: "tool", id: step, name: "Edit", detail: paths.map(short).join(", ") || "files", input: "" })
        yield* append(id, run, { _tag: "tool-done", id: step, ok: false, output: refused })
      }
      return yield* Effect.fail(refused)
    })

    /** Answers the question thread `id` asked, or, with no question, tells a failed thread how to go
     * on. Refuses once that is settled, say from another tab. */
    const answer = Effect.fn("Turns.answer")(function* (id: string, question: string, text: string, command = "") {
      const thread = yield* Option.getOrElse(get(id), () => Effect.fail("This thread is not on the server any more."))
      // A form sends each line break as "\r\n", whatever the agent wrote.
      const lines = (text: string) => text.replace(/\r\n?/g, "\n")
      const held = thread.ask?.command
      if (question === "") yield* refuseHelper(id)
      if (lines(thread.ask?.question ?? "") !== lines(question) || lines(held ?? "") !== lines(command) || (question === "" && thread.state !== "failed"))
        return yield* Effect.fail("This was already answered. Open the thread to see where it stands.")
      const choice = { mode: thread.mode, model: thread.model, effort: thread.effort ?? defaultEffort }
      if (held === undefined) return yield* follow(id, text, choice)
      // A helper goes on with its job, so what comes of it still returns to its lead.
      const parent = thread.parent !== undefined && runs.has(thread.parent) ? thread.parent : undefined
      const approved = text === thread.ask?.recommended ? held : undefined
      // Says where the approval comes from: an agent was told that a reply in its thread isn't one.
      const about = approved === undefined
        ? `${text}\n\nThis is about the command that was held back:`
        : approvedPrompt + " The server has recorded the approval and lets this command through once. Run exactly this now, as a command of its own:"
      return yield* follow(id, `${about}\n\n${held}`, choice, { hops: 0, parent, approved, decision: { command: held, approved: approved !== undefined, text } })
    })

    /** Has thread `id` go on after turn `turns` failed or its work wasn't merged, on another model if
     * one is given. Refuses once a later turn has started, say from another tab. */
    const retry = Effect.fn("Turns.retry")(function* (id: string, turns: number, choice: Partial<Pick<Choice, "model" | "effort">>) {
      yield* refuseHelper(id)
      const thread = yield* Option.getOrElse(get(id), () => Effect.fail("This thread is not on the server any more."))
      const trouble = troubleOf({ ...thread, inactive: false })
      if (thread.turns !== turns || (trouble !== "failed" && trouble !== "held")) return yield* Effect.fail("This thread has gone on since. Look at where it stands.")
      const how = { mode: thread.mode, model: choice.model ?? thread.model, effort: choice.effort ?? thread.effort ?? defaultEffort }
      if (trouble === "failed") return yield* follow(id, "Try again from where you stopped.", how)
      // The agent is told why its work was held back before this.
      // A turn that only planned after the work was held back doesn't keep it from being fixed.
      const build = { ...how, mode: how.mode === "plan" ? "build" as const : how.mode }
      return yield* follow(id, fixable(thread.worktree?.detail)
        ? "Fix what kept your work from being merged, then commit it."
        : "The server can try to merge your work again. If it is complete and committed, just end your turn.", build)
    })

    /** The other threads an agent holding `token` can message, newest first. */
    const others = Effect.fn("Turns.others")(function* (token: string) {
      const from = yield* caller(token)
      const all = yield* list
      return all.filter(({ id }) => id !== from)
    })

    /** Sends the newest reply of thread `from` to thread `to`. */
    const forward = Effect.fn("Turns.forward")(function* (from: string, to: string) {
      const run = runs.get(from)
      if (run === undefined) return yield* Effect.fail("That thread is not on the server any more.")
      yield* refuseHelper(to)
      const log = yield* SubscriptionRef.get(yield* run.log)
      // Only a finished reply: one still being written, or cut short by Stop, is half a message.
      const refusal = Match.value(stateOf(log)).pipe(
        Match.when("running", () => Option.some("This thread is still writing its reply.")),
        Match.when("done", () => Option.none<string>()),
        Match.orElse(() => Option.some("This thread's last turn didn't finish, so it has no reply to send.")),
      )
      if (Option.isSome(refusal)) return yield* Effect.fail(refusal.value)
      const text = lastReply(log)
      if (text === "") return yield* Effect.fail("This thread has no reply to send yet.")
      return yield* send(from, to, text)
    })

    /** The list's version now, then each time a turn starts or ends. */
    const changes = SubscriptionRef.changes(version)

    /** Runs `work`, which changes the main folder, while no turn runs there and no merge moves its branch. A turn
     * that is asked for meanwhile starts after it. One that just reported its result gets a moment for its CLI to
     * exit, as a follow-up does. Answers none when a turn is still running there after that. */
    const whileIdle = <A, E, R>(work: Effect.Effect<A, E, R>) =>
      Semaphore.takeScoped(turning, everyTurn).pipe(
        Effect.timeoutOption("2 seconds"),
        Effect.flatMap(Option.match({
          onNone: () => Effect.succeedNone,
          onSome: () => Effect.map(worktrees === undefined ? work : worktrees.still(work), Option.some),
        })),
        Effect.scoped,
      )

    /** Delivers, once, the results that a previous run of the server still owed. It waits for the
     * first request, because only a request says where this server answers. */
    let resumed = false
    /** Tells commanders at rest about helpers in trouble. One that works hears of it when its turn ends. */
    const watchHelpers = Effect.gen(function* () {
      yield* Effect.flatMap(limitsNow, keepOuts)
      for (const id of [...parked]) {
        const run = runs.get(id)
        if (run?.claimed) continue
        const [log] = run ? yield* readable(current(run)) : []
        const cut = log && cutOf(log.entries)
        if (cut && (yield* heldBy({ model: cut.prompt.model }))) continue
        // One that finds no room goes on later. What the person asked for waits for them, but not what came for it meanwhile.
        if (cut?.prompt.forwarded !== true && !(log && isBack(log.entries))) parked.delete(id)
        yield* wake(id)
      }
      yield* Effect.forEach([...askers], unask, { discard: true })
      const busy = yield* Effect.forEach([...runs.values()].filter(({ claimed }) => claimed), (run) => readable(Effect.map(current(run), ({ entries }) => parentOf(entries))))
      for (const id of new Set(busy.flat())) {
        const run = id === undefined ? undefined : runs.get(id)
        if (id !== undefined && run && !run.claimed) yield* wake(id)
      }
    }).pipe(Effect.repeat(Schedule.spaced("2 seconds")))
    const resume = Effect.suspend(() => {
      if (resumed) return Effect.void
      resumed = true
      const adopt = Effect.flatMap(conversing, (all) => worktrees?.conversations && all.length > 0 ? worktrees.conversations.adopt(all) : Effect.void)
      // First what those that a kill cut off left behind, since the line goes on from there.
      const lines = Effect.flatMap(conversing, (all) => Effect.gen(function* () {
        const crews = (yield* Effect.forEach(all, ({ entries }) => childrenOf(entries))).flat()
        for (const { id, run, log } of crews) if (!run.claimed && !isWaiting(log.entries) && !unlanded(log.entries)) yield* Effect.ignore(closeBook(id, run))
        for (const { id, log } of crews) if (unlanded(log.entries)) yield* reland(id)
        // Those that were at work go before those that waited.
        for (const { id, log } of crews) if (isBack(log.entries)) {
          parked.add(id)
          yield* wake(id)
        }
        for (const { id } of crews) yield* rejoin(id)
      }))
      const park = Effect.forEach([...runs], ([id, run], index) => index < runs.size - recent ? Effect.void :
        Effect.map(readable(current(run)), ([log]) => {
          if (log && cutOf(log.entries)) parked.add(id)
          if (log && askOf(log.entries)) askers.add(id)
        }), { discard: true })
      return Effect.andThen(Effect.andThen(Effect.andThen(adopt, park), lines), Effect.forEach([...runs.keys()].slice(-recent), (id) => Effect.andThen(reland(id), wake(id)), { discard: true })).pipe(
        Effect.andThen(Effect.flatMap(conversing, (all) => all.length === 0 || worktrees?.conversations === undefined ? Effect.void
          : Effect.suspend(() => {
            const waiting = all.map(({ id }) => ({ id, decided: undecided(id) }))
            return Effect.flatMap(surveyOf(all), (survey) => Effect.forEach(waiting, ({ id, decided }) => Effect.ensuring(consider(id, false, undefined, survey), decided), { discard: true }))
          }))),
        Effect.andThen(tidy.pipe(Effect.repeat(Schedule.spaced("6 hours")), Effect.forkIn(scope))),
        Effect.andThen(watchHelpers), Effect.forkIn(scope), Effect.asVoid)
    })

    return { resume, start, create, reply, read, soFar, stop, rename, remove, send, forward, message, setPlan, report, goalDone, verdict, reopenGoal, stopHelper, setAside, changeModel, limits: limitsNow, ask, guard, guardEdit, answer, retry, merge, putAway, closeTabs, setJob, saveJob, keepCrew, keepUsual, usualJobs, refresh, others, list, older, merges, get, pulses, acts, open, crew, touch: changed, version: SubscriptionRef.get(version), changes, over: Deferred.await(over), whileIdle }
  })

// The stable copy keeps its own threads, since only one server may own a folder. Agents must not
// inherit the choice: a dev server they start would take the folder from the server running them.
const threadsDir = process.env.ADEPTUS_CODE_THREADS ?? join(process.cwd(), ".adeptus-code", "threads")
delete process.env.ADEPTUS_CODE_THREADS

/** The turns this server is running or has run, built once for the server in `appLayer`. */
export class Turns extends Context.Service<Turns, Effect.Success<ReturnType<typeof makeTurns>>>()("harness/Turns") {
  // Threads are kept in the repository they work on, which .gitignore leaves out.
  static readonly layer = (branches: boolean) => Layer.effect(Turns, Effect.flatMap(Effect.all([makeWorktrees(), Accounts]), ([worktrees, accounts]) => makeTurns({ dir: threadsDir, plans: accounts.current, crewFile: join(dirname(threadsDir), "crew.json"), messages: true, worktrees, branches, browsers: join(process.cwd(), ".adeptus-code", "browser") })))
}

const cursor = Schema.decodeUnknownOption(Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)))

// A page can't see the comments that `keepAlive` writes, so this event tells it that the stream still works, and keeps
// the stream open too. The browser drops an event without data.
const Alive = Schema.Struct({ event: Schema.Literal(alive), data: Schema.Literal("yes") })
const signs = Stream.map(Stream.tick(aliveEvery), () => ({ event: alive, data: "yes" }) as const)

const events = HttpApiEndpoint.get("events", "/api/turns/:id/events", {
  params: { id: Schema.String },
  // A page that already drew the first entries asks for the rest: `?after=12`.
  query: { after: Schema.optional(Schema.String) },
  success: HttpApiSchema.StreamSse({
    events: Schema.Union([Schema.Struct({ id: Schema.String, event: Schema.Literals(tags), data: wire }), Alive]),
  }),
  error: HttpApiError.NotFound,
})
// Says only that the thread list or the working tree changed, with a count of each; the browser
// reads them again itself. The pulses of working helpers change all the time, so those come with it.
// One feed for all keeps to one connection per tab.
const changes = HttpApiEndpoint.get("changes", "/api/events", {
  success: HttpApiSchema.StreamSse({
    events: Schema.Union([
      Schema.Struct({ id: Schema.String, event: Schema.Literals(feeds), data: Schema.NumberFromString }),
      Schema.Struct({ id: Schema.String, event: Schema.Literal("pulses"), data: pulsesWire }),
      Alive,
    ]),
  }),
})
type Announced = { readonly id: string; readonly event: (typeof feeds)[number]; readonly data: number } | { readonly id: string; readonly event: "pulses"; readonly data: Pulses } | typeof Alive.Type
const api = HttpApi.make("harness").add(HttpApiGroup.make("turns").add(events).add(changes))

// Turns comes from appLayer, read on each request, so every reader sees the same turns.
const handlers = HttpApiBuilder.group(api, "turns", (group) =>
  group.handle("events", ({ params, query, request }) =>
    Effect.gen(function* () {
      const turns = yield* Turns
      // A browser that lost the connection resumes after the last event it saw, which is never
      // before where it asked to start.
      const after = cursor(request.headers["last-event-id"]).pipe(
        Option.orElse(() => cursor(query.after)),
        Option.getOrElse(() => 0),
      )
      const log = turns.read(params.id, after)
      if (Option.isNone(log)) return yield* new HttpApiError.NotFound()
      return Stream.map(log.value, ({ id, entry }) => ({ id, event: entry.event._tag, data: entry })).pipe(Stream.merge(signs, { haltStrategy: "left" }))
    }),
  ).handle("changes", () =>
    Effect.gen(function* () {
      const turns = yield* Turns
      const tree = yield* WorkingTree
      const counted = (event: (typeof feeds)[number]) => (version: number) => ({ id: event + "-" + version, event, data: version })
      const accounts = yield* Accounts
      return Stream.mergeAll<Announced, never, never>([
        signs,
        Stream.map(turns.pulses, (data) => ({ id: "pulses", event: "pulses", data })),
        Stream.map(turns.changes, counted("threads")), Stream.map(tree.changes, counted("tree")), Stream.map(accounts.changes, counted("accounts")), Stream.map(tree.moves, counted("places")),
      ], { concurrency: "unbounded" }).pipe(
        // New services took over, as after a server edit in development. Ending the feed makes the
        // browser connect again, to them.
        Stream.interruptWhen(turns.over),
      )
    }),
  ),
)

// There is no sign-in yet, so this server must only listen on this machine. Reading a turn
// needs its random ID, which only the start form returns. These checks keep other sites
// out: a page on another name that resolves here (DNS rebinding) still sends its own Host,
// and a cross-site request says so in Sec-Fetch-Site or Origin.
// HARNESS_HOSTS adds exact hosts to trust, such as "192.168.1.20:5176" to open the app from
// a phone on the same network. Anyone who can reach such a host can start turns.
const loopback = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/
const extraHosts = new Set((process.env.HARNESS_HOSTS ?? "").split(",").map((host) => host.trim()).filter(Boolean))
export const sameApp = HttpRouter.middleware((app) =>
  Effect.gen(function* () {
    const { headers } = yield* HttpServerRequest.HttpServerRequest
    const host = headers.host ?? ""
    const site = headers["sec-fetch-site"]
    // Browsers send Sec-Fetch-Site only to secure origins, so plain http to a LAN address has
    // none. A cross-origin EventSource or fetch still sends Origin, which must match.
    const trusted =
      (loopback.test(host) ? site === "same-origin" : extraHosts.has(host) && (site === undefined || site === "same-origin")) &&
      (headers.origin === undefined || (URL.canParse(headers.origin) && new URL(headers.origin).host === host))
    if (!trusted) return HttpServerResponse.text("Turns are read only from this app.", { status: 403 })
    return yield* Effect.map(app, HttpServerResponse.setHeaders({ "cache-control": "no-store, no-transform" }))
  }),
).layer

/** GET /api/turns/:id/events: a turn's log as server-sent events, then what follows live.
 * GET /api/events: a `threads` event each time a turn starts or ends, for the thread list, a
 * `tree` event each time the working tree changes, for the Changes panel, and an `accounts` event
 * each time a sign-in moves on. */
export const routes = HttpApiBuilder.layer(api).pipe(
  Layer.provide(handlers),
  Layer.provide(HttpServer.layerServices),
  Layer.provide(sameApp),
)
