import { Context, Effect, FiberHandle, Layer, Option, Queue, Schema, Stream, SubscriptionRef } from "effect"
import { Workspace } from "./threads"

/** What a turn reports, in order. The server builds them from Claude Code's output. */
export const TurnEvent = Schema.Union([
  Schema.TaggedStruct("start", { model: Schema.String, session: Schema.String }),
  Schema.TaggedStruct("text-start", {}),
  Schema.TaggedStruct("text", { text: Schema.String }),
  Schema.TaggedStruct("tool", { id: Schema.String, name: Schema.String, detail: Schema.String }),
  Schema.TaggedStruct("tool-done", { id: Schema.String, ok: Schema.Boolean }),
  Schema.TaggedStruct("done", {
    ok: Schema.Boolean,
    ms: Schema.Number,
    turns: Schema.Number,
    cost: Schema.optional(Schema.Number),
  }),
  Schema.TaggedStruct("failed", { reason: Schema.String }),
])
export type TurnEvent = typeof TurnEvent.Type
export const tags = ["start", "text-start", "text", "tool", "tool-done", "done", "failed"] as const

/** One event of a turn's log with when it happened, in seconds since the turn started. It is
 * the `data` of each server-sent event, whose name is the event's `_tag`. */
export const Entry = Schema.Struct({ at: Schema.Number, event: TurnEvent })
export type Entry = typeof Entry.Type
export const wire = Schema.fromJsonString(Entry)

export const eventsPath = (id: string) => "/api/turns/" + encodeURIComponent(id) + "/events"

export interface Step {
  readonly id: string
  readonly name: string
  readonly detail: string
  /** Seconds since the turn started when the tool was called. */
  readonly at: number
  /** Seconds since the turn started when the tool reported back, or the turn ended. */
  readonly ended?: number
  readonly state: "running" | "done" | "failed"
}

export type Status =
  | { readonly _tag: "Connecting" }
  | { readonly _tag: "Running"; readonly model: string }
  | { readonly _tag: "Done"; readonly ok: boolean; readonly ms: number; readonly turns: number; readonly cost?: number }
  | { readonly _tag: "Failed"; readonly reason: string }

const decode = Schema.decodeUnknownOption(wire)
const failed = (reason: string): Entry => ({ at: 0, event: { _tag: "failed", reason } })
const terminal = (entry: Entry) => entry.event._tag === "done" || entry.event._tag === "failed"

// The turn's log as the browser's EventSource reads it, from the first event. On a dropped
// connection the browser reconnects with Last-Event-ID and the server sends only what follows.
const entries = (id: string): Stream.Stream<Entry> =>
  Stream.callback<Entry>(
    Effect.fnUntraced(function* (queue) {
      const source = yield* Effect.acquireRelease(
        Effect.sync(() => new EventSource(eventsPath(id))),
        (source) => Effect.sync(() => source.close()),
      )
      const end = (entry: Entry) => {
        Queue.offerUnsafe(queue, entry)
        Queue.endUnsafe(queue)
      }
      const receive = (message: Event) => {
        const entry = message instanceof MessageEvent ? decode(message.data) : Option.none()
        if (Option.isNone(entry) || entry.value.event._tag !== message.type) {
          return end(failed("The server sent an unreadable event."))
        }
        // The last event closes the connection, so the browser doesn't reconnect to a finished turn.
        if (terminal(entry.value)) return end(entry.value)
        Queue.offerUnsafe(queue, entry.value)
      }
      for (const tag of tags) source.addEventListener(tag, receive)
      source.addEventListener("effect/http-api/stream/failure", () => end(failed("The server could not read this turn.")))
      source.onerror = () => {
        // Closed means the server refused or the turn is gone; otherwise the browser retries.
        if (source.readyState === EventSource.CLOSED) end(failed("This turn is not on the server any more."))
      }
    }),
  )

// ADEPTUS-WORKAROUND: a page service can't mark a query stale through a public API; `Cache` and
// `Loads` are exported only from `@adeptus/core/advanced`, so the type is derived from `invalidate`.
type RouterCache = Effect.Services<ReturnType<typeof Workspace.invalidate>>

/** The turn the page shows. Each part is its own ref, so a token redraws only the reply. */
export class Turn extends Context.Service<
  Turn,
  {
    readonly status: SubscriptionRef.SubscriptionRef<Status>
    readonly steps: SubscriptionRef.SubscriptionRef<ReadonlyArray<Step>>
    readonly reply: SubscriptionRef.SubscriptionRef<ReadonlyArray<string>>
    /** The model the CLI reported, once it has. */
    readonly model: SubscriptionRef.SubscriptionRef<string>
    /** Seconds since the turn started, as of its latest step or its end. */
    readonly elapsed: SubscriptionRef.SubscriptionRef<number>
    /** Reads turn `id` from its start, replacing whatever was shown. */
    readonly watch: (id: string) => Effect.Effect<void>
    /** Applies one entry of the log. */
    readonly apply: (entry: Entry) => Effect.Effect<void>
  }
>()("harness/Turn") {
  // Given with the page's `provides`: leaving the page closes the scope, which stops reading
  // and closes the connection. The turn itself runs on the server until it ends or is stopped.
  // The thread list shows each turn's state, so it is read again once a turn ends.
  static readonly layer = Layer.effect(
    Turn,
    Effect.flatMap(Effect.context<RouterCache>(), (router) =>
      makeTurn(Effect.provideContext(Effect.ignore(Workspace.invalidate({})), router)),
    ),
  )
}

/** Builds the service; `onEnd` runs once a turn's log is read to its end. */
export const makeTurn = (onEnd: Effect.Effect<void>) =>
  Effect.gen(function* () {
    const status = yield* SubscriptionRef.make<Status>({ _tag: "Connecting" })
    const steps = yield* SubscriptionRef.make<ReadonlyArray<Step>>([])
    const reply = yield* SubscriptionRef.make<ReadonlyArray<string>>([])
    const model = yield* SubscriptionRef.make("")
    const elapsed = yield* SubscriptionRef.make(0)
    const reading = yield* FiberHandle.make()

    // A tool still running when the turn ends never reports back: it ends with the turn.
    const settle = (state: Step["state"], at: number) =>
      Effect.andThen(
        SubscriptionRef.update(steps, (all) =>
          all.map((step) => (step.state === "running" ? { ...step, state, ended: at } : step)),
        ),
        SubscriptionRef.set(elapsed, at),
      )

    const apply = ({ at, event }: Entry): Effect.Effect<void> => {
      switch (event._tag) {
        case "start":
          return Effect.andThen(SubscriptionRef.set(model, event.model), SubscriptionRef.set(status, { _tag: "Running", model: event.model }))
        case "text-start":
          return SubscriptionRef.update(reply, (parts) => [...parts, ""])
        case "text":
          return SubscriptionRef.update(reply, (parts) =>
            parts.length ? [...parts.slice(0, -1), parts[parts.length - 1] + event.text] : [event.text],
          )
        // Only steps move the trace's clock, so a token of the reply never redraws it.
        case "tool":
          return Effect.andThen(
            SubscriptionRef.set(elapsed, at),
            SubscriptionRef.update(steps, (all) => [
              ...all,
              { id: event.id, name: event.name, detail: event.detail, at, state: "running" as const },
            ]),
          )
        case "tool-done":
          return Effect.andThen(
            SubscriptionRef.set(elapsed, at),
            SubscriptionRef.update(steps, (all) =>
              all.map((step) =>
                step.id === event.id ? { ...step, state: event.ok ? "done" : "failed", ended: at } : step,
              ),
            ),
          )
        case "done": {
          const { _tag, ...result } = event
          return Effect.andThen(settle(event.ok ? "done" : "failed", at), SubscriptionRef.set(status, { _tag: "Done", ...result }))
        }
        case "failed":
          return Effect.andThen(settle("failed", at), SubscriptionRef.set(status, { _tag: "Failed", reason: event.reason }))
      }
    }

    const watch = (id: string) =>
      Effect.gen(function* () {
        // Stop reading the previous turn first, so none of its events land in this one.
        yield* FiberHandle.clear(reading)
        yield* SubscriptionRef.set(status, { _tag: "Connecting" })
        yield* SubscriptionRef.set(steps, [])
        yield* SubscriptionRef.set(reply, [])
        yield* SubscriptionRef.set(model, "")
        yield* SubscriptionRef.set(elapsed, 0)
        yield* FiberHandle.run(
          reading,
          Stream.runForEach(entries(id), apply).pipe(
            Effect.andThen(onEnd),
          ),
        )
      })

    return { status, steps, reply, model, elapsed, watch, apply }
  })

