import { Clock, Context, Duration, Effect, Fiber, Layer, Option, Ref, Schema, Stream, SubscriptionRef } from "effect"
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiError, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { claudeCommand, claudeTurn } from "./claude.server"
import { tags, wire, type Entry, type TurnEvent } from "./turn"
import type { ThreadState, ThreadSummary } from "./threads"

interface Log {
  readonly entries: ReadonlyArray<Entry>
  /** True once the last entry, `done` or `failed`, is in. */
  readonly over: boolean
}
interface Run {
  readonly prompt: string
  readonly log: SubscriptionRef.SubscriptionRef<Log>
  /** How many connections are reading the log now. */
  readonly readers: SubscriptionRef.SubscriptionRef<number>
  readonly fiber: Fiber.Fiber<void>
}

const stateOf = ({ entries, over }: Log): ThreadState => {
  const last = entries.at(-1)?.event
  if (last?._tag === "done") return last.ok ? "done" : "failed"
  if (last?._tag === "failed") return last.reason.startsWith("Stopped") ? "stopped" : "failed"
  return over ? "failed" : "running"
}

/** How many finished turns the server keeps for readers who come back. */
const kept = 20

export interface TurnsOptions {
  /** The CLI to run, for tests. */
  readonly command?: ReadonlyArray<string>
  /** How long a stopped CLI gets before SIGKILL. */
  readonly grace?: number
  /** How long a turn may run with nobody reading it before the server stops it. */
  readonly idleAfter?: Duration.Input
}

export const makeTurns = ({ command = claudeCommand, grace, idleAfter = "5 minutes" }: TurnsOptions = {}) =>
  Effect.gen(function* () {
    // The layer's scope owns every turn: releasing the app's services stops them.
    const scope = yield* Effect.scope
    const runs = new Map<string, Run>()
    const busy = yield* Ref.make(false)
    // Counts every start and end, so a reader of the thread list knows when to read it again.
    const version = yield* SubscriptionRef.make(0)
    const changed = SubscriptionRef.update(version, (n) => n + 1)

    const start = Effect.fn("Turns.start")(function* (prompt: string) {
      // One turn at a time per server, so a second tab doesn't spend the subscription twice.
      if (yield* Ref.getAndSet(busy, true)) return yield* Effect.fail("Another turn is running. Wait for it, or stop it.")
      const id = crypto.randomUUID()
      const log = yield* SubscriptionRef.make<Log>({ entries: [], over: false })
      const readers = yield* SubscriptionRef.make(0)
      const began = yield* Clock.currentTimeMillis
      const append = (event: TurnEvent) =>
        Effect.flatMap(Clock.currentTimeMillis, (now) =>
          SubscriptionRef.update(log, (was) => ({ ...was, entries: [...was.entries, { at: (now - began) / 1000, event }] })),
        )
      const until = (ready: (count: number) => boolean) =>
        SubscriptionRef.changes(readers).pipe(Stream.filter(ready), Stream.take(1), Stream.runDrain)
      // Ends once nobody has read the turn for `idleAfter`. A reader who comes back in time resets it.
      const forgotten = Effect.gen(function* () {
        while (true) {
          yield* until((count) => count === 0)
          const idle = yield* Effect.raceFirst(
            Effect.as(Effect.sleep(idleAfter), true),
            Effect.as(until((count) => count > 0), false),
          )
          if (idle) return
        }
      })
      const work = Stream.runForEach(claudeTurn(prompt, process.cwd(), command, grace), append)
      const fiber = yield* Effect.raceFirst(
        Effect.as(work, Option.none<string>()),
        Effect.as(forgotten, Option.some("Stopped because nobody had this turn open.")),
      ).pipe(
        // The losing side is interrupted, which stops the CLI when the turn was forgotten.
        Effect.flatMap(Option.match({ onNone: () => Effect.void, onSome: (reason) => append({ _tag: "failed", reason }) })),
        Effect.onInterrupt(() => append({ _tag: "failed", reason: "Stopped." })),
        Effect.ensuring(
          Effect.andThen(SubscriptionRef.update(log, (was) => ({ ...was, over: true })), Ref.set(busy, false)).pipe(
            Effect.andThen(changed),
          ),
        ),
        Effect.forkIn(scope),
      )
      runs.set(id, { prompt, log, readers, fiber })
      for (const [old, run] of runs) {
        if (runs.size <= kept) break
        if (run.fiber.pollUnsafe() !== undefined) runs.delete(old)
      }
      yield* changed
      return id
    })

    const find = (id: string) => Option.fromUndefinedOr(runs.get(id))

    /** Turn `id`'s log after the first `after` entries, numbered from 1, ending with its last entry. */
    const read = (id: string, after: number) =>
      Option.map(find(id), ({ log, readers }) => {
        let sent = after
        const counted = Effect.acquireRelease(SubscriptionRef.update(readers, (n) => n + 1), () =>
          SubscriptionRef.update(readers, (n) => n - 1),
        )
        const entries = SubscriptionRef.changes(log).pipe(
          Stream.takeUntil((state) => state.over),
          Stream.flatMap((state) => {
            const fresh = state.entries.slice(sent).map((entry, i) => ({ id: String(sent + i + 1), entry }))
            sent = Math.max(sent, state.entries.length)
            return Stream.fromIterable(fresh)
          }),
        )
        // Counts as a reader while the connection is open, so a watched turn is never idle.
        return Stream.unwrap(Effect.as(counted, entries))
      })

    const stop = (id: string) =>
      Option.match(find(id), {
        onNone: () => Effect.fail("This turn is not on the server any more."),
        onSome: ({ fiber }) => Effect.asVoid(Fiber.interrupt(fiber)),
      })

    const summary = (id: string, run: Run) =>
      Effect.map(SubscriptionRef.get(run.log), (log): ThreadSummary => ({ id, prompt: run.prompt, state: stateOf(log) }))

    /** Every turn the server still keeps, newest first. */
    const list = Effect.suspend(() => Effect.forEach([...runs].reverse(), ([id, run]) => summary(id, run)))
    const get = (id: string) => Option.map(find(id), (run) => summary(id, run))

    /** The list's version now, then each time a turn starts or ends. */
    const changes = SubscriptionRef.changes(version)

    return { start, read, stop, list, get, changes }
  })

/** The turns this server is running or has run, built once for the server in `appLayer`. */
export class Turns extends Context.Service<Turns, Effect.Success<ReturnType<typeof makeTurns>>>()("harness/Turns") {
  static readonly layer = Layer.effect(Turns, makeTurns())
}

const cursor = Schema.decodeUnknownOption(Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)))

const events = HttpApiEndpoint.get("events", "/api/turns/:id/events", {
  params: { id: Schema.String },
  success: HttpApiSchema.StreamSse({
    events: Schema.Struct({ id: Schema.String, event: Schema.Literals(tags), data: wire }),
    keepAlive: "15 seconds",
  }),
  error: HttpApiError.NotFound,
})
// Says only that the thread list changed; the browser reads the list itself.
const changes = HttpApiEndpoint.get("changes", "/api/threads/events", {
  success: HttpApiSchema.StreamSse({
    events: Schema.Struct({ id: Schema.String, event: Schema.Literals(["changed"]), data: Schema.NumberFromString }),
    keepAlive: "15 seconds",
  }),
})
const api = HttpApi.make("harness").add(HttpApiGroup.make("turns").add(events).add(changes))

// Turns comes from appLayer, read on each request, so every reader sees the same turns.
const handlers = HttpApiBuilder.group(api, "turns", (group) =>
  group.handle("events", ({ params, request }) =>
    Effect.gen(function* () {
      const turns = yield* Turns
      // A browser that lost the connection resumes after the last event it saw.
      const after = Option.getOrElse(cursor(request.headers["last-event-id"]), () => 0)
      const log = turns.read(params.id, after)
      if (Option.isNone(log)) return yield* new HttpApiError.NotFound()
      return Stream.map(log.value, ({ id, entry }) => ({ id, event: entry.event._tag, data: entry }))
    }),
  ).handle("changes", () =>
    Effect.gen(function* () {
      const turns = yield* Turns
      return Stream.map(turns.changes, (version) => ({ id: String(version), event: "changed" as const, data: version }))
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
const sameApp = HttpRouter.middleware((app) =>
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
 * GET /api/threads/events: an event each time a turn starts or ends, for the thread list. */
export const routes = HttpApiBuilder.layer(api).pipe(
  Layer.provide(handlers),
  Layer.provide(HttpServer.layerServices),
  Layer.provide(sameApp),
)
