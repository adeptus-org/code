import { Effect, Layer, Option, Schema } from "effect"
import { McpProtocol, McpServer, Tool, Toolkit } from "effect/ai"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { guardPath, patchedFiles } from "../agents/guard.server"
import { Effort, Mode, Model } from "../../model/threads"
import { messagingPath, ServerOrigin, Turns } from "./turns.server"

// The tools each turn's Claude Code CLI gets for talking to the other threads. The CLI sends
// its turn's token with every call, which says which thread is calling: a turn can only speak
// for its own thread, and only while it runs.

const SendMessage = Tool.make("send_message", {
  description:
    "Send a message to another thread of this Adeptus Code workspace. It arrives there as the next prompt, " +
    "and that thread's agent answers it in its own turn, and can message you back the same way. " +
    "A busy thread queues the message. Do not resend a queued message. " +
    "Agents can pass at most 3 messages between threads before the user has to send the next one. " +
    "A message to a thread you created is another job for it: it doesn't count, and the result comes back to you. " +
    "If such a thread is at work, it reads the message at its next step and goes on with both, so send what it has to know as soon as you know it. " +
    "Call stop_helper first only when it must not take that step. " +
    "Where helpers share a worktree, it takes its place in their line, and you are told for whom it waits.",
  parameters: Schema.Struct({
    thread: Schema.String.annotate({ description: "The id of the thread to message, from list_threads." }),
    text: Schema.String.check(Schema.isNonEmpty()).annotate({ description: "The message, written for the other agent." }),
    needs_reply: Schema.Boolean.annotate({ description: "true when you can't go on without its answer. The user then sees that you wait for that thread. false for everything else." }),
    passes_on: Schema.optionalKey(Schema.Array(Schema.Number)).annotate({ description: "Leave it out unless this tool asks for it. The numbers of the user's messages that this text passes on, such as [2]. [] when it passes on none of them." }),
  }),
  success: Schema.String,
  failure: Schema.String,
  failureMode: "return",
  // Read on each call: the server entry gives a request its services, Turns among them.
  dependencies: [HttpServerRequest.HttpServerRequest, Turns],
})

/** The tool, as it works for a thread in the main checkout, or for one whose conversation has a branch of its own. */
const createThread = (branched: boolean) => Tool.make("create_thread", {
  description:
    "Create a thread of this Adeptus Code workspace and give it one of the jobs of your crew, such as building or testing one thing. " +
    "It works on its own while you do, with a separate context. Its final reply comes back to you as your next prompt. " +
    (branched
      ? "It works in your worktree, on your branch. Builders, testers and reviewers need the files there to stay still, so one works at a time and the others wait in line: in the order of your plan's steps, and then those without a step in the order you created them. " +
        "The server starts each by itself once the one before is done, and this tool says for whom it waits. Commit or undo your own edits first, since a helper starts only from committed work, and change no files while one works. " +
        "A builder commits on your branch, and then the server runs the type check and the automatic tests. If they fail, it gets its work back before the next one starts. Nothing reaches the main branch: only the user merges the conversation there. " +
        "In plan mode it only reads, and works beside the others without waiting. "
      : "In build mode it gets its own git worktree, made from the last commit: it can't see uncommitted edits, so commit what it needs first. " +
        "What it commits is merged into the main checkout when its turn ends, if the checks pass. Otherwise its result says why not. For a job that only reads and runs, such as tester, nothing is merged. ") +
    "To give the same thread more work, such as a failed check to fix, use send_message with its id. " +
    "Before you start more than one, write the plan with set_plan.",
  parameters: Schema.Struct({
    title: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(80)).annotate({ description: "A short name for the thread, shown in the sidebar." }),
    brief: Schema.String.check(Schema.isNonEmpty()).annotate({
      description: "The job, written for an agent that has not seen this conversation: the goal, what is known, the limits, and what to report back.",
    }),
    goals: Schema.Array(Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(200))).check(Schema.isMinLength(1), Schema.isMaxLength(20)).annotate({
      description: "The results you expect, which the thread marks as it reaches them and the user sees. Make each one checkable and short, such as \"The theme stays after a reload\". Aim for 7 or fewer: with more, consider splitting the job.",
    }),
    files: Schema.Array(Schema.String).annotate({
      description: "The files and folders it may change, from the repository's root, such as [\"src/theme.ts\", \"docs\"]. You are told when it changes another. Leave the list empty when you can't know them.",
    }),
    job: Schema.String.check(Schema.isNonEmpty()).annotate({ description: "The job it is started for, by its id, such as \"builder\" or \"tester\". Your instructions list those that the user has turned on. Any other is refused." }),
    step: Schema.optionalKey(Schema.Number).annotate({ description: "The number of the step in your plan that it does." }),
    model: Schema.optionalKey(Model).annotate({ description: "The model to use: claude-opus-5-6, claude-sonnet-5-6, sonnet (which is Sonnet 5.5) and haiku are Claude, the gpt- models are Codex. One that the user set for the job wins over this. Leave it out to use that one, or else yours." }),
    effort: Schema.optionalKey(Effort).annotate({ description: "How hard the thread thinks, from low to max. Codex runs max as xhigh. One that the user set for the job wins over this. Leave it out to use that one, or else yours." }),
    mode: Schema.optionalKey(Mode.pick(["plan", "build"])).annotate({ description: "plan only reads; build can also edit files and run commands. Leave it out to use yours. A job that only reads and runs is always in build, without the tools that edit files." }),
  }),
  success: Schema.Struct({ id: Schema.String, note: Schema.String }),
  failure: Schema.String,
  failureMode: "return",
  dependencies: [HttpServerRequest.HttpServerRequest, Turns],
})

const turnTool = { failure: Schema.String, failureMode: "return" as const, dependencies: [HttpServerRequest.HttpServerRequest, Turns] }
const helperId = Schema.String.annotate({ description: "The id of a thread you created." })

const SetPlan = Tool.make("set_plan", {
  description:
    "Write the steps of your plan, in the order they can be done, before you start helpers with create_thread. The user watches the work by these steps. " +
    "Call it again with all of the steps when the plan changes or you finish a step yourself, and keep the titles of those that a helper already has.",
  parameters: Schema.Struct({
    steps: Schema.Array(Schema.Struct({
      title: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(80)).annotate({ description: "What gets done, in a few words, such as \"Save preferences between visits\"." }),
      based_on: Schema.Array(Schema.Number).annotate({ description: "The numbers of the earlier steps that it needs first, counted from 1. Empty when it needs none." }),
      done: Schema.optionalKey(Schema.Boolean).annotate({ description: "true for a step you did yourself, also when you finished it for a helper. The others are marked for you." }),
    })).check(Schema.isMinLength(1), Schema.isMaxLength(40)).annotate({ description: "All steps, also those you do yourself." }),
  }),
  success: Schema.String,
  ...turnTool,
  // It changes no files, and a plan needs it.
}).annotate(Tool.Readonly, true)

const Report = Tool.make("report", {
  description:
    "Tell the user how your crew stands: who is fine, who isn't, and what you already did about it. It shows above the crew and replaces your last report. " +
    "Call it when results of your helpers arrive, and when you are told that a helper is in trouble. With more than 7 steps in your plan, start with how many are done and how many are running.",
  parameters: Schema.Struct({
    text: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(240)).annotate({
      description: "Two sentences at most, 240 characters, with helpers by their names. Such as \"Theme switch is steady and Settings tests is waiting. Saved preferences is going in circles, so I gave it the type it was missing.\"",
    }),
  }),
  success: Schema.String,
  ...turnTool,
}).annotate(Tool.Readonly, true)

const StopHelper = Tool.make("stop_helper", {
  description:
    "Stop the running turn of a thread you created, for example because it goes the wrong way. It keeps its files and what it knows, and send_message starts its next turn. " +
    "You get no result for the turn you stopped. One that waits in line leaves it, and has changed nothing.",
  parameters: Schema.Struct({ thread: helperId }),
  success: Schema.String,
  ...turnTool,
})

const SetAside = Tool.make("set_aside", {
  description:
    "Take the work of a builder you created back out of your branch, when it is stuck and the helpers that wait for it can go on without it. " +
    "The server commits what it left unfinished and reverts all of its commits, so the history keeps them, and then the next one in line starts. " +
    "If later commits changed the same lines, nothing changes and you are told. Try to unblock it with send_message first. Only for a conversation that has a branch of its own.",
  parameters: Schema.Struct({ thread: helperId }),
  success: Schema.String,
  ...turnTool,
})

const ChangeModel = Tool.make("change_model", {
  description:
    "Have a thread you created go on with another model, because the plan of its own ran out or isn't connected. Only once the user has picked that model: ask them with ask_user first. " +
    "It keeps its place in the line, its files and what it did. With the model it already has, it tries that again now. Without this tool it goes on by itself once its plan is back.",
  parameters: Schema.Struct({
    thread: helperId,
    model: Model.annotate({ description: "The model that the user picked: claude-opus-5-6, claude-sonnet-5-6, sonnet (which is Sonnet 5.5) and haiku are Claude, the gpt- models are Codex." }),
    effort: Schema.optionalKey(Effort).annotate({ description: "How hard it thinks, from low to max. Leave it out to keep what it has." }),
  }),
  success: Schema.String,
  ...turnTool,
})

const GoalDone = Tool.make("goal_done", {
  description: "Mark one of the goals of your job as reached, once you have checked that it is. The thread that gave you the job and the user see it.",
  parameters: Schema.Struct({ goal: Schema.Number.annotate({ description: "The goal's number, from 1, as your job lists it." }) }),
  success: Schema.String,
  ...turnTool,
}).annotate(Tool.Readonly, true)

const Verdict = Tool.make("verdict", {
  description:
    "Say whether what you were asked to test or review passes. Call it once, at the end of each turn: a turn that ends without it is no pass. " +
    "Fail it only for something that has to be fixed before the user gets this work. When all you found is minor, pass it and name that in your reply.",
  parameters: Schema.Struct({
    pass: Schema.Boolean.annotate({ description: "true when it can go on as it is, false when something has to be fixed first." }),
    text: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(400)).annotate({ description: "What is wrong, in a sentence or two of plain words, since the user reads it too. For a pass, what you checked. The steps to see it belong in your final reply." }),
  }),
  success: Schema.String,
  ...turnTool,
}).annotate(Tool.Readonly, true)

const ReopenGoal = Tool.make("reopen_goal", {
  description: "Undo that a thread you created marked a goal as reached, when you found that it isn't.",
  parameters: Schema.Struct({ thread: helperId, goal: Schema.Number.annotate({ description: "The goal's number, from 1." }) }),
  success: Schema.String,
  ...turnTool,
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

const Devtools = Tool.make("devtools", {
  description:
    "Call a tool of the Adeptus DevTools, which inspect and drive the app of your dev server in an open browser tab: navigations, loaders, queries, console and bottlenecks. " +
    "Start the dev server and open its page in your browser first. Call this without `tool` to list the tools and their arguments.",
  parameters: Schema.Struct({
    tool: Schema.optionalKey(Schema.String.annotate({ description: "The DevTools tool to call, such as \"list_tabs\" or \"get_bottleneck\"." })),
    arguments: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown).annotate({ description: "Its arguments, such as {\"href\": \"/\"} for \"navigate\"." })),
  }),
  success: Schema.String,
  ...turnTool,
})

const messaging = (branched: boolean) => Toolkit.make(SendMessage, createThread(branched), ListThreads, AskUser, SetPlan, Report, StopHelper, SetAside, ChangeModel, GoalDone, Verdict, ReopenGoal, Devtools)

const bearer = /^Bearer (\S+)$/

/** The calling turn's token, and the server's own address for any turn the call starts. */
const calling = Effect.map(HttpServerRequest.HttpServerRequest, (request) => ({
  token: Option.getOrElse(Option.fromNullishOr(bearer.exec(request.headers["authorization"] ?? "")?.[1]), () => ""),
  origin: Option.getOrElse(
    Option.map(Option.fromNullishOr(request.headers["host"]), (host) => "http://" + host),
    () => "http://localhost:5176",
  ),
}))

type Messaging = ReturnType<typeof messaging>
const handlers = (tools: Messaging) => tools.toLayer(
  Effect.succeed(
    tools.of({
      send_message: ({ thread, text, needs_reply, passes_on }) =>
        Effect.gen(function* () {
          const { token, origin } = yield* calling
          const turns = yield* Turns
          return yield* turns.message(token, thread, text, needs_reply, passes_on).pipe(Effect.provideService(ServerOrigin, origin))
        }),
      create_thread: (helper) =>
        Effect.gen(function* () {
          const { token, origin } = yield* calling
          const turns = yield* Turns
          return yield* turns.create(token, helper).pipe(Effect.provideService(ServerOrigin, origin))
        }),
      set_plan: ({ steps }) => Effect.flatMap(calling, ({ token }) => Effect.flatMap(Turns, (turns) => turns.setPlan(token, steps))),
      report: ({ text }) => Effect.flatMap(calling, ({ token }) => Effect.flatMap(Turns, (turns) => turns.report(token, text))),
      goal_done: ({ goal }) => Effect.flatMap(calling, ({ token }) => Effect.flatMap(Turns, (turns) => turns.goalDone(token, goal))),
      verdict: ({ pass, text }) => Effect.flatMap(calling, ({ token }) => Effect.flatMap(Turns, (turns) => turns.verdict(token, pass, text))),
      devtools: ({ tool, arguments: input }) => Effect.flatMap(calling, ({ token }) => Effect.flatMap(Turns, (turns) => turns.devtools(token, tool, input))),
      reopen_goal: ({ thread, goal }) => Effect.flatMap(calling, ({ token }) => Effect.flatMap(Turns, (turns) => turns.reopenGoal(token, thread, goal))),
      stop_helper: ({ thread }) => Effect.flatMap(calling, ({ token, origin }) => Effect.flatMap(Turns, (turns) => turns.stopHelper(token, thread).pipe(Effect.provideService(ServerOrigin, origin)))),
      set_aside: ({ thread }) => Effect.flatMap(calling, ({ token, origin }) => Effect.flatMap(Turns, (turns) => turns.setAside(token, thread).pipe(Effect.provideService(ServerOrigin, origin)))),
      change_model: ({ thread, model, effort }) => Effect.flatMap(calling, ({ token, origin }) => Effect.flatMap(Turns, (turns) => turns.changeModel(token, thread, model, effort).pipe(Effect.provideService(ServerOrigin, origin)))),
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
          return threads.map(({ id, title, state, inLine, stuck, limit, parent }) => ({ id, title: title.split("\n")[0]!.trim(), state: limit && parent ? "waiting, because its plan ran out" : inLine ? "waiting in line" : stuck ? state + ", its work isn't finished" : state }))
        }),
    }),
  ),
)

const text = Schema.optional(Schema.String)
const HeldCommand = HttpServerRequest.schemaBodyJson(Schema.Struct({ tool_name: text, tool_input: Schema.Struct({ command: text, file_path: text, notebook_path: text }), cwd: text }))
/** The tools that change files. Codex gives its patch where a shell command would be. */
const edits = /^(Edit|Write|MultiEdit|NotebookEdit|apply_patch)$/

/** Answers the hook that asks before each shell command of a running turn, and before each edit. Whatever isn't let
 * through is refused, with what to tell the agent. */
export const guardRoute = HttpRouter.add("POST", guardPath, Effect.gen(function* () {
  const { token } = yield* calling
  const { tool_name = "", tool_input, cwd } = yield* Effect.mapError(HeldCommand, () => "Adeptus Code could not read this command, so it did not run.")
  const turns = yield* Turns
  const { command, file_path: file, notebook_path: notebook } = tool_input
  if (edits.test(tool_name)) yield* turns.guardEdit(token, command === undefined ? [file ?? notebook ?? []].flat() : patchedFiles(command))
  else if (command === undefined) return yield* Effect.fail("Adeptus Code could not read this command, so it did not run.")
  else yield* turns.guard(token, command, cwd)
  return HttpServerResponse.empty()
}).pipe(Effect.catch((reason) => Effect.succeed(HttpServerResponse.text(reason, { status: 403 })))))

/** The messaging tools, for the CLI of each running turn. They are at one of two addresses, since what
 * create_thread does depends on whether the thread's conversation has a branch of its own. The server runs in
 * this layer's scope; the routes it adds are all it gives the server entry. */
const messagingAt = (branched: boolean) => Layer.effectDiscard(
  Layer.build(
    McpServer.layerHttp({
      name: "adeptus-code",
      version: "1.0.0",
      instructions: "Tools for creating and messaging the other threads of this Adeptus Code workspace, and for asking the user to decide.",
      path: messagingPath(branched),
      protocols: [McpProtocol.v2025_11_25, McpProtocol.v2025_06_18, McpProtocol.v2025_03_26],
      registrations: McpServer.toolkit(messaging(branched)).pipe(Layer.provide(handlers(messaging(branched)))),
    }),
  ),
)
export const messagingRoutes = Layer.mergeAll(messagingAt(false), messagingAt(true))
