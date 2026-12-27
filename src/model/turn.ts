import { Cause, Clock, Context, Deferred, Effect, Fiber, FiberHandle, Layer, Match, Option, PubSub, Queue, Schedule, Schema, Scope, Stream, SubscriptionRef } from "effect"
import { Query } from "@adeptus/core"
import { Loads, Store } from "@adeptus/core/advanced"
import type { RefreshStatus } from "@adeptus/core/web"
import { Decision, Due, LineNotice, Message, Notice, readPrompt, Result, Resumes, Stopped, Unready, Asked } from "./prompt"
import { Answered, answeredOf, Called, calledOf, Step } from "./step"
import { Actions, Ask, Check, defaultEffort, Effort, Jobs, Merged, MissingThread, Mode, Model, OpenThread, Out, pageArgs, Plans, PlanStep, Pulses, StoppedBy, Thread, Workspace, type Act, type FileChange, type Versions } from "./threads"

/** What a turn was asked to run with. A log written before turns had a choice reads as the
 * plan mode and default model it ran with. */
export const Choice = {
  mode: Mode.pipe(Schema.withDecodingDefaultKey(Effect.succeed("plan" as const))),
  model: Model.pipe(Schema.withDecodingDefaultKey(Effect.succeed("default" as const))),
  effort: Effort.pipe(Schema.withDecodingDefaultKey(Effect.succeed(defaultEffort))),
}
export interface Choice {
  readonly mode: Mode
  readonly model: Model
  readonly effort: Effort
}
/** When what a person writes to an agent at work is read: `cut` ends its step for it, `now` is at its next step, `after` its
 * turn, or, for one about a helper, once that is `done` with its work. */
export const When = Schema.Literals(["cut", "now", "after", "done"])
export type When = typeof When.Type

const kept = Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("")))

/** What became of a turn's work. */
const Landed = Schema.TaggedStruct("landed", { ok: Schema.Boolean, commit: Schema.optional(Schema.String), /** Where the target branch was before. */ base: Schema.optional(Schema.String), reason: Schema.optional(Schema.String), checks: Schema.optional(Schema.Array(Check)) })
export type Landed = typeof Landed.Type

/** What a turn reports, in order, from either agent's output. */
export const TurnEvent = Schema.Union([
  // What the user asked, and how; each turn of a thread starts with one.
  Schema.TaggedStruct("prompt", {
    text: Schema.String,
    forwarded: Schema.optional(Schema.Boolean),
    // The thread whose agent asked for this turn, which gets its result. On a thread's first
    // turn, it is the thread that created this one.
    parent: Schema.optional(Schema.String),
    // The turns of other threads whose results this prompt carries. Being listed here is what
    // marks a result as delivered.
    results: Schema.optional(Schema.Array(Result)),
    // The helpers whose health this prompt tells their commander about. Being listed here is what
    // marks that as told.
    notices: Schema.optional(Schema.Array(Notice)),
    // The helpers that the person stopped, which this prompt tells their commander. Being listed here
    // is what marks that as told.
    stops: Schema.optional(Schema.Array(Stopped)),
    // The messages from other threads that `text` carries to the agent.
    from: Schema.optional(Schema.Array(Message)),
    // What the person decided about a command that was held back, which this prompt passes on.
    decision: Schema.optional(Decision),
    // The message in the thread's queue that this turn answers.
    queued: Schema.optional(Schema.String),
    // The helper that the person's message is about.
    about: Schema.optional(Schema.String),
    // True when the turn runs in the thread's own worktree. A build turn there that ends well
    // isn't over until `landed` says what became of its work.
    worktree: Schema.optional(Schema.Boolean),
    // Set when the server started this turn only to say why the conversation can't be merged yet.
    unready: Schema.optional(Unready),
    // On the first turn of a thread: the branch of the conversation that it leads or helps. The person merges
    // that branch as a whole. Without one, the thread is from before conversations had a branch, and stays so.
    conversation: Schema.optional(Schema.String),
    // True for a turn of a helper that needs the files of its conversation's worktree to stay still. It waits in line
    // until `begun`.
    lined: Schema.optional(Schema.Boolean),
    // Set when the server started this turn only to say that the line waits: for the helper `thread`, and why.
    line: Schema.optional(LineNotice),
    // The jobs that this prompt tells their commander to start. Being listed here is what marks that as told, for
    // this work. It can come with results.
    due: Schema.optional(Due),
    // On the first turn of a thread that leads a conversation: the jobs before the merge count from its start. In one from
    // before that, they count once a builder starts that is newer.
    gated: Schema.optional(Schema.Boolean),
    // Set when this turn goes on with one that was cut off because its plan ran out, on `model` if the person picked another, or
    // by a restart of the server.
    resumes: Schema.optional(Resumes),
    // True when the person knows that the plan of its model ran out, and wants it tried all the same.
    anyway: Schema.optional(Schema.Boolean),
    ...Choice,
    // Left out by logs written before turns recorded an effort: what they ran at isn't known.
    effort: Schema.optional(Effort),
  }),
  Schema.TaggedStruct("start", {
    provider: Schema.Literals(["claude", "codex"]).pipe(Schema.withDecodingDefaultKey(Effect.succeed("claude" as const))),
    model: Schema.String,
    session: Schema.String,
  }),
  Schema.TaggedStruct("text-start", {}),
  Schema.TaggedStruct("text", { text: Schema.String }),
  // A tool call's full input and result, which the step inspector shows. Logs written before
  // they were kept read as empty.
  // `used` is how many tokens of its context the agent had used by then, and `limit` how many it can.
  // A page gets `called` and `answered` in place of the texts, which can be long. No log has them.
  Schema.TaggedStruct("tool", { id: Schema.String, name: Schema.String, detail: Schema.String, input: kept, called: Schema.optional(Called), used: Schema.optional(Schema.Finite), limit: Schema.optional(Schema.Finite) }),
  Schema.TaggedStruct("tool-done", { id: Schema.String, ok: Schema.Boolean, output: kept, answered: Schema.optional(Answered) }),
  // The agent has answered, but stays for the commands it left running in the background. It
  // continues with another `start` when one ends.
  Schema.TaggedStruct("waiting", { tasks: Schema.Finite }),
  // What the turn has used so far, each time that grows, so that one cut short keeps it. Each replaces
  // the one before, and the numbers of `done` replace them all: never add two of them. `tokens` is
  // everything the model read and wrote, and `cached` the part of it that came from the cache.
  Schema.TaggedStruct("spent", { tokens: Schema.Finite, cached: Schema.optional(Schema.Finite) }),
  Schema.TaggedStruct("done", {
    ok: Schema.Boolean,
    // How many background commands were stopped with the turn, because they ran for too long.
    left: Schema.optional(Schema.Finite),
    ms: Schema.Finite,
    turns: Schema.optional(Schema.Finite),
    // As in `spent`, for the whole turn. Older logs don't have `cached`, or leave out what subagents used.
    tokens: Schema.optional(Schema.Finite),
    cached: Schema.optional(Schema.Finite),
    cost: Schema.optional(Schema.Finite),
    // How many tokens the model's context can hold.
    limit: Schema.optional(Schema.Finite),
  }),
  // `limit` when its plan ran out. Such a turn is no fail of the agent's.
  Schema.TaggedStruct("failed", { reason: Schema.String, limit: Schema.optional(Out) }),
  // The commander knows that the plan for this turn ran out, so it isn't told again.
  Schema.TaggedStruct("out", {}),
  // Whether the work of the turn that just ended was merged, as which commit, or why not. Without
  // a commit there was nothing to merge.
  Landed,
  // The turn has the conversation's worktree to itself from here on, with the branch at `head`.
  Schema.TaggedStruct("begun", { head: Schema.String }),
  // What that turn left there. Its commits are those after `from`, up to `to`. Of a job that only reads and runs, also
  // the files it changed, and what else it moved.
  Schema.TaggedStruct("worked", { from: Schema.String, to: Schema.String, files: Schema.optional(Schema.Array(Schema.String)), moved: Schema.optional(Schema.String) }),
  // The commander set the helper's work aside: `commit` takes back all it had committed until then.
  Schema.TaggedStruct("aside", { commit: Schema.optional(Schema.String) }),
  // What a job that only reads and runs found: a pass or a fail, and in a sentence or two why. `head` is the commit that
  // it looked at. The newest of a turn counts.
  Schema.TaggedStruct("verdict", { ok: Schema.Boolean, text: Schema.String, head: Schema.String }),
  // The rest is only in the log of a thread that leads a conversation with a branch of its own. First, what the
  // checks said of it once its crew was done: on which commit of the branch, which has all of the main branch
  // up to `main`. Each that failed is a try.
  Schema.TaggedStruct("checked", { ok: Schema.Boolean, head: Schema.String, main: Schema.String, reason: Schema.optional(Schema.String), checks: Schema.optional(Schema.Array(Check)) }),
  // The person's merge of it into the main branch: asked for, about to move that branch to `commit`, done, or
  // refused. After a restart, only git knows what became of one that had started.
  Schema.TaggedStruct("merge", {
    state: Schema.Literals(["asked", "started", "done", "refused"]), head: Schema.String, main: Schema.String,
    commit: Schema.optional(Schema.String), reason: Schema.optional(Schema.String),
    added: Schema.optional(Schema.Finite), removed: Schema.optional(Schema.Finite), packages: Schema.optional(Schema.Boolean),
  }),
  // The person put it away, or took it back.
  Schema.TaggedStruct("away", { away: Schema.Boolean }),
  // The person closed the thread's tab, or it is back because they opened the thread. `at` is when, by the clock.
  Schema.TaggedStruct("closed", { closed: Schema.Boolean, at: Schema.Finite }),
  // The thread's new name. It belongs to the thread, not a turn, so turns skip it.
  Schema.TaggedStruct("title", { text: Schema.String }),
  // A thread this one's agent created.
  Schema.TaggedStruct("child", { thread: Schema.String }),
  // A question for the user, which the inbox shows.
  // `job` is one that failed too often, if that led to it: turning that job off takes the question back.
  // `waits` are the helpers that waited for a plan that ran out, if the question is about that.
  Schema.TaggedStruct("ask", { ...Ask.fields, job: Schema.optional(Schema.String), waits: Schema.optional(Schema.Array(Schema.String)) }),
  // The server took that question back: the plan is back, so there is nothing left to decide.
  Schema.TaggedStruct("unasked", {}),
  // What a commander sent to a helper from the person's message about it. The helper's log has it only
  // once it is read, which a Stop or a restart can prevent. `of` are the messages that it put in other words. Older logs
  // don't have it.
  // With `direct`, the server gave it the person's message of that ID itself, to be read at once.
  Schema.TaggedStruct("passed", { direct: Schema.optional(Schema.String), thread: Schema.String, turn: Schema.Finite, at: Schema.Finite, text: Schema.String, of: Schema.optional(Schema.Array(Schema.Struct({ turn: Schema.Finite, id: Schema.optional(Schema.String) }))) }),
  // A commander's plan, each time it sets it, and its report for the person. A step is based on others,
  // by their numbers from 1.
  Schema.TaggedStruct("plan", { steps: Schema.Array(PlanStep) }),
  Schema.TaggedStruct("report", { text: Schema.String }),
  // The jobs of the conversation's crew, each time they are set: all of them, as they are from then on.
  Schema.TaggedStruct("crew", { jobs: Jobs, decided: Schema.optional(Schema.Literal(true)) }),
  // A helper marked goal `goal`, counted from 1, as done, or its commander undid that.
  Schema.TaggedStruct("goal", { goal: Schema.Finite, done: Schema.Boolean }),
  // The agent asked `thread` something, and can't go on without the answer. `at` is that message's time.
  // That thread's log has the message only once it reads it.
  Schema.TaggedStruct("asked", { thread: Schema.String, at: Schema.Finite, text: Schema.optional(Schema.String) }),
  // The thread was stopped, whatever it did then: by the person, with its crew or by its commander. It
  // stays so until its next prompt. A turn that ran also ends with `failed` or `landed`.
  Schema.TaggedStruct("halted", { by: StoppedBy }),
  // What the person wrote while the thread worked. The agent gets it at its next step, and `read` says that it did.
  // Otherwise it becomes a turn of its own once this one ends. With `after`, it waits for that anyway. With `done`, it waits
  // until the helper that it is about is done with its work. With `cut`, the agent's step is ended for it.
  Schema.TaggedStruct("queued", { id: Schema.String, text: Schema.String, about: Schema.optional(Schema.String), cut: Schema.optional(Schema.Boolean), after: Schema.optional(Schema.Boolean), done: Schema.optional(Schema.Boolean), ...Choice }),
  // The agent read the message `id` of that queue in the middle of its turn, and goes on with both.
  Schema.TaggedStruct("read", { id: Schema.String, text: Schema.String, about: Schema.optional(Schema.String) }),
  // The person had the agent read the message `id` at once, so its step was ended: the calls `steps`, of which `what` says
  // the first, `after` that many seconds. The turn goes on with the message, so this is neither a stop nor a failure.
  Schema.TaggedStruct("cut", { id: Schema.String, steps: Schema.Array(Schema.String), what: Schema.optional(Schema.String), after: Schema.optional(Schema.Finite) }),
  // What its commander wrote to a helper that was busy. It reads it at its next step, or as its next turn, also after a
  // restart. `hops` is how many messages between threads led to it.
  Schema.TaggedStruct("posted", { id: Schema.String, from: Message, hops: Schema.Finite, mode: Choice.mode }),
  // A helper read what its commander wrote, in the same way.
  Schema.TaggedStruct("heard", { id: Schema.String, from: Message }),
])
export type TurnEvent = typeof TurnEvent.Type

export const backgroundCommands = (count: number) => `${count} background ${count === 1 ? "command" : "commands"}`
export const tags = ["prompt", "start", "text-start", "text", "tool", "tool-done", "waiting", "done", "failed", "landed", "title", "child", "ask", "passed", "queued", "read", "cut", "posted", "heard", "plan", "report", "goal", "asked", "halted", "spent", "checked", "merge", "away", "closed", "crew", "begun", "worked", "aside", "verdict", "out", "unasked"] as const

/** One event of a turn's log with when it happened, in seconds since the turn started. It is
 * the `data` of each server-sent event, whose name is the event's `_tag`. */
export const Entry = Schema.Struct({ at: Schema.Finite, began: Schema.optional(Schema.Finite), event: TurnEvent })
export type Entry = typeof Entry.Type
export const wire = Schema.fromJsonString(Entry)

export const eventsPath = (id: string, after = 0) =>
  "/api/turns/" + encodeURIComponent(id) + "/events" + (after > 0 ? "?after=" + after : "")

/** `entry` as a page gets it: with what it shows of a tool's input and result, without the texts. */
export const shortened = (entry: Entry): Entry => ({ ...entry, event: Match.value(entry.event).pipe(
  Match.tag("tool", (event) => ({ ...event, detail: "", input: "", called: calledOf(event) })),
  Match.tag("tool-done", (event) => ({ ...event, output: "", answered: answeredOf(event.output) })),
  Match.orElse((event) => event),
) })

export const Status = Schema.Union([
  Schema.TaggedStruct("Connecting", {}),
  Schema.TaggedStruct("Running", { model: Schema.String, waiting: Schema.optional(Schema.Finite) }),
  Schema.TaggedStruct("Done", {
    ok: Schema.Boolean, left: Schema.optional(Schema.Finite), ms: Schema.Finite, turns: Schema.optional(Schema.Finite),
    tokens: Schema.optional(Schema.Finite), cached: Schema.optional(Schema.Finite), cost: Schema.optional(Schema.Finite),
  }),
  Schema.TaggedStruct("Failed", { reason: Schema.String, limit: Schema.optional(Out) }),
])
export type Status = typeof Status.Type

const decode = Schema.decodeUnknownOption(wire)
/** Whether a turn ends with this entry. */
export const terminal = (entry: Entry) => entry.event._tag === "done" || entry.event._tag === "failed"

// EventSource resumes a dropped connection itself, but stops permanently on an HTTP error.
const backoff = Schedule.min([Schedule.exponential("500 millis"), Schedule.spaced("15 seconds")])
/** The event by which the server says on each stream that it is there, first at once. It has no ID, so a browser that
 * connects again still asks for what follows the last real event. An older page doesn't listen for it. */
export const alive = "alive"
/** How often it says so, in milliseconds. */
export const aliveEvery = 15_000
/** For how long nothing may be heard: two signs can be missed, and the page be busy for a while. */
const silence = 2 * aliveEvery + 5000

/** Opens a stream of the server for as long as the scope lasts. `closed` hears once that it is over: the browser gave
 * it up, or it died without being closed. */
const connect = (path: string, closed: (why: "closed" | "silent") => void) => Effect.gen(function* () {
  const clock = yield* Clock.Clock
  const now = () => clock.currentTimeMillisUnsafe()
  const source = yield* Effect.acquireRelease(Effect.sync(() => new EventSource(path)), (source) => Effect.sync(() => source.close()))
  const news = yield* Queue.sliding<"sign" | "look">(1)
  let tried = now()
  /** When this connection gave its last sign. An older server gives none, so nothing tells whether it is there. */
  let heard: number | undefined
  const since = () => source.readyState === 0 ? tried : heard
  const silentFor = (millis: number) => now() - (since() ?? now()) >= millis
  source.onerror = () => {
    if (source.readyState === EventSource.CLOSED) return closed("closed")
    // The browser connects again by itself.
    tried = now()
    heard = undefined
    Queue.offerUnsafe(news, "sign")
  }
  source.addEventListener(alive, () => {
    heard = now()
    Queue.offerUnsafe(news, "sign")
  })
  // Timers stand still while a phone sleeps, so the page looks when it is back. One sign too few is enough then.
  const look = () => { if (globalThis.document?.visibilityState !== "hidden") Queue.offerUnsafe(news, "look") }
  yield* Effect.acquireRelease(Effect.sync(() => {
    const left = new AbortController()
    globalThis.document?.addEventListener("visibilitychange", look, { signal: left.signal })
    globalThis.window?.addEventListener("online", look, { signal: left.signal })
    return left
  }), (left) => Effect.sync(() => left.abort()))
  yield* Effect.gen(function* () {
    while (true) {
      const from = since()
      const next = yield* from === undefined ? Effect.asSome(Queue.take(news)) : Effect.timeoutOption(Queue.take(news), Math.max(0, from + silence - now()))
      const most = Option.contains(next, "look") ? aliveEvery + 5000 : silence
      if (!silentFor(most)) continue
      // A page that was busy or asleep first hears what came meanwhile.
      yield* Effect.sleep("1 second")
      if (silentFor(most)) return closed("silent")
    }
  }).pipe(Effect.forkScoped)
  return source
})

/** Thread `id`'s log after its first `after` entries, until `turns` more turns have ended. */
const entries = (id: string, turns: number, after: number) =>
  Stream.callback<Entry, string>(
    Effect.fnUntraced(function* (queue) {
      const fail = (reason: string) => Queue.failCauseUnsafe(queue, Cause.fail(reason))
      const source = yield* connect(eventsPath(id, after), fail)
      let ended = 0
      const receive = (message: Event) => {
        const entry = message instanceof MessageEvent ? decode(message.data) : Option.none()
        if (Option.isNone(entry) || entry.value.event._tag !== message.type) {
          return fail("The server sent an unreadable event.")
        }
        Queue.offerUnsafe(queue, entry.value)
        if (terminal(entry.value) && ++ended >= turns) Queue.endUnsafe(queue)
      }
      for (const tag of tags) source.addEventListener(tag, receive)
      source.addEventListener("effect/http-api/stream/failure", () => fail("The server could not read this turn."))
    }),
  )

/** What a turn is as its log says so far, or was in the end. */
const turnFields = {
  began: Schema.optional(Schema.Finite),
  asked: Asked,
  mode: Mode,
  /** The effort it was asked to run at, if its log says. */
  effort: Schema.optional(Effort),
  status: Status,
  steps: Schema.Array(Step),
  reply: Schema.Array(Schema.String),
  /** What the agent read in the middle of it, and how many steps and parts of the reply came before. The person wrote it, or
   * else the thread that `from` names. */
  said: Schema.Array(Schema.Struct({ id: Schema.String, text: Schema.String, about: Schema.optional(Schema.String), from: Schema.optional(Message), steps: Schema.Finite, parts: Schema.Finite, at: Schema.Finite })),
  /** The model the CLI reported, once it has. */
  model: Schema.String,
  /** Seconds since the turn started, as of its latest step or its end. */
  elapsed: Schema.Finite,
  landed: Schema.optional(Landed),
}
/** A turn that has ended, kept as it was last drawn. */
export const Exchange = Schema.Struct(turnFields)
export type Exchange = typeof Exchange.Type

/** What the first `seen` entries of a thread's log come to: its newest turn, and `history` before it. The page
 * loads one, and each entry that follows makes the next. */
export const Reading = Schema.Struct({
  id: Schema.String,
  seen: Schema.Finite,
  /** How many turns have ended. */
  ended: Schema.Finite,
  history: Schema.Array(Exchange),
  ...turnFields,
  /** What the newest turn was asked, as the agent got it. Empty before the first one. */
  prompt: Schema.String,
  /** How many parts of the reply came before the newest step. */
  partsAtTool: Schema.Finite,
  /** The newest turn's session with Claude, and what each session had cost by its last turn. */
  session: Schema.optional(Schema.String),
  costs: Schema.Record(Schema.String, Schema.Finite),
  /** How many seconds the newest turn waited in the line before it began. That isn't work, so its times start after it. */
  waited: Schema.Finite,
})
export type Reading = typeof Reading.Type

const newTurn = {
  began: undefined, asked: { _tag: "Words", text: "" }, mode: "plan", effort: undefined, status: { _tag: "Connecting" },
  steps: [], reply: [], said: [], model: "", elapsed: 0, landed: undefined, prompt: "", partsAtTool: 0, session: undefined, waited: 0,
} satisfies Partial<Reading>
/** Thread `id` before its log is read. */
export const unread = (id: string): Reading => ({ id, seen: 0, ended: 0, history: [], costs: {}, ...newTurn })

/** `was` after one more entry of its log. What the entry says nothing about stays the same object, so only the
 * parts of the page that show the rest are drawn again. */
export const readOn = (was: Reading, { at: written, event, began }: Entry): Reading => {
  const at = written - was.waited
  const now = { ...was, seen: was.seen + 1 }
  // A tool still running when the turn ends never reports back: it ends with the turn.
  const over = (state: Step["state"], status: Status): Reading => ({
    ...now, status, elapsed: at, ended: was.ended + 1,
    steps: was.steps.map((step) => (step.state === "running" ? { ...step, state, ended: at } : step)),
  })
  // What the agent wrote before stays above it, so no later step takes that as its caption.
  const heard = (message: Pick<Reading["said"][number], "id" | "text" | "about" | "from">): Reading =>
    ({ ...now, elapsed: at, partsAtTool: was.reply.length, said: [...was.said, { ...message, steps: was.steps.length, parts: was.reply.length, at }] })
  return Match.value(event).pipe(
    Match.withReturnType<Reading>(),
    Match.tags({
      prompt: (event) => {
        const { asked, mode, effort, status, steps, reply, said, model, elapsed, landed } = was
        return {
          ...now, ...newTurn, began, asked: readPrompt(event), prompt: event.text, mode: event.mode, effort: event.effort, model: event.model === "default" ? "" : event.model,
          history: was.prompt ? [...was.history, { began: was.began, asked, mode, effort, status, steps, reply, said, model, elapsed, landed }] : was.history,
        }
      },
      read: ({ id, text, about }) => heard({ id, text, about }),
      heard: ({ id, from }) => heard({ id, text: from.text, from }),
      begun: () => ({ ...now, waited: written, began: was.began === undefined ? undefined : was.began + written * 1000 }),
      start: (event) => ({ ...now, session: event.provider === "claude" ? event.session : undefined, model: event.model, status: { _tag: "Running", model: event.model } }),
      "text-start": () => ({ ...now, reply: [...was.reply, ""] }),
      text: ({ text }) => ({ ...now, reply: [...was.reply.slice(0, -1), (was.reply.at(-1) ?? "") + text] }),
      // Only steps move the trace's clock, so a token of the reply never redraws it.
      tool: (event) => {
        const narration = was.reply.slice(was.partsAtTool).join(" ").trim()
        // The first words after a message that it read are its answer to that.
        const answers = was.said.at(-1)?.parts === was.partsAtTool
        const caption = !answers && was.steps.length && narration.length < 80 && narration ? narration : undefined
        // Its answer stands above all of the steps since that message, so the step keeps what was said right before it.
        const spoken = was.said.length && narration ? was.reply.slice(was.partsAtTool).join("\n\n").trim() : undefined
        return {
          ...now, elapsed: at,
          ...(caption ? { reply: was.reply.slice(0, was.partsAtTool) } : { partsAtTool: was.reply.length }),
          steps: [...was.steps, { id: event.id, name: event.name, ...(event.called ?? calledOf(event)), at, state: "running", caption: caption ?? spoken }],
        }
      },
      "tool-done": (event) => ({ ...now, elapsed: at, steps: was.steps.map((step) => step.id === event.id ? { ...step, state: event.ok ? "done" : "failed", ended: at, answered: event.answered ?? answeredOf(event.output) } : step) }),
      // The turn goes on, so what was cut neither failed nor ended with it.
      cut: (event) => ({ ...now, elapsed: at, steps: was.steps.map((step) => event.steps.includes(step.id) && step.state === "running" ? { ...step, state: "cut", ended: at } : step) }),
      waiting: ({ tasks }) => ({ ...now, status: { _tag: "Running", model: was.model, waiting: tasks } }),
      done: ({ _tag, limit: _limit, cost: total, ...result }) => {
        // Claude reports cumulative API-equivalent cost, including on replay of old logs.
        const previous = was.session ? was.costs[was.session] ?? 0 : 0
        const cost = total === undefined || total < previous ? total : total - previous
        return { ...over(result.ok ? "done" : "failed", { _tag: "Done", ...result, cost }), ...(was.session && total !== undefined && { costs: { ...was.costs, [was.session]: total } }) }
      },
      failed: ({ reason, limit }) => over("failed", { _tag: "Failed", reason, limit }),
      landed: (landed) => ({ ...now, landed }),
    }),
    // The page reads the rest from its queries.
    Match.orElse(() => now),
  )
}

/** What of a reading the page draws. */
const drawn = ["history", "began", "asked", "prompt", "mode", "effort", "status", "steps", "reply", "said", "model", "elapsed"] as const
/** One thread in a pane. Its newest turn's parts are each their own ref, so a token redraws only the reply;
 * earlier turns sit in `history` and are drawn once. */
export type TurnState = { readonly [K in (typeof drawn)[number]]: SubscriptionRef.SubscriptionRef<Reading[K]> } & {
  readonly reading: () => Reading
  /** Applies one entry of the log. */
  readonly apply: (entry: Entry) => Effect.Effect<void>
}

const makeState = (first: Reading): TurnState => {
  let reading = first
  const ref = <K extends (typeof drawn)[number]>(key: K) => Effect.runSync(SubscriptionRef.make(first[key]))
  const refs = {
    history: ref("history"), began: ref("began"), asked: ref("asked"), prompt: ref("prompt"), mode: ref("mode"), effort: ref("effort"),
    status: ref("status"), steps: ref("steps"), reply: ref("reply"), said: ref("said"), model: ref("model"), elapsed: ref("elapsed"),
  }
  return {
    ...refs,
    reading: () => reading,
    apply: (entry) => Effect.suspend(() => {
      const was = reading
      reading = readOn(was, entry)
      const set = <K extends (typeof drawn)[number]>(key: K) => reading[key] === was[key] ? Effect.void
        : SubscriptionRef.set(refs[key] as unknown as SubscriptionRef.SubscriptionRef<Reading[K]>, reading[key])
      return Effect.forEach(drawn, set, { discard: true })
    }),
  }
}

/** What a pane reads. Each thread that it draws has its own state, which starts from the log that came with the
 * page. So the first drawing of a thread has all of it, also on the server, and never a part of another's. */
export interface TurnReader {
  /** The thread that `log` is of, as far as it is known here. Without a log, nothing. */
  readonly of: (log: Reading | null | undefined) => TurnState
  /** Reads on in thread `id`, which has `turns` turns, after what is drawn of it, until all of them have ended. */
  readonly watch: (id: string, turns: number) => Effect.Effect<void>
  /** Stop the reader if the thread it was showing disappeared. */
  readonly missing: (id: string) => Effect.Effect<boolean>
  /** Stops the reader once its pane is closed. What it has of the thread gets old from then on. */
  readonly leave: Effect.Effect<void>
}

/** The conversations that the panes read on in, by thread. The browser has one for the whole app, since a page that
 * loads asks what the panes of the page before have. The server gives each request an empty one: nothing watches there. */
export class Held extends Context.Service<Held, Map<string, TurnState>>()("harness/Held") {
  static readonly layer = Layer.sync(Held, () => new Map<string, TurnState>())
}

// Given with the page's `provides`: leaving the page closes the scope, which stops reading
// and closes the connection. The turn itself runs on the server until it ends or is stopped.
const makeTurn: Effect.Effect<TurnReader, never, Held | Scope.Scope> = Effect.gen(function* () {
  const held = yield* Held
  const states = new Map<string, TurnState>()
  const nothing = makeState(unread(""))
  const reading = yield* FiberHandle.make()
  let watched: string | undefined
  // When the panes swap their threads, the other one can hold it by now.
  const letGo = Effect.sync(() => { if (watched !== undefined && held.get(watched) === states.get(watched)) held.delete(watched) })
  yield* Effect.addFinalizer(() => letGo)

  const of: TurnReader["of"] = (log) => {
    if (!log) return nothing
    const known = states.get(log.id)
    // The one on screen reads on by itself.
    if (known && (watched === log.id || known.reading().seen >= log.seen)) return known
    const state = makeState(log)
    states.set(log.id, state)
    return state
  }

  // Only log entries advance the cursor. A failed connection never counts as a completed turn.
  const resume = (id: string, turns: number, state: TurnState) => FiberHandle.run(reading,
    Effect.suspend(() => Stream.runForEach(entries(id, turns - state.reading().ended, state.reading().seen), state.apply)).pipe(
      // However often: the network can be away for long, and each try has its time.
      Effect.retry({ while: (reason) => reason === "silent" }),
      Effect.retry({ schedule: backoff, times: 5, while: (reason) => reason === "closed" }),
      Effect.catch((reason) => SubscriptionRef.set(state.status, {
        _tag: "Failed", reason: reason === "closed" ? "Could not reconnect to this turn. Reload to try again." : reason,
      })),
    ),
  )

  const watch = (id: string, turns: number) => Effect.gen(function* () {
    const state = states.get(id) ?? of(unread(id))
    if (watched !== id) {
      // Stop reading the previous one first, so none of its events land in this one.
      yield* FiberHandle.clear(reading)
      yield* letGo
      held.set(id, state)
      for (const other of states.keys()) if (other !== id) states.delete(other)
      watched = id
    }
    if (state.reading().ended < turns) yield* resume(id, turns, state)
  })

  const missing = (id: string) => watched === id ? Effect.as(FiberHandle.clear(reading), true) : Effect.succeed(false)

  const leave = Effect.gen(function* () {
    yield* FiberHandle.clear(reading)
    yield* letGo
    watched = undefined
  })

  return { of, watch, missing, leave }
})

export class Turn extends Context.Service<Turn, TurnReader>()("harness/Turn") {
  static readonly layer = Layer.effect(Turn, makeTurn)
}

/** The thread opened beside the page's own, at `?with=`: a second, separate reader. */
export class SideTurn extends Context.Service<SideTurn, TurnReader>()("harness/SideTurn") {
  static readonly layer = Layer.effect(SideTurn, makeTurn)
}

/** The conversation of thread `id` so far, or null without such a thread. It can be megabytes, so a page asks for it
 * only when it opens the thread: from then on the pane reads on by itself. The feed expires it with its thread. Its time
 * is for what a running turn adds, which the feed doesn't tell. A page is as fresh as what it was made from, so
 * with 0 each link within the page, such as a step's, would read all of it again. */
export class Log extends Query.Service<Log>()("harness/Log", {
  args: { id: Schema.String },
  staleTime: "1 second",
  success: Schema.NullOr(Reading),
  error: Query.TransportError,
}) {}
export const logEndpoint = Query.endpoint(Log, { path: "/_data/log" })

/** What call `step`, of thread `id` or the one beside, was given and answered. That doesn't change once it is `over`, so
 * only one that still ran is read again. */
export class CallTexts extends Query.Service<CallTexts>()("harness/CallTexts", {
  args: { ...pageArgs, step: Schema.String },
  staleTime: "1 hour",
  success: Schema.NullOr(Schema.Struct({ detail: Schema.String, input: Schema.String, output: Schema.optional(Schema.String), over: Schema.Boolean })),
  error: Query.TransportError,
}) {}
export const callTextsEndpoint = Query.endpoint(CallTexts, { path: "/_data/call" })

/** An open thread with its log so far. */
export const ReadThread = Schema.Struct({ ...OpenThread.fields, log: Schema.NullOr(Reading) })
export type ReadThread = typeof ReadThread.Type
const panes = { ...MissingThread.fields, beside: Schema.NullOr(ReadThread), texts: CallTexts.definition.success }
/** What a pane has of thread `id`, or else what the server has. */
const logOf = (id: string) => Effect.flatMap(Held, (held) => Option.match(Option.fromUndefinedOr(held.get(id)), {
  onNone: () => Log.get({ id }),
  onSome: (state) => Effect.succeed(state.reading()),
}))

/** All that a thread's page shows: its thread and the one beside, each with its conversation, and the step that is open. */
export const Opened = Query.define("harness/Opened", {
  args: { ...pageArgs, step: Schema.optional(Schema.String) },
  // As short as a conversation's, since it can be made from what a pane had when it was left.
  staleTime: "1 second",
  // Otherwise a conversation would open at an old end, and then move.
  whenStale: "wait",
  success: Schema.Union([Schema.Struct({ ...panes, ...ReadThread.fields }), Schema.Struct(panes)]),
  error: Query.TransportError,
  fetch: ({ step, ...page }) => Effect.all([
    Thread.get(page), logOf(page.id), page.with === undefined || page.with === page.id ? Effect.succeed(null) : logOf(page.with),
    step === undefined ? Effect.succeed(null) : CallTexts.get({ ...page, step }),
  ], { concurrency: "unbounded" }).pipe(
    Effect.map(([thread, own, log, texts]) => {
      const beside = thread.beside && { ...thread.beside, log }
      return thread.id === null ? { ...thread, beside, texts } : { ...thread, beside, texts, log: own }
    }),
    Effect.catchTag("InvalidQueryArgs", Effect.die)),
})

/** Which of a thread page's two panes a component draws. */
export type Pane = "main" | "side"

/** The server's change feed, `/api/events`: what each event says changed. */
export const feeds = ["threads", "tree", "accounts", "places"] as const
type Feed = (typeof feeds)[number]
export const pulsesWire = Schema.fromJsonString(Pulses)
const decodePulses = Schema.decodeUnknownOption(pulsesWire)

// Each time a turn starts or ends, or the working tree changes, whichever page is open. The
// browser reconnects on its own after a dropped connection; the server sends each count first,
// so a change missed while disconnected is still noticed.
const serverChanges = (initial: Versions) => {
  // Only skip the first matching counts. A restart can reset both counters to zero.
  const pending = new Set(feeds)
  return Stream.callback<Feed | "lost" | "back" | Pulses, "closed">(
    Effect.fnUntraced(function* (queue) {
      const source = yield* connect("/api/events", () => {
        Queue.offerUnsafe(queue, "lost")
        Queue.failCauseUnsafe(queue, Cause.fail("closed" as const))
      })
      // Also while the browser connects again by itself.
      source.addEventListener("error", () => Queue.offerUnsafe(queue, "lost"))
      for (const feed of feeds) source.addEventListener(feed, (message) => {
        const known = pending.delete(feed) && message instanceof MessageEvent && message.data === String(initial[feed])
        if (!known) Queue.offerUnsafe(queue, feed)
        // Each connection starts with the counts. Only once the threads are read again is it known what
        // still works after a restart.
        if (feed === "threads") Queue.offerUnsafe(queue, "back")
      })
      source.addEventListener("pulses", (message) => Option.map(message instanceof MessageEvent ? decodePulses(message.data) : Option.none(),
        (pulses) => Queue.offerUnsafe(queue, pulses)))
    }),
  ).pipe(Stream.retry(backoff))
}

/** Loads again what is on screen but could not be refreshed, until it works. The feed says only once
 * that something changed, so without this a thread deleted during an outage would stay on screen. */
const retryRefreshes = (refresh: SubscriptionRef.SubscriptionRef<RefreshStatus>, workspace: Effect.Effect<void>, thread: Effect.Effect<void>) =>
  SubscriptionRef.changes(refresh).pipe(
    Stream.debounce("2 seconds"),
    Stream.runForEach((status) => status._tag === "Idle" ? Effect.void : Effect.forEach(status.failures, ({ key }) =>
      Match.value(key).pipe(
        Match.when((key) => key === Workspace.keyOf({}), () => workspace),
        Match.when((key) => key === Plans.keyOf({}), () => Effect.ignore(Plans.invalidate({}))),
        Match.orElse(() => thread),
      ), { discard: true })),
  )

/** How long the shell rests after it read edited files. While an agent works, files change several times a second,
 * and each read has the whole thread list. */
const editsRest = "2 seconds"

/** How long a load may take before it is taken to hang and is started again, in milliseconds: first, and at most. */
const patience = { first: 10_000, most: 120_000 }

// ADEPTUS-WORKAROUND: invalidate ends the load that already runs and starts another. While changes come faster than a
// load takes, none ever finishes, and the page shows none of them. The `refresh` of Adeptus 0.8.0 lets that load end, but
// waits for ever behind one that hangs, so this stays until it has a time limit.
/** Answers how to `ask` for `query` again, which `invalidate` does. What is asked for during a load is loaded once more
 * after it, so each load is finished and the last change is always read. One that hangs is started again, also when
 * nothing else changes. Each try may take twice as long as the one before, so a slow server gets to answer. After an
 * outage, `renew` asks without waiting for what still runs from before: that load won't be answered any more. */
const paced = Effect.fnUntraced(function* <R>(query: { readonly definition: { readonly name: string } }, invalidate: Effect.Effect<void, never, R>) {
  const asked = yield* Queue.sliding<void>(1)
  const renewed = yield* Queue.sliding<void>(1)
  const loads = yield* Loads.Loads
  const expired = yield* (yield* Store.fromPorts).expirations
  const ended = (key: Store.DataKey): Effect.Effect<void> => Effect.flatMap(loads.current().inFlight(key), Option.match({
    onNone: () => Effect.void,
    onSome: ({ fiber }) => Effect.andThen(Fiber.await(fiber), Effect.suspend(() => ended(key))),
  }))
  // What was loaded again since the last time, whoever asked for it.
  const settled = Effect.flatMap(PubSub.takeUpTo(expired, Infinity), (batches) =>
    Effect.forEach(new Set(batches.flatMap(({ keys }) => keys).filter((key) => key.includes(query.definition.name + ":"))), (key) => ended(Store.DataKey.make(key)), { discard: true }))
  let limit = patience.first
  /** Waits for the loads that run, and tells whether they ended in time. */
  const ending = (start: Effect.Effect<void>) => Effect.suspend(() => start.pipe(Effect.andThen(settled), Effect.timeoutOption(limit),
    Effect.map((done) => Option.isSome(done) ? "ended" as const : "late" as const), Effect.raceFirst(Effect.as(Queue.take(renewed), "renewed" as const))))
  const load = Effect.gen(function* () {
    while (true) {
      yield* Queue.clear(asked)
      yield* Queue.clear(renewed)
      yield* invalidate
      const began = yield* Clock.currentTimeMillis
      // The router starts the load a moment after invalidate returns.
      const end = yield* ending(Effect.sleep("50 millis"))
      if (end === "late") limit = Math.min(limit * 2, patience.most)
      if (end === "ended") {
        // A server that needed longer gets as long the next time.
        if ((yield* Clock.currentTimeMillis) - began < patience.first) limit = patience.first
        return
      }
    }
  })
  yield* Queue.take(asked).pipe(Effect.andThen(ending(Effect.void)), Effect.andThen(load), Effect.forever, Effect.forkScoped)
  const ask = Effect.asVoid(Queue.offer(asked, undefined))
  return { ask, renew: Effect.suspend(() => {
    limit = patience.first
    return Effect.andThen(Queue.offer(renewed, undefined), ask)
  }) }
})

interface ReadActs {
  readonly id: string
  readonly now: number
  readonly acts: ReadonlyArray<Act>
}

interface ReadMerged {
  readonly thread: string
  readonly commit: string
  /** Missing when it couldn't be read. */
  readonly files?: ReadonlyArray<FileChange> | undefined
}

/** Keeps the shell's reads current: the thread list, so a turn that ends after you left its page
 * still shows it, and the Changes panel, which follows edits as Claude Code makes them. */
export class LiveFeed extends Context.Service<LiveFeed, {
  /** Starts from the versions on screen. `refresh` says which reads failed. */
  readonly watch: (versions: Versions, refresh: SubscriptionRef.SubscriptionRef<RefreshStatus>) => Effect.Effect<void>
  /** Reads the thread page again, for what the feed doesn't tell. */
  readonly readThreads: Effect.Effect<void>
  /** The same with the texts of the open step. */
  readonly readCall: Effect.Effect<void>
  /** The newest pulses of the helpers that work, by thread. Those of the others come with the threads. */
  readonly pulses: SubscriptionRef.SubscriptionRef<Pulses>
  /** Since when the server can't be heard, by this computer's clock. Nobody knows then what still works. */
  readonly lost: SubscriptionRef.SubscriptionRef<number | undefined>
  /** What the bars of one helper's pulse were: the one that someone points at. */
  readonly acts: SubscriptionRef.SubscriptionRef<ReadActs | undefined>
  readonly readActs: (id: string) => Effect.Effect<void>
  /** What the helper whose changes show has merged, with its lines. */
  readonly merged: SubscriptionRef.SubscriptionRef<ReadMerged | undefined>
  readonly readMerged: (thread: string, commit: string) => Effect.Effect<void>
}>()("harness/LiveFeed") {
  // Given with the layout's `provides`, so it lives as long as the shell. Built during server
  // rendering too, where it only waits: the layout's ref starts it in the browser. The
  // listener runs in this layer's scope, which can refresh the layout's queries.
  static readonly layer = Layer.effect(
    LiveFeed,
    Effect.gen(function* () {
      const started = yield* Deferred.make<readonly [Versions, SubscriptionRef.SubscriptionRef<RefreshStatus>]>()
      const pulses = yield* SubscriptionRef.make<Pulses>({})
      const lost = yield* SubscriptionRef.make<number | undefined>(undefined)
      const { ask: readWorkspace, renew: renewWorkspace } = yield* paced(Workspace, Effect.ignore(Workspace.invalidate({})))
      const { ask: readThreads, renew: renewThreads } = yield* paced(Opened, Effect.all([Thread.invalidateAll, Log.invalidateAll, Opened.invalidateAll], { discard: true }))
      const refreshThreads = Effect.andThen(readWorkspace, readThreads)
      // The first edit shows at once. What comes during the rest is read once after it.
      const edited = yield* Queue.sliding<void>(1)
      yield* Queue.take(edited).pipe(Effect.andThen(readWorkspace), Effect.andThen(Effect.sleep(editsRest)), Effect.forever, Effect.forkScoped)
      yield* Deferred.await(started).pipe(
        Effect.flatMap(([versions, refresh]) => Effect.all([
          retryRefreshes(refresh, readWorkspace, readThreads),
          // The shell reads threads, branch and changes in one query, so either feed reloads it.
          // A turn that starts or ends also reloads the thread page's read: a turn started from
          // another tab, or by the thread beside, changes its count, and its pane reads it live.
          Stream.runForEach(serverChanges(versions), (feed) =>
            Match.value(feed).pipe(
              // The first count after an outage comes before "back".
              Match.when("threads", () => Effect.flatMap(SubscriptionRef.get(lost), (since) => since === undefined ? refreshThreads : Effect.andThen(renewWorkspace, renewThreads))),
              Match.when("tree", () => Queue.offer(edited, undefined)),
              // New thread shows which plan is missing, and a crew which of its models that takes away.
              Match.when("accounts", () => Effect.andThen(Effect.ignore(Plans.invalidate({})), refreshThreads)),
              // A checkout went to another branch, which each thread there shows.
              Match.when("places", () => refreshThreads),
              // Each failed attempt to connect says so again. The first one counts.
              Match.when("lost", () => Effect.flatMap(Clock.currentTimeMillis, (now) => SubscriptionRef.update(lost, (since) => since ?? now))),
              Match.when("back", () => Effect.flatMap(SubscriptionRef.get(lost), (since) => since === undefined ? Effect.void : SubscriptionRef.set(lost, undefined))),
              Match.orElse((read) => SubscriptionRef.set(pulses, read)),
            ),
          ),
        ], { concurrency: "unbounded", discard: true })),
        Effect.forkScoped,
      )
      const acts = yield* SubscriptionRef.make<ReadActs | undefined>(undefined)
      const merged = yield* SubscriptionRef.make<ReadMerged | undefined>(undefined)
      const reads = yield* Effect.context<Effect.Services<ReturnType<typeof Actions.get> | ReturnType<typeof Merged.get>>>()
      return {
        pulses,
        lost,
        acts,
        // A card that can't be read stays as it is, and is read again soon.
        readActs: (id) => Actions.get({ id }).pipe(Effect.flatMap((read) => SubscriptionRef.set(acts, { id, ...read })), Effect.ignore, Effect.provideContext(reads)),
        merged,
        readMerged: (thread, commit) => Merged.get({ thread, commit }).pipe(
          Effect.match({ onSuccess: (files) => ({ thread, commit, files }), onFailure: () => ({ thread, commit }) }),
          Effect.flatMap((read) => SubscriptionRef.set(merged, read)), Effect.provideContext(reads)),
        watch: (versions, refresh) => Effect.asVoid(Deferred.succeed(started, [versions, refresh])),
        readThreads,
        readCall: Effect.andThen(CallTexts.invalidateAll.pipe(Effect.provideContext(reads)), readThreads),
      }
    }),
  )
}
