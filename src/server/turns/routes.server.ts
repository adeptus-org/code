import { Effect, Layer, Option, Schema, Stream } from "effect"
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiError, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { Accounts } from "../agents/accounts.server"
import { WorkingTree } from "../git/tree.server"
import { alive, aliveEvery, feeds, pulsesWire, shortened, tags, wire } from "../../model/turn"
import type { Pulses } from "../../model/threads"
import { Turns } from "./turns.server"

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
      return Stream.map(log.value, ({ id, entry }) => ({ id, event: entry.event._tag, data: shortened(entry) })).pipe(Stream.merge(signs, { haltStrategy: "left" }))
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
