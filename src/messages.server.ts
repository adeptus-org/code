import { Effect, Layer, Option, Schema } from "effect"
import { McpProtocol, McpServer, Tool, Toolkit } from "effect/ai"
import { HttpServerRequest } from "effect/http"
import { ServerOrigin, Turns } from "./turns.server"

// The tools each turn's Claude Code CLI gets for talking to the other threads. The CLI sends
// its turn's token with every call, which says which thread is calling: a turn can only speak
// for its own thread, and only while it runs.

const SendMessage = Tool.make("send_message", {
  description:
    "Send a message to another thread of this Adeptus Code workspace. It arrives there as the next prompt, " +
    "and that thread's agent answers it in its own turn, and can message you back the same way. " +
    "Use it when the user asks you to hand work to, ask or tell another thread. It changes no files, so it works in plan mode. " +
    "Agents can pass at most 3 messages between threads before the user has to send the next one.",
  parameters: Schema.Struct({
    thread: Schema.String.annotate({ description: "The id of the thread to message, from list_threads." }),
    text: Schema.String.check(Schema.isNonEmpty()).annotate({ description: "The message, written for the other agent." }),
  }),
  success: Schema.String,
  failure: Schema.String,
  failureMode: "return",
  // Read on each call: the server entry gives a request its services, Turns among them.
  dependencies: [HttpServerRequest.HttpServerRequest, Turns],
  // Read-only as far as this machine goes: it changes no file, so plan mode, which allows only
  // such tools, lets a planning thread talk to the others.
}).annotate(Tool.Readonly, true)

const ListThreads = Tool.make("list_threads", {
  description: "List the other threads of this workspace that you can message, newest first.",
  success: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String, state: Schema.String })),
  failure: Schema.String,
  failureMode: "return",
  dependencies: [HttpServerRequest.HttpServerRequest, Turns],
}).annotate(Tool.Readonly, true)

const Messaging = Toolkit.make(SendMessage, ListThreads)

const bearer = /^Bearer (\S+)$/

/** The calling turn's token, and the server's own address for any turn the call starts. */
const calling = Effect.map(HttpServerRequest.HttpServerRequest, (request) => ({
  token: Option.getOrElse(Option.fromNullishOr(bearer.exec(request.headers["authorization"] ?? "")?.[1]), () => ""),
  origin: Option.getOrElse(
    Option.map(Option.fromNullishOr(request.headers["host"]), (host) => "http://" + host),
    () => "http://localhost:5176",
  ),
}))

const handlers = Messaging.toLayer(
  Effect.succeed(
    Messaging.of({
      send_message: ({ thread, text }) =>
        Effect.gen(function* () {
          const { token, origin } = yield* calling
          const turns = yield* Turns
          yield* turns.message(token, thread, text).pipe(Effect.provideService(ServerOrigin, origin))
          return "Sent. The thread answers it in a turn of its own."
        }),
      list_threads: () =>
        Effect.gen(function* () {
          const { token } = yield* calling
          const turns = yield* Turns
          const threads = yield* turns.others(token)
          return threads.map(({ id, title, state }) => ({ id, title: title.split("\n")[0]!.trim(), state }))
        }),
    }),
  ),
)

/** The messaging tools, at `/api/mcp`, for the CLI of each running turn. The server runs in this
 * layer's scope; the routes it adds are all it gives the server entry. */
export const messagingRoutes = Layer.effectDiscard(
  Layer.build(
    McpServer.layerHttp({
      name: "adeptus-code",
      version: "1.0.0",
      instructions: "Tools for messaging the other threads of this Adeptus Code workspace.",
      path: "/api/mcp",
      protocols: [McpProtocol.v2025_11_25, McpProtocol.v2025_06_18, McpProtocol.v2025_03_26],
      registrations: McpServer.toolkit(Messaging).pipe(Layer.provide(handlers)),
    }),
  ),
)
