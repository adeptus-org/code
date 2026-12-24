import { Cause, Clock, Context, Deferred, Effect, Fiber, FiberHandle, Layer, Match, MutableRef, Option, PubSub, Queue, Schedule, Schema, Scope, Stream, SubscriptionRef } from "effect"
import { Query } from "@adeptus/core"
import { Loads, Store } from "@adeptus/core/advanced"
import type * as Cache from "@adeptus/core/cache"
import type { NavigationStatus, RefreshStatus } from "@adeptus/core/web"
import { Decision, Message, Notice, readPrompt, Result, Stopped, Unready, Asked } from "./prompt"
import { Actions, Ask, Check, defaultEffort, Effort, Merged, MissingThread, Mode, Model, OpenThread, Plans, PlanStep, Pulses, StoppedBy, Thread, ThreadView, Workspace, type Act, type FileChange, type Versions } from "./threads"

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
  Schema.TaggedStruct("tool", { id: Schema.String, name: Schema.String, detail: Schema.String, input: kept, used: Schema.optional(Schema.Number), limit: Schema.optional(Schema.Number) }),
  Schema.TaggedStruct("tool-done", { id: Schema.String, ok: Schema.Boolean, output: kept }),
  // The agent has answered, but stays for the commands it left running in the background. It
  // continues with another `start` when one ends.
  Schema.TaggedStruct("waiting", { tasks: Schema.Number }),
  // What the turn has used so far, each time that grows, so that one cut short keeps it. Each replaces
  // the one before, and the numbers of `done` replace them all: never add two of them. `tokens` is
  // everything the model read and wrote, and `cached` the part of it that came from the cache.
  Schema.TaggedStruct("spent", { tokens: Schema.Number, cached: Schema.optional(Schema.Number) }),
  Schema.TaggedStruct("done", {
    ok: Schema.Boolean,
    // How many background commands were stopped with the turn, because they ran for too long.
    left: Schema.optional(Schema.Number),
    ms: Schema.Number,
    turns: Schema.optional(Schema.Number),
    // As in `spent`, for the whole turn. Older logs don't have `cached`, or leave out what subagents used.
    tokens: Schema.optional(Schema.Number),
    cached: Schema.optional(Schema.Number),
    cost: Schema.optional(Schema.Number),
    // How many tokens the model's context can hold.
    limit: Schema.optional(Schema.Number),
  }),
  Schema.TaggedStruct("failed", { reason: Schema.String }),
  // Whether the work of the turn that just ended was merged, as which commit, or why not. Without
  // a commit there was nothing to merge.
  Landed,
  // The rest is only in the log of a thread that leads a conversation with a branch of its own. First, what the
  // checks said of it once its crew was done: on which commit of the branch, which has all of the main branch
  // up to `main`. Each that failed is a try.
  Schema.TaggedStruct("checked", { ok: Schema.Boolean, head: Schema.String, main: Schema.String, reason: Schema.optional(Schema.String), checks: Schema.optional(Schema.Array(Check)) }),
  // The person's merge of it into the main branch: asked for, about to move that branch to `commit`, done, or
  // refused. After a restart, only git knows what became of one that had started.
  Schema.TaggedStruct("merge", {
    state: Schema.Literals(["asked", "started", "done", "refused"]), head: Schema.String, main: Schema.String,
    commit: Schema.optional(Schema.String), reason: Schema.optional(Schema.String),
    added: Schema.optional(Schema.Number), removed: Schema.optional(Schema.Number), packages: Schema.optional(Schema.Boolean),
  }),
  // The person put it away, or took it back.
  Schema.TaggedStruct("away", { away: Schema.Boolean }),
  // The person closed the thread's tab, or it is back because they opened the thread. `at` is when, by the clock.
  Schema.TaggedStruct("closed", { closed: Schema.Boolean, at: Schema.Number }),
  // The thread's new name. It belongs to the thread, not a turn, so turns skip it.
  Schema.TaggedStruct("title", { text: Schema.String }),
  // A thread this one's agent created.
  Schema.TaggedStruct("child", { thread: Schema.String }),
  // A question for the user, which the inbox shows.
  Schema.TaggedStruct("ask", Ask.fields),
  // What a commander sent to a helper from the person's message about it. The helper's log has it only
  // once it is read, which a Stop or a restart can prevent.
  Schema.TaggedStruct("passed", { thread: Schema.String, turn: Schema.Number, at: Schema.Number, text: Schema.String }),
  // A commander's plan, each time it sets it, and its report for the person. A step is based on others,
  // by their numbers from 1.
  Schema.TaggedStruct("plan", { steps: Schema.Array(PlanStep) }),
  Schema.TaggedStruct("report", { text: Schema.String }),
  // A helper marked goal `goal`, counted from 1, as done, or its commander undid that.
  Schema.TaggedStruct("goal", { goal: Schema.Number, done: Schema.Boolean }),
  // The agent asked `thread` something, and can't go on without the answer. `at` is that message's time.
  // That thread's log has the message only once it reads it.
  Schema.TaggedStruct("asked", { thread: Schema.String, at: Schema.Number, text: Schema.optional(Schema.String) }),
  // The thread was stopped, whatever it did then: by the person, with its crew or by its commander. It
  // stays so until its next prompt. A turn that ran also ends with `failed` or `landed`.
  Schema.TaggedStruct("halted", { by: StoppedBy }),
  // What the person wrote while the thread worked. It becomes a turn of its own once this one ends.
  Schema.TaggedStruct("queued", { id: Schema.String, text: Schema.String, about: Schema.optional(Schema.String), ...Choice }),
])
export type TurnEvent = typeof TurnEvent.Type

export const backgroundCommands = (count: number) => `${count} background ${count === 1 ? "command" : "commands"}`
export const tags = ["prompt", "start", "text-start", "text", "tool", "tool-done", "waiting", "done", "failed", "landed", "title", "child", "ask", "passed", "queued", "plan", "report", "goal", "asked", "halted", "spent", "checked", "merge", "away", "closed"] as const

/** One event of a turn's log with when it happened, in seconds since the turn started. It is
 * the `data` of each server-sent event, whose name is the event's `_tag`. */
export const Entry = Schema.Struct({ at: Schema.Number, began: Schema.optional(Schema.Number), event: TurnEvent })
export type Entry = typeof Entry.Type
export const wire = Schema.fromJsonString(Entry)

export const eventsPath = (id: string, after = 0) =>
  "/api/turns/" + encodeURIComponent(id) + "/events" + (after > 0 ? "?after=" + after : "")

export const Step = Schema.Struct({
  caption: Schema.optional(Schema.String),
  id: Schema.String,
  name: Schema.String,
  detail: Schema.String,
  /** Seconds since the turn started when the tool was called. */
  at: Schema.Number,
  /** Seconds since the turn started when the tool reported back, or the turn ended. */
  ended: Schema.optional(Schema.Number),
  state: Schema.Literals(["running", "done", "failed"]),
  /** The call's input, as JSON. */
  input: Schema.String,
  /** What the tool answered, once it has. */
  output: Schema.optional(Schema.String),
})
export type Step = typeof Step.Type

export const Status = Schema.Union([
  Schema.TaggedStruct("Connecting", {}),
  Schema.TaggedStruct("Running", { model: Schema.String, waiting: Schema.optional(Schema.Number) }),
  Schema.TaggedStruct("Done", {
    ok: Schema.Boolean, left: Schema.optional(Schema.Number), ms: Schema.Number, turns: Schema.optional(Schema.Number),
    tokens: Schema.optional(Schema.Number), cached: Schema.optional(Schema.Number), cost: Schema.optional(Schema.Number),
  }),
  Schema.TaggedStruct("Failed", { reason: Schema.String }),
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
  began: Schema.optional(Schema.Number),
  asked: Asked,
  mode: Mode,
  /** The effort it was asked to run at, if its log says. */
  effort: Schema.optional(Effort),
  status: Status,
  steps: Schema.Array(Step),
  reply: Schema.Array(Schema.String),
  /** The model the CLI reported, once it has. */
  model: Schema.String,
  /** Seconds since the turn started, as of its latest step or its end. */
  elapsed: Schema.Number,
  landed: Schema.optional(Landed),
}
/** A turn that has ended, kept as it was last drawn. */
export const Exchange = Schema.Struct(turnFields)
export type Exchange = typeof Exchange.Type

/** What the first `seen` entries of a thread's log come to: its newest turn, and `history` before it. The page
 * loads one, and each entry that follows makes the next. */
export const Reading = Schema.Struct({
  id: Schema.String,
  seen: Schema.Number,
  /** How many turns have ended. */
  ended: Schema.Number,
  history: Schema.Array(Exchange),
  ...turnFields,
  /** What the newest turn was asked, as the agent got it. Empty before the first one. */
  prompt: Schema.String,
  /** How many parts of the reply came before the newest step. */
  partsAtTool: Schema.Number,
  /** The newest turn's session with Claude, and what each session had cost by its last turn. */
  session: Schema.optional(Schema.String),
  costs: Schema.Record(Schema.String, Schema.Number),
})
export type Reading = typeof Reading.Type

const newTurn = {
  began: undefined, asked: { _tag: "Words", text: "" }, mode: "plan", effort: undefined, status: { _tag: "Connecting" },
  steps: [], reply: [], model: "", elapsed: 0, landed: undefined, prompt: "", partsAtTool: 0, session: undefined,
} satisfies Partial<Reading>
/** Thread `id` before its log is read. */
export const unread = (id: string): Reading => ({ id, seen: 0, ended: 0, history: [], costs: {}, ...newTurn })

/** The entries that a reading shows something of. The page reads the rest from its queries. */
const shown = new Set<TurnEvent["_tag"]>(["prompt", "start", "text-start", "text", "tool", "tool-done", "waiting", "done", "failed", "landed"])

/** The entries that a reading needs, for the wire: a reply came word by word, and goes as one text. */
export const compact = (entries: ReadonlyArray<Entry>): ReadonlyArray<Entry> => {
  const kept: Array<Entry> = []
  for (const entry of entries) {
    const [last, { event }] = [kept.at(-1), entry]
    if (event._tag === "text" && last?.event._tag === "text") kept[kept.length - 1] = { ...last, event: { _tag: "text", text: last.event.text + event.text } }
    else if (shown.has(event._tag)) kept.push(entry)
  }
  return kept
}

/** `was` after one more entry of its log. What the entry says nothing about stays the same object, so only the
 * parts of the page that show the rest are drawn again. */
export const readOn = (was: Reading, { at, event, began }: Entry): Reading => {
  const now = { ...was, seen: was.seen + 1 }
  // A tool still running when the turn ends never reports back: it ends with the turn.
  const over = (state: Step["state"], status: Status): Reading => ({
    ...now, status, elapsed: at, ended: was.ended + 1,
    steps: was.steps.map((step) => (step.state === "running" ? { ...step, state, ended: at } : step)),
  })
  switch (event._tag) {
    case "prompt": {
      const { asked, mode, effort, status, steps, reply, model, elapsed, landed } = was
      return {
        ...now, ...newTurn, began, asked: readPrompt(event), prompt: event.text, mode: event.mode, effort: event.effort, model: event.model === "default" ? "" : event.model,
        history: was.prompt ? [...was.history, { began: was.began, asked, mode, effort, status, steps, reply, model, elapsed, landed }] : was.history,
      }
    }
    case "start":
      return { ...now, session: event.provider === "claude" ? event.session : undefined, model: event.model, status: { _tag: "Running", model: event.model } }
    case "text-start":
      return { ...now, reply: [...was.reply, ""] }
    case "text":
      return { ...now, reply: [...was.reply.slice(0, -1), (was.reply.at(-1) ?? "") + event.text] }
    // Only steps move the trace's clock, so a token of the reply never redraws it.
    case "tool": {
      const narration = was.reply.slice(was.partsAtTool).join(" ").trim()
      const caption = was.steps.length && narration.length < 80 && narration ? narration : undefined
      return {
        ...now, elapsed: at,
        ...(caption ? { reply: was.reply.slice(0, was.partsAtTool) } : { partsAtTool: was.reply.length }),
        steps: [...was.steps, { id: event.id, name: event.name, detail: event.detail, input: event.input, at, state: "running", caption }],
      }
    }
    case "tool-done":
      return { ...now, elapsed: at, steps: was.steps.map((step) => step.id === event.id ? { ...step, state: event.ok ? "done" : "failed", ended: at, output: event.output } : step) }
    case "waiting":
      return { ...now, status: { _tag: "Running", model: was.model, waiting: event.tasks } }
    case "done": {
      const { _tag, limit: _, cost: total, ...result } = event
      // Claude reports cumulative API-equivalent cost, including on replay of old logs.
      const previous = was.session ? was.costs[was.session] ?? 0 : 0
      const cost = total === undefined || total < previous ? total : total - previous
      return { ...over(event.ok ? "done" : "failed", { _tag: "Done", ...result, cost }), ...(was.session && total !== undefined && { costs: { ...was.costs, [was.session]: total } }) }
    }
    case "failed":
      return over("failed", { _tag: "Failed", reason: event.reason })
    case "landed":
      return { ...now, landed: event }
    // One of `shown` has its own case above.
    default:
      return now
  }
}

/** The one that has read further. */
const further = (a: Reading, b: Reading | undefined) => b !== undefined && b.seen > a.seen ? b : a

/** A thread as it was last read, and how many events the feed had told by then. */
interface Known {
  readonly view: ThreadView
  readonly at: number
}
/** The address of a thread's page. */
interface Screen {
  readonly id: string
  readonly with?: string | undefined
}
/** The thread beside, unless it is the page's own. */
const sideOf = (screen: Screen) => screen.with === screen.id ? undefined : screen.with

/** What this browser knows of each thread, for as long as the app is open, and which ones the page shows. A thread that
 * is opened again asks only for what came since. It is apart from the queries' cache: whatever makes an answer old there
 * also takes it away, or starts the load of a page that is about to open again. */
export class Logs extends Context.Service<Logs, {
  readonly get: (id: string) => Reading | undefined
  readonly keep: (reading: Reading) => void
  /** Whether a pane shows the thread and reads on by itself. */
  readonly isOpen: (id: string) => boolean
  /** A pane shows the thread that `reading` tells of, until the answer is called. */
  readonly open: (id: string, reading: () => Reading) => () => void
  readonly views: Map<string, Known>
  /** The panes that say that their thread could not be loaded. */
  readonly failed: Set<string>
  /** The threads of the page on screen, by its address. */
  readonly screen: SubscriptionRef.SubscriptionRef<Screen | undefined>
  /** How many times the feed said that threads changed. */
  readonly events: MutableRef.MutableRef<number>
  /** The panes that a page wants read again. */
  readonly asked: Queue.Queue<Pane>
}>()("harness/Logs") {
  static readonly layer = Layer.effect(Logs, Effect.gen(function* () {
    const screen = yield* SubscriptionRef.make<Screen | undefined>(undefined)
    const asked = yield* Queue.unbounded<Pane>()
    const views = new Map<string, Known>()
    const kept = new Map<string, Reading>()
    const open = new Set<{ readonly id: string; readonly reading: () => Reading }>()
    const get = (id: string) => [...open].filter((pane) => pane.id === id).map(({ reading }) => reading())
      .reduce<Reading | undefined>((most, reading) => further(reading, most), kept.get(id))
    const keep = (reading: Reading) => {
      const most = further(reading, kept.get(reading.id))
      // The one kept longest ago goes first.
      kept.delete(reading.id)
      kept.set(reading.id, most)
      if (kept.size <= 20) return
      const [oldest] = kept.keys()
      kept.delete(oldest!)
      views.delete(oldest!)
    }
    return {
      get, keep, views, screen, asked, failed: new Set(), events: MutableRef.make(0),
      isOpen: (id) => [...open].some((pane) => pane.id === id),
      open: (id, reading) => {
        const pane = { id, reading }
        open.add(pane)
        return () => {
          if (open.delete(pane)) keep(reading())
        }
      },
    }
  }))
}

/** What of a reading the page draws. */
const drawn = ["history", "began", "asked", "prompt", "mode", "effort", "status", "steps", "reply", "model", "elapsed"] as const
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
    status: ref("status"), steps: ref("steps"), reply: ref("reply"), model: ref("model"), elapsed: ref("elapsed"),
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
}

// Given with the page's `provides`: leaving the page closes the scope, which stops reading
// and closes the connection. The turn itself runs on the server until it ends or is stopped.
const makeTurn: Effect.Effect<TurnReader, never, Scope.Scope> = Effect.gen(function* () {
  // Tests of a pane alone have none.
  const logs = Option.getOrUndefined(yield* Effect.serviceOption(Logs))
  const states = new Map<string, TurnState>()
  const nothing = makeState(unread(""))
  const reading = yield* FiberHandle.make()
  let watched: { readonly id: string; readonly close: () => void } | undefined
  const leave = () => {
    watched?.close()
    watched = undefined
  }
  yield* Effect.addFinalizer(() => Effect.sync(leave))

  const of: TurnReader["of"] = (log) => {
    if (!log) return nothing
    const held = states.get(log.id)
    // The one on screen reads on by itself.
    if (held && watched?.id === log.id) return held
    const most = further(log, logs?.get(log.id))
    if (held && held.reading().seen >= most.seen) return held
    const state = makeState(most)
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
    const state = of(logs?.get(id) ?? unread(id))
    if (watched?.id !== id) {
      // Stop reading the previous one first, so none of its events land in this one.
      yield* FiberHandle.clear(reading)
      leave()
      for (const other of states.keys()) if (other !== id) states.delete(other)
      watched = { id, close: logs?.open(id, state.reading) ?? (() => {}) }
    }
    if (state.reading().ended < turns) yield* resume(id, turns, state)
  })

  const missing = (id: string) => Effect.gen(function* () {
    if (watched?.id !== id) return false
    yield* FiberHandle.clear(reading)
    watched.close()
    return true
  })

  return { of, watch, missing }
})

export class Turn extends Context.Service<Turn, TurnReader>()("harness/Turn") {
  static readonly layer = Layer.effect(Turn, makeTurn)
}

/** The thread opened beside the page's own, at `?with=`: a second, separate reader. */
export class SideTurn extends Context.Service<SideTurn, TurnReader>()("harness/SideTurn") {
  static readonly layer = Layer.effect(SideTurn, makeTurn)
}

/** Thread `id`'s log after its first `after` entries, up to now. Null for a thread that isn't there. */
export class Log extends Query.Service<Log>()("harness/Log", {
  args: { id: Schema.String, after: Schema.Number },
  staleTime: "5 seconds",
  success: Schema.NullOr(Schema.Struct({
    /** Where `entries` start, which is 0 when the log is shorter than asked for. */
    after: Schema.Number,
    /** How many entries the log has. `entries` has fewer, since they are compacted. */
    seen: Schema.Number,
    entries: Schema.Array(Entry),
  })),
  error: Query.TransportError,
}) {}
export const logEndpoint = Query.endpoint(Log, { path: "/_data/log" })

/** An open thread with its log so far. */
export const ReadThread = Schema.Struct({ ...OpenThread.fields, log: Schema.NullOr(Reading) })
export type ReadThread = typeof ReadThread.Type
const panes = {
  ...MissingThread.fields,
  beside: Schema.NullOr(ReadThread),
  /** The pane whose thread could not be loaded, while the other one could. It has no thread here. */
  failed: Schema.optional(Schema.Literals(["main", "side"])),
  /** Whether the server didn't answer in time, so this is what was kept from the last visit. */
  late: Schema.optional(Schema.Literal(true)),
}
const OpenedPage = Schema.Union([Schema.Struct({ ...panes, ...ReadThread.fields }), Schema.Struct(panes)])
export type OpenedPage = typeof OpenedPage.Type

/** How long a page may take to open: a slow server with a long log, and one whose conversation is kept here. The
 * kept one opens without what is new, which then comes behind it. */
const openWithin = { first: "30 seconds", again: "5 seconds" } as const

// These ask the server themselves, not through the queries' cache: a load there is shared, so an event would start it
// again and a request that never answers would be waited for by whoever comes next.
const uncached: Query.Fetch = { signal: new AbortController().signal, cache: "default", respond: () => {} }
/** Reads thread `id` again. */
const readView = Effect.fnUntraced(function* (id: string) {
  const { views, events } = yield* Logs
  const at = MutableRef.get(events)
  const view = yield* Effect.scoped((yield* Thread)({ id }, uncached))
  // An older answer can come after a newer one.
  if ((views.get(id)?.at ?? 0) <= at) views.set(id, { view, at })
})
/** Reads what came in the log of thread `id` since it was last read here. */
const readLog = Effect.fnUntraced(function* (id: string) {
  const logs = yield* Logs
  const known = logs.get(id)
  const more = yield* Effect.scoped((yield* Log)({ id, after: known?.seen ?? 0 }, uncached))
  if (more === null) return
  logs.keep({ ...more.entries.reduce(readOn, known?.seen === more.after ? known : unread(id)), seen: more.seen })
})
/** Reads thread `id` with its whole conversation. One that a pane shows is read on there. */
const readThread = Effect.fnUntraced(function* (id: string) {
  const { isOpen, failed } = yield* Logs
  yield* Effect.all([readView(id), isOpen(id) ? Effect.void : readLog(id)], { concurrency: "unbounded", discard: true })
  failed.delete(id)
})

/** The page at `screen` as its threads are known by now. What isn't known here is as it `was`, such as on the page that
 * the server drew. */
const pageOf = (logs: Logs["Service"], screen: Screen, was?: OpenedPage): OpenedPage | undefined => {
  const side = sideOf(screen)
  const known = (id: string) => logs.failed.has(id) ? undefined : logs.views.get(id)?.view
  const own = known(screen.id)
  const other = side === undefined ? undefined : known(side)
  const base = own ?? was ?? other
  if (base === undefined) return undefined
  const { project, providers, layout } = base
  const second = (): OpenedPage["beside"] => {
    if (other === undefined || side === undefined) return logs.failed.has(side ?? "") ? null : was?.beside ?? null
    if (other.id === null) return null
    const { project: _, providers: __, layout: ___, crew: ____, ...thread } = other
    return { ...thread, log: logs.get(side) ?? null }
  }
  const beside = second()
  const failed = logs.failed.has(screen.id) ? "main" as const : side !== undefined && logs.failed.has(side) ? "side" as const : undefined
  const page = { project, providers, layout, beside, ...(failed && { failed }) }
  if (failed === "main") return { ...page, id: null, crew: null }
  if (own === undefined) return was && (({ failed: _, late: __, ...was }) => ({ ...was, ...page }))(was)
  return own.id === null ? { ...own, ...page } : { ...own, ...page, log: logs.get(own.id) ?? null }
}

/** Keeps what the page at `screen` shows, if it isn't known here, as on the page that the server drew. Answers how many
 * events the feed had told when its threads were read. */
const learn = (screen: Screen, { beside, failed, late: _, ...page }: OpenedPage) => Effect.map(Logs, ({ views }) => {
  const { project, providers, layout } = page
  const side = sideOf(screen)
  if (failed !== "main" && !views.has(screen.id)) views.set(screen.id, { view: page, at: 0 })
  // The page doesn't tell the crew of the one beside, so that is always read.
  if (side !== undefined && failed !== "side" && !views.has(side)) views.set(side, { view: { project, providers, layout, crew: null, ...(beside ?? { id: null }) }, at: -1 })
  return Math.min(...[screen.id, side].map((id) => id === undefined ? Infinity : views.get(id)?.at ?? Infinity))
})

/** What a thread's page waits for: its thread and the one beside, each with its whole conversation. */
export const Opened = Query.define("harness/Opened", {
  args: { id: Schema.String, with: Schema.optional(Schema.String) },
  staleTime: "5 seconds",
  success: OpenedPage,
  error: Query.TransportError,
  fetch: (screen) => Effect.gen(function* () {
    const logs = yield* Logs
    const { id } = screen
    const side = sideOf(screen)
    const now = yield* SubscriptionRef.get(logs.screen)
    // The page is on screen, and is read again after an action, say. The feed reads on what takes longer, and the pane beside.
    if (now?.id === id && now.with === screen.with) {
      if (side !== undefined) yield* Queue.offer(logs.asked, "side")
      const read = logs.failed.has(id) ? false : yield* readView(id).pipe(Effect.timeout(openWithin.again), Effect.isSuccess)
      if (!read) yield* Queue.offer(logs.asked, "main")
      const page = pageOf(logs, screen)
      if (page !== undefined) return page
    }
    const inPane = now === undefined ? [] : [now.id, now.with]
    /** Loads one thread, and answers whether that is what was kept, or why there is nothing. */
    const load = (id: string) => Effect.gen(function* () {
      const kept = logs.views.has(id) && logs.get(id) !== undefined
      if (kept && inPane.includes(id) && !logs.failed.has(id)) return "read" as const
      const failure = yield* readThread(id).pipe(
        Effect.timeoutOrElse({ duration: kept ? openWithin.again : openWithin.first, orElse: () => Effect.fail(new Query.TransportError({ path: "/_data/thread", message: "The server did not answer in time." })) }),
        Effect.as(undefined), Effect.catch(Effect.succeed))
      if (failure === undefined) return "read" as const
      if (!kept) return failure
      logs.failed.delete(id)
      return "kept" as const
    })
    const [first, second] = yield* Effect.all([load(id), side === undefined ? Effect.succeed("read" as const) : load(side)], { concurrency: "unbounded" })
    // One of two threads can be there without the other.
    if (typeof first !== "string") {
      if (side === undefined || typeof second !== "string") return yield* Effect.fail(first)
      logs.failed.add(id)
    }
    if (side !== undefined && typeof second !== "string") logs.failed.add(side)
    const page = pageOf(logs, screen)
    if (page === undefined) return yield* Effect.die("A thread was read, and isn't known.")
    return first === "kept" || second === "kept" ? { ...page, late: true as const } : page
  }),
})
/** Draws the page at `screen` with what is known of its threads by now, without a load. */
export const redraw = (screen: Screen): Effect.Effect<void, never, Logs | Cache.Cache | Loads.Loads> => Effect.gen(function* () {
  const logs = yield* Logs
  const key = Opened.keyOf(screen)
  if (key !== null) yield* (yield* Store.fromPorts).update(Store.key(key, OpenedPage), (was) => pageOf(logs, screen, was) ?? was)
})

// ADEPTUS-WORKAROUND: a load that nobody waits for goes on for 5 s, which whoever comes back meanwhile joins. So a request
// that never answers would be waited for again.
/** Ends the load of `key` unless someone still waits for it. */
const endLeft = (key: Store.DataKey) => Effect.gen(function* () {
  const loads = yield* Loads.Loads
  yield* Option.match(yield* loads.current().inFlight(key), { onNone: () => Effect.void, onSome: ({ abandon }) => abandon })
})

/** What the page at `href` loads, if it is a thread's. */
const openedAt = (href: string) => {
  const { pathname, searchParams } = new URL(href, "http://localhost")
  const id = /^\/t\/([^/]+)$/.exec(pathname)?.[1]
  return id === undefined ? null : Opened.keyOf({ id: decodeURIComponent(id), with: searchParams.get("with") ?? undefined })
}

/** Ends what a navigation still loads once the reader went elsewhere, so that coming back asks the server again. */
const endLeftLoads = (navigation: SubscriptionRef.SubscriptionRef<NavigationStatus>) => {
  let last: Store.DataKey | null = null
  return Stream.runForEach(SubscriptionRef.changes(navigation), (now) => {
    const left = last
    last = now._tag === "Pending" ? openedAt(now.href) : null
    return left === null || left === last ? Effect.void : endLeft(left)
  })
}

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
 * that something changed, so without this a thread deleted during an outage would stay in the list. */
const retryRefreshes = (refresh: SubscriptionRef.SubscriptionRef<RefreshStatus>, workspace: Effect.Effect<void>) =>
  SubscriptionRef.changes(refresh).pipe(
    Stream.debounce("2 seconds"),
    Stream.runForEach((status) => status._tag === "Idle" ? Effect.void : Effect.forEach(status.failures, ({ key }) =>
      Match.value(key).pipe(
        Match.when((key) => key === Workspace.keyOf({}), () => workspace),
        Match.when((key) => key === Plans.keyOf({}), () => Effect.ignore(Plans.invalidate({}))),
        // The panes are read by themselves.
        Match.orElse(() => Effect.void),
      ), { discard: true })),
  )

/** How long a load may take before it is taken to hang and is started again, in milliseconds: first, and at most. */
const patience = { first: 10_000, most: 120_000 }

/** Answers how to `ask` for `load` again. What is asked for during a load is loaded once more after it, so each load is
 * finished and the last change is always read. One that hangs is started again, also when nothing else changes. Each try
 * may take twice as long as the one before, so a slow server gets to answer. After an outage, `renew` asks without
 * waiting for what still runs from before: that load won't be answered any more. `running` waits for what others load. */
const paced = Effect.fnUntraced(function* <R>(load: Effect.Effect<unknown, never, R>, running: Effect.Effect<void> = Effect.void) {
  const asked = yield* Queue.sliding<void>(1)
  const renewed = yield* Queue.sliding<void>(1)
  let limit = patience.first
  /** Waits for a load, and tells whether it ended in time. */
  const ending = <R>(run: Effect.Effect<unknown, never, R>) => Effect.suspend(() => run.pipe(Effect.timeoutOption(limit),
    Effect.map((done) => Option.isSome(done) ? "ended" as const : "late" as const), Effect.raceFirst(Effect.as(Queue.take(renewed), "renewed" as const))))
  const again = Effect.gen(function* () {
    while (true) {
      yield* Queue.clear(asked)
      yield* Queue.clear(renewed)
      const began = yield* Clock.currentTimeMillis
      const end = yield* ending(load)
      if (end === "late") limit = Math.min(limit * 2, patience.most)
      if (end === "ended") {
        // A server that needed longer gets as long the next time.
        if ((yield* Clock.currentTimeMillis) - began < patience.first) limit = patience.first
        return
      }
    }
  })
  yield* Queue.take(asked).pipe(Effect.andThen(ending(running)), Effect.andThen(again), Effect.forever, Effect.forkScoped)
  const ask = Effect.asVoid(Queue.offer(asked, undefined))
  return { ask, renew: Effect.suspend(() => {
    limit = patience.first
    return Effect.andThen(Queue.offer(renewed, undefined), ask)
  }) }
})

// ADEPTUS-WORKAROUND: invalidate ends the load that already runs and starts another. While changes come faster than a
// load takes, none ever finishes, and the page shows none of them.
/** `paced` for the workspace, which the router loads. */
const pacedWorkspace = Effect.gen(function* () {
  const loads = yield* Loads.Loads
  const expired = yield* (yield* Store.fromPorts).expirations
  const ended = (key: Store.DataKey): Effect.Effect<void> => Effect.flatMap(loads.current().inFlight(key), Option.match({
    onNone: () => Effect.void,
    onSome: ({ fiber }) => Effect.andThen(Fiber.await(fiber), Effect.suspend(() => ended(key))),
  }))
  // What was loaded again since the last time, whoever asked for it.
  const settled = Effect.flatMap(PubSub.takeUpTo(expired, Infinity), (batches) =>
    Effect.forEach(new Set(batches.flatMap(({ keys }) => keys).filter((key) => key.includes(Workspace.definition.name + ":"))), (key) => ended(Store.DataKey.make(key)), { discard: true }))
  // The router starts the load a moment after invalidate returns.
  return yield* paced(Effect.ignore(Workspace.invalidate({})).pipe(Effect.andThen(Effect.sleep("50 millis")), Effect.andThen(settled)), settled)
})

/** Reads the thread that `pane` shows again and draws it, whatever the other pane does. It is over once that thread has
 * left the screen. A thread on screen is read until that works, and one that never was, once. */
const readPane = (pane: Pane, trying: SubscriptionRef.SubscriptionRef<Pane | undefined>) => Effect.gen(function* () {
  const logs = yield* Logs
  const idIn = (screen: Screen | undefined) => screen && (pane === "main" ? screen.id : sideOf(screen))
  const id = idIn(yield* SubscriptionRef.get(logs.screen))
  if (id === undefined) return
  // It goes on after a try took too long, so the button stays pressed until there is an answer.
  const read = Effect.ignore(logs.failed.has(id) ? readThread(id) : Effect.retry(readThread(id), Schedule.spaced("2 seconds")))
  // Nothing is on screen for a moment while the page draws itself again.
  const left = SubscriptionRef.changes(logs.screen).pipe(Stream.debounce("50 millis"), Stream.filter((screen) => idIn(screen) !== id), Stream.runHead)
  yield* Effect.raceFirst(Effect.andThen(read, Effect.flatMap(SubscriptionRef.get(logs.screen), (screen) => screen && idIn(screen) === id ? redraw(screen) : Effect.void)), left)
  yield* SubscriptionRef.update(trying, (now) => now === pane ? undefined : now)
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
  /** Tries again to load the thread of a pane that says it couldn't. */
  readonly tryAgain: (pane: Pane) => Effect.Effect<void>
  /** The pane for which that goes on. */
  readonly trying: SubscriptionRef.SubscriptionRef<Pane | undefined>
  /** Ends what a navigation still loads once the reader went elsewhere. */
  readonly endLeft: (navigation: SubscriptionRef.SubscriptionRef<NavigationStatus>) => Effect.Effect<void>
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
      const { asked, events } = yield* Logs
      const trying = yield* SubscriptionRef.make<Pane | undefined>(undefined)
      const { ask: readWorkspace, renew: renewWorkspace } = yield* pacedWorkspace
      const pacedPane = (pane: Pane) => paced(readPane(pane, trying))
      const panes = { main: yield* pacedPane("main"), side: yield* pacedPane("side") }
      const readThreads = Effect.andThen(panes.main.ask, panes.side.ask)
      yield* Effect.forkScoped(Effect.forever(Effect.flatMap(Queue.take(asked), (pane) => panes[pane].ask)))
      const changed = Effect.sync(() => MutableRef.update(events, (n) => n + 1))
      const renewThreads = Effect.andThen(panes.main.renew, panes.side.renew)
      const refreshThreads = Effect.andThen(changed, Effect.andThen(readWorkspace, readThreads))
      yield* Deferred.await(started).pipe(
        Effect.flatMap(([versions, refresh]) => Effect.all([
          retryRefreshes(refresh, readWorkspace),
          // The shell reads threads, branch and changes in one query, so either feed reloads it.
          // A turn that starts or ends also reloads the thread page's read: a turn started from
          // another tab, or by the thread beside, changes its count, and its pane reads it live.
          Stream.runForEach(serverChanges(versions), (feed) =>
            Match.value(feed).pipe(
              // The first count after an outage comes before "back".
              Match.when("threads", () => Effect.flatMap(SubscriptionRef.get(lost), (since) => since === undefined ? refreshThreads : Effect.andThen(changed, Effect.andThen(renewWorkspace, renewThreads)))),
              Match.when("tree", () => readWorkspace),
              // New thread shows which plan is missing.
              Match.when("accounts", () => Effect.andThen(Effect.ignore(Plans.invalidate({})), readWorkspace)),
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
      const loads = yield* Effect.context<Loads.Loads>()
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
        trying,
        tryAgain: (pane) => Effect.andThen(SubscriptionRef.set(trying, pane), panes[pane].renew),
        endLeft: (navigation) => Effect.provideContext(endLeftLoads(navigation), loads),
      }
    }),
  )
}

/** Tells the feed which threads the page shows, for as long as it does. One that changed while the page loaded, or that
 * is only what was kept of it, is read again. */
export const showing = (page: Screen, data: OpenedPage) => Effect.gen(function* () {
  const { screen, events } = yield* Logs
  const { readThreads } = yield* LiveFeed
  const read = yield* learn(page, data)
  yield* Effect.acquireRelease(SubscriptionRef.set(screen, page), () => SubscriptionRef.update(screen, (now) => now === page ? undefined : now))
  if (data.late || read < MutableRef.get(events)) yield* readThreads
})
