import { Cause, Clock, Context, Deferred, Effect, Fiber, FiberHandle, Layer, Match, Option, PubSub, Queue, Ref, Schedule, Schema, Scope, Stream, SubscriptionRef } from "effect"
import { Loads, Store } from "@adeptus/core/advanced"
import type { RefreshStatus } from "@adeptus/core/web"
import { Decision, Due, LineNotice, Message, Notice, readPrompt, Result, Resumes, Stopped, Unready, type Asked } from "./prompt"
import { Actions, Ask, Check, defaultEffort, Effort, Jobs, Merged, Mode, Model, Out, Plans, PlanStep, Pulses, StoppedBy, Thread, Workspace, type Act, type FileChange, type Versions } from "./threads"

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
    // Set when this turn goes on with one that was cut off because its plan ran out: on `model`, if the person picked another.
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
  // `limit` when its plan ran out. Such a turn is no fail of the agent's.
  Schema.TaggedStruct("failed", { reason: Schema.String, limit: Schema.optional(Out) }),
  // The commander knows that the plan for this turn ran out, so it isn't told again.
  Schema.TaggedStruct("out", {}),
  // Whether the work of the turn that just ended was merged, as which commit, or why not. Without
  // a commit there was nothing to merge.
  Schema.TaggedStruct("landed", { ok: Schema.Boolean, commit: Schema.optional(Schema.String), /** Where the target branch was before. */ base: Schema.optional(Schema.String), reason: Schema.optional(Schema.String), checks: Schema.optional(Schema.Array(Check)) }),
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
  // `job` is one that failed too often, if that led to it: turning that job off takes the question back.
  Schema.TaggedStruct("ask", { ...Ask.fields, job: Schema.optional(Schema.String) }),
  // What a commander sent to a helper from the person's message about it. The helper's log has it only
  // once it is read, which a Stop or a restart can prevent.
  Schema.TaggedStruct("passed", { thread: Schema.String, turn: Schema.Number, at: Schema.Number, text: Schema.String }),
  // A commander's plan, each time it sets it, and its report for the person. A step is based on others,
  // by their numbers from 1.
  Schema.TaggedStruct("plan", { steps: Schema.Array(PlanStep) }),
  Schema.TaggedStruct("report", { text: Schema.String }),
  // The jobs of the conversation's crew, each time they are set: all of them, as they are from then on.
  Schema.TaggedStruct("crew", { jobs: Jobs }),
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
export const tags = ["prompt", "start", "text-start", "text", "tool", "tool-done", "waiting", "done", "failed", "landed", "title", "child", "ask", "passed", "queued", "plan", "report", "goal", "asked", "halted", "spent", "checked", "merge", "away", "closed", "crew", "begun", "worked", "aside", "verdict", "out"] as const

/** One event of a turn's log with when it happened, in seconds since the turn started. It is
 * the `data` of each server-sent event, whose name is the event's `_tag`. */
export const Entry = Schema.Struct({ at: Schema.Number, began: Schema.optional(Schema.Number), event: TurnEvent })
export type Entry = typeof Entry.Type
export const wire = Schema.fromJsonString(Entry)

export const eventsPath = (id: string, after = 0) =>
  "/api/turns/" + encodeURIComponent(id) + "/events" + (after > 0 ? "?after=" + after : "")

export interface Step {
  readonly caption?: string
  readonly id: string
  readonly name: string
  readonly detail: string
  /** Seconds since the turn started when the tool was called. */
  readonly at: number
  /** Seconds since the turn started when the tool reported back, or the turn ended. */
  readonly ended?: number
  readonly state: "running" | "done" | "failed"
  /** The call's input, as JSON. */
  readonly input: string
  /** What the tool answered, once it has. */
  readonly output?: string
}

export type Status =
  | { readonly _tag: "Connecting" }
  | { readonly _tag: "Running"; readonly model: string; readonly waiting?: number }
  | { readonly _tag: "Done"; readonly ok: boolean; readonly left?: number; readonly ms: number; readonly turns?: number; readonly tokens?: number; readonly cached?: number; readonly cost?: number }
  | { readonly _tag: "Failed"; readonly reason: string; readonly limit?: Out | undefined }

const decode = Schema.decodeUnknownOption(wire)
const terminal = (entry: Entry) => entry.event._tag === "done" || entry.event._tag === "failed"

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

/** What became of a turn's work. */
export type Landed = Extract<TurnEvent, { _tag: "landed" }>

/** A turn that has ended, kept as it was last drawn. */
export interface Exchange {
  readonly began?: number
  readonly asked: Asked
  readonly mode: Mode
  readonly effort?: Effort | undefined
  readonly status: Status
  readonly steps: ReadonlyArray<Step>
  readonly reply: ReadonlyArray<string>
  readonly model: string
  readonly elapsed: number
  readonly landed: Landed | undefined
}

/** The thread the page shows. The newest turn's parts are each their own ref, so a token
 * redraws only the reply; earlier turns sit in `history` and are drawn once. */
export interface TurnState {
  readonly began: SubscriptionRef.SubscriptionRef<number | undefined>
  readonly history: SubscriptionRef.SubscriptionRef<ReadonlyArray<Exchange>>
  /** What the newest turn was asked, once its log says so. */
  readonly prompt: SubscriptionRef.SubscriptionRef<string>
  /** The same prompt as a person reads it. */
  readonly asked: SubscriptionRef.SubscriptionRef<Asked>
  /** The mode the newest turn runs in. */
  readonly mode: SubscriptionRef.SubscriptionRef<Mode>
  /** The effort the newest turn was asked to run at, if its log says. */
  readonly effort: SubscriptionRef.SubscriptionRef<Effort | undefined>
  readonly status: SubscriptionRef.SubscriptionRef<Status>
  readonly steps: SubscriptionRef.SubscriptionRef<ReadonlyArray<Step>>
  readonly reply: SubscriptionRef.SubscriptionRef<ReadonlyArray<string>>
  /** The model the CLI reported, once it has. */
  readonly model: SubscriptionRef.SubscriptionRef<string>
  /** Seconds since the turn started, as of its latest step or its end. */
  readonly elapsed: SubscriptionRef.SubscriptionRef<number>
  /** Reads thread `id`, which has `turns` turns, from its start, replacing whatever was shown. */
  readonly watch: (id: string, turns: number) => Effect.Effect<void>
  /** Stop the reader if the thread it was showing disappeared. */
  readonly missing: (id: string) => Effect.Effect<boolean>
  /** Applies one entry of the log. */
  readonly apply: (entry: Entry) => Effect.Effect<void>
}

// Given with the page's `provides`: leaving the page closes the scope, which stops reading
// and closes the connection. The turn itself runs on the server until it ends or is stopped.
const makeTurn: Effect.Effect<TurnState, never, Scope.Scope> = Effect.gen(function* () {
  const history = yield* SubscriptionRef.make<ReadonlyArray<Exchange>>([])
  const began = yield* SubscriptionRef.make<number | undefined>(undefined)
  let partsAtTool = 0
  const sessionCosts = new Map<string, number>()
  let session: string | undefined
  const prompt = yield* SubscriptionRef.make("")
  const asked = yield* SubscriptionRef.make<Asked>({ _tag: "Words", text: "" })
  const mode = yield* SubscriptionRef.make<Mode>("plan")
  const effort = yield* SubscriptionRef.make<Effort | undefined>(undefined)
  const status = yield* SubscriptionRef.make<Status>({ _tag: "Connecting" })
  const steps = yield* SubscriptionRef.make<ReadonlyArray<Step>>([])
  const reply = yield* SubscriptionRef.make<ReadonlyArray<string>>([])
  const model = yield* SubscriptionRef.make("")
  const elapsed = yield* SubscriptionRef.make(0)
  let landed: Landed | undefined
  /** How many seconds the turn waited in the line before it began. That isn't work, so its times start after it. */
  let waited = 0
  const reading = yield* FiberHandle.make()

  // A tool still running when the turn ends never reports back: it ends with the turn.
  const settle = (state: Step["state"], at: number) =>
    Effect.andThen(
      SubscriptionRef.update(steps, (all) =>
        all.map((step) => (step.state === "running" ? { ...step, state, ended: at } : step)),
      ),
      SubscriptionRef.set(elapsed, at),
    )

  // Clears the newest turn's parts, keeping them in history first when they hold a turn.
  const next = (text: string, reads: Asked, asMode: Mode, requested: Model = "default", atEffort?: Effort, start?: number) =>
    Effect.gen(function* () {
      const was = yield* SubscriptionRef.get(prompt)
      if (was) {
        const exchange: Exchange = {
          began: yield* SubscriptionRef.get(began),
          asked: yield* SubscriptionRef.get(asked),
          mode: yield* SubscriptionRef.get(mode),
          effort: yield* SubscriptionRef.get(effort),
          status: yield* SubscriptionRef.get(status),
          steps: yield* SubscriptionRef.get(steps),
          reply: yield* SubscriptionRef.get(reply),
          model: yield* SubscriptionRef.get(model),
          elapsed: yield* SubscriptionRef.get(elapsed),
          landed,
        }
        yield* SubscriptionRef.update(history, (all) => [...all, exchange])
      }
      partsAtTool = 0
      session = undefined
      yield* SubscriptionRef.set(began, start)
      yield* SubscriptionRef.set(asked, reads)
      yield* SubscriptionRef.set(prompt, text)
      yield* SubscriptionRef.set(mode, asMode)
      yield* SubscriptionRef.set(effort, atEffort)
      yield* SubscriptionRef.set(status, { _tag: "Connecting" })
      yield* SubscriptionRef.set(steps, [])
      yield* SubscriptionRef.set(reply, [])
      yield* SubscriptionRef.set(model, requested === "default" ? "" : requested)
      yield* SubscriptionRef.set(elapsed, 0)
      landed = undefined
    })

  const apply = ({ at: written, event, began: start }: Entry): Effect.Effect<void> => {
    const at = written - waited
    switch (event._tag) {
      case "begun":
        waited = written
        return SubscriptionRef.update(began, (began) => began === undefined ? undefined : began + written * 1000)
      case "prompt":
        waited = 0
        return next(event.text, readPrompt(event), event.mode, event.model, event.effort, start)
      case "start":
        session = event.provider === "claude" ? event.session : undefined
        return Effect.andThen(SubscriptionRef.set(model, event.model), SubscriptionRef.set(status, { _tag: "Running", model: event.model }))
      case "text-start":
        return SubscriptionRef.update(reply, (parts) => [...parts, ""])
      case "text":
        return SubscriptionRef.update(reply, (parts) =>
          parts.length ? [...parts.slice(0, -1), parts[parts.length - 1] + event.text] : [event.text],
        )
      // Only steps move the trace's clock, so a token of the reply never redraws it.
      case "tool":
        return Effect.gen(function* () {
          const all = yield* SubscriptionRef.get(steps)
          const parts = yield* SubscriptionRef.get(reply)
          const narration = parts.slice(partsAtTool).join(" ").trim()
          const caption = all.length && narration.length < 80 && narration ? narration : undefined
          if (caption) yield* SubscriptionRef.set(reply, parts.slice(0, partsAtTool))
          else partsAtTool = parts.length
          yield* SubscriptionRef.set(elapsed, at)
          yield* SubscriptionRef.set(steps, [...all, {
            id: event.id, name: event.name, detail: event.detail, input: event.input, at, state: "running", caption,
          }])
        })
      case "tool-done":
        return Effect.andThen(
          SubscriptionRef.set(elapsed, at),
          SubscriptionRef.update(steps, (all) =>
            all.map((step) =>
              step.id === event.id ? { ...step, state: event.ok ? "done" : "failed", ended: at, output: event.output } : step,
            ),
          ),
        )
      case "waiting":
        return Effect.flatMap(SubscriptionRef.get(model), (model) => SubscriptionRef.set(status, { _tag: "Running", model, waiting: event.tasks }))
      case "done": {
        const { _tag, cost: total, ...result } = event
        // Claude reports cumulative API-equivalent cost, including on replay of old logs.
        const previous = session ? sessionCosts.get(session) ?? 0 : 0
        const cost = total === undefined || total < previous ? total : total - previous
        if (session && total !== undefined) sessionCosts.set(session, total)
        return Effect.andThen(settle(event.ok ? "done" : "failed", at), SubscriptionRef.set(status, { _tag: "Done", ...result, cost }))
      }
      case "failed":
        return Effect.andThen(settle("failed", at), SubscriptionRef.set(status, { _tag: "Failed", reason: event.reason, limit: event.limit }))
      case "landed":
        landed = event
        return Effect.void
      // The page reads the thread's name and the threads it created from its query.
      case "title":
      case "child":
      case "ask":
      case "passed":
      case "queued":
      case "plan":
      case "report":
      case "goal":
      case "asked":
      case "halted":
      case "spent":
      case "checked":
      case "merge":
      case "away":
      case "closed":
      case "crew":
      case "worked":
      case "aside":
      case "verdict":
      case "out":
        return Effect.void
    }
  }

  // Where the reader is: the thread, how many of its entries it applied, and how many turns ended.
  const position = yield* Ref.make({ id: "", seen: 0, ended: 0 })
  const read = (entry: Entry) =>
    Effect.andThen(
      Ref.update(position, (at) => ({ ...at, seen: at.seen + 1, ended: at.ended + (terminal(entry) ? 1 : 0) })),
      apply(entry),
    )

  // Only log entries advance the cursor. A failed connection never counts as a completed turn.
  const resume = (id: string, turns: number) => FiberHandle.run(reading,
    Ref.get(position).pipe(
      Effect.flatMap(({ seen, ended }) => Stream.runForEach(entries(id, turns - ended, seen), read)),
      // However often: the network can be away for long, and each try has its time.
      Effect.retry({ while: (reason) => reason === "silent" }),
      Effect.retry({ schedule: backoff, times: 5, while: (reason) => reason === "closed" }),
      Effect.catch((reason) => SubscriptionRef.set(status, {
        _tag: "Failed", reason: reason === "closed" ? "Could not reconnect to this turn. Reload to try again." : reason,
      })),
    ),
  )

  const watch = (id: string, turns: number) =>
    Effect.gen(function* () {
      const at = yield* Ref.get(position)
      // The same thread with a new turn, started here, in another tab or by the thread beside:
      // read on from the entries already drawn, so nothing on screen is drawn again.
      if (at.id === id) {
        if (at.ended >= turns) return
        return yield* resume(id, turns)
      }
      // Another thread: stop reading the previous one first, so none of its events land in this one.
      yield* FiberHandle.clear(reading)
      sessionCosts.clear()
      yield* Ref.set(position, { id, seen: 0, ended: 0 })
      yield* SubscriptionRef.set(prompt, "")
      yield* SubscriptionRef.set(history, [])
      yield* next("", { _tag: "Words", text: "" }, "plan")
      yield* resume(id, turns)
    })

  const missing = (id: string) => Effect.gen(function* () {
    if ((yield* Ref.get(position)).id !== id) return false
    yield* FiberHandle.clear(reading)
    return true
  })

  return { history, began, prompt, asked, mode, effort, status, steps, reply, model, elapsed, watch, missing, apply }
})

export class Turn extends Context.Service<Turn, TurnState>()("harness/Turn") {
  static readonly layer = Layer.effect(Turn, makeTurn)
}

/** The thread opened beside the page's own, at `?with=`: a second, separate reader. */
export class SideTurn extends Context.Service<SideTurn, TurnState>()("harness/SideTurn") {
  static readonly layer = Layer.effect(SideTurn, makeTurn)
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

/** How long a load may take before it is taken to hang and is started again, in milliseconds: first, and at most. */
const patience = { first: 10_000, most: 120_000 }

// ADEPTUS-WORKAROUND: invalidate ends the load that already runs and starts another. While changes come faster than a
// load takes, none ever finishes, and the page shows none of them.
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
      const { ask: readThreads, renew: renewThreads } = yield* paced(Thread, Effect.asVoid(Thread.invalidateAll))
      const refreshThreads = Effect.andThen(readWorkspace, readThreads)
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
              Match.when("tree", () => readWorkspace),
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
      }
    }),
  )
}
