import { Effect, Layer, Option, Schema } from "effect"
import { McpProtocol, McpServer, Tool, Toolkit } from "effect/ai"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { guardPath } from "./guard.server"
import { Effort, Mode, Model } from "./threads"
import { ServerOrigin, Turns } from "./turns.server"

// The tools each turn's Claude Code CLI gets for talking to the other threads. The CLI sends
// its turn's token with every call, which says which thread is calling: a turn can only speak
// for its own thread, and only while it runs.

const SendMessage = Tool.make("send_message", {
  description:
    "Send a message to another thread of this Adeptus Code workspace. It arrives there as the next prompt, " +
    "and that thread's agent answers it in its own turn, and can message you back the same way. " +
    "A busy thread queues the message. Do not resend a queued message. " +
    "Agents can pass at most 3 messages between threads before the user has to send the next one. " +
    "A message to a thread you created is another job for it: it doesn't count, and the result comes back to you.",
  parameters: Schema.Struct({
    thread: Schema.String.annotate({ description: "The id of the thread to message, from list_threads." }),
    text: Schema.String.check(Schema.isNonEmpty()).annotate({ description: "The message, written for the other agent." }),
  }),
  success: Schema.String,
  failure: Schema.String,
  failureMode: "return",
  // Read on each call: the server entry gives a request its services, Turns among them.
  dependencies: [HttpServerRequest.HttpServerRequest, Turns],
})

const CreateThread = Tool.make("create_thread", {
  description:
    "Create a thread of this Adeptus Code workspace and give it a job, such as planning, building or checking one thing. " +
    "It works on its own while you do, with a separate context. Its final reply comes back to you as your next prompt. " +
    "In build mode it gets its own git worktree, made from the last commit: it can't see uncommitted edits, so commit what it needs first. " +
    "What it commits is merged into the main checkout when its turn ends, if the checks pass. Otherwise its result says why not. " +
    "To give the same thread more work, such as a failed check to fix, use send_message with its id.",
  parameters: Schema.Struct({
    title: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(80)).annotate({ description: "A short name for the thread, shown in the sidebar." }),
    brief: Schema.String.check(Schema.isNonEmpty()).annotate({
      description: "The job, written for an agent that has not seen this conversation: the goal, what is known, the limits, and what to report back.",
    }),
    model: Schema.optionalKey(Model).annotate({ description: "The model to use: claude-opus-5-6, sonnet and haiku are Claude, the gpt- models are Codex. Leave it out to use yours." }),
    effort: Schema.optionalKey(Effort).annotate({ description: "How hard the thread thinks, from low to max. Codex runs max as xhigh. Leave it out to use yours." }),
    mode: Schema.optionalKey(Mode.pick(["plan", "build"])).annotate({ description: "plan only reads; build can also edit files and run commands. Leave it out to use yours." }),
  }),
  success: Schema.Struct({ id: Schema.String, note: Schema.String }),
  failure: Schema.String,
  failureMode: "return",
  dependencies: [HttpServerRequest.HttpServerRequest, Turns],
})

const ListThreads = Tool.make("list_threads", {
  description: "List the other threads of this workspace that you can message, newest first.",
  success: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String, state: Schema.String })),
  failure: Schema.String,
  failureMode: "return",
  dependencies: [HttpServerRequest.HttpServerRequest, Turns],
}).annotate(Tool.Readonly, true)

const AskUser = Tool.make("ask_user", {
  description:
    "Ask the user for a decision that is theirs, such as one your instructions reserve for them. It appears in their inbox, " +
    "where they can pick an answer with one tap, often from a phone and without having read this thread. " +
    "Decide everything else yourself. A thread has one open question: asking again replaces it, so put what you need into one. " +
    "Say the question in your final reply too. Their answer arrives as your next prompt.",
  parameters: Schema.Struct({
    question: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(600)).annotate({
      description: "The question, with what they need to know to decide, in plain words. One to three sentences.",
    }),
    recommended: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(160)).annotate({
      description: "The answer you recommend, as the user would write it and clear on its own, such as \"Yes, publish 0.6.0 to npm\".",
    }),
    others: Schema.optionalKey(Schema.Array(Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(160))).check(Schema.isMaxLength(3))).annotate({
      description: "Up to 3 other answers, written the same way. They can always write their own.",
    }),
  }),
  success: Schema.String,
  failure: Schema.String,
  failureMode: "return",
  dependencies: [HttpServerRequest.HttpServerRequest, Turns],
  // It changes no files. Claude Code refuses any tool without this in Plan.
}).annotate(Tool.Readonly, true)

const Messaging = Toolkit.make(SendMessage, CreateThread, ListThreads, AskUser)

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
          return yield* turns.message(token, thread, text).pipe(Effect.provideService(ServerOrigin, origin))
        }),
      create_thread: (job) =>
        Effect.gen(function* () {
          const { token, origin } = yield* calling
          const turns = yield* Turns
          return yield* turns.create(token, job).pipe(Effect.provideService(ServerOrigin, origin))
        }),
      ask_user: ({ others = [], ...question }) =>
        Effect.gen(function* () {
          const { token } = yield* calling
          return yield* (yield* Turns).ask(token, { ...question, others })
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

const HeldCommand = HttpServerRequest.schemaBodyJson(Schema.Struct({ tool_input: Schema.Struct({ command: Schema.String }) }))

/** Answers the hook that asks before each shell command of a running turn. Whatever isn't let
 * through is refused, with what to tell the agent. */
export const guardRoute = HttpRouter.add("POST", guardPath, Effect.gen(function* () {
  const { token } = yield* calling
  const { tool_input } = yield* Effect.mapError(HeldCommand, () => "Adeptus Code could not read this command, so it did not run.")
  yield* (yield* Turns).guard(token, tool_input.command)
  return HttpServerResponse.empty()
}).pipe(Effect.catch((reason) => Effect.succeed(HttpServerResponse.text(reason, { status: 403 })))))

/** The messaging tools, at `/api/mcp`, for the CLI of each running turn. The server runs in this
 * layer's scope; the routes it adds are all it gives the server entry. */
export const messagingRoutes = Layer.effectDiscard(
  Layer.build(
    McpServer.layerHttp({
      name: "adeptus-code",
      version: "1.0.0",
      instructions: "Tools for creating and messaging the other threads of this Adeptus Code workspace, and for asking the user to decide.",
      path: "/api/mcp",
      protocols: [McpProtocol.v2025_11_25, McpProtocol.v2025_06_18, McpProtocol.v2025_03_26],
      registrations: McpServer.toolkit(Messaging).pipe(Layer.provide(handlers)),
    }),
  ),
)
