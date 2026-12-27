import { createInterface } from "node:readline"
import { Deferred, Duration, Effect, FiberHandle, Option, Queue, Schema, Stream } from "effect"
import { claudeConnected, installed } from "./accounts.server"
import { agentProcess, clip, resultBlocks } from "./agent.server"
import { Mail } from "./mail.server"
import { ranOut } from "../../model/limits"
import { defaultOpus, pinnedModel, type Model, type Out } from "../../model/threads"
import type { Choice, TurnEvent } from "../../model/turn"

// The lines of `claude -p --output-format stream-json` the page uses, trimmed to the fields it
// reads. Any other line, or one whose fields don't match, decodes to nothing.
const Blocks = Schema.Struct({ content: Schema.Array(Schema.Unknown), usage: Schema.optional(Schema.Unknown) })
const Line = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({
      type: Schema.Literal("system"),
      subtype: Schema.Literal("init"),
      model: Schema.String,
      session_id: Schema.String,
    }),
    Schema.Struct({
      type: Schema.Literal("stream_event"),
      event: Schema.Union([
        Schema.Struct({
          type: Schema.Literal("content_block_start"),
          content_block: Schema.Struct({ type: Schema.Literal("text") }),
        }),
        Schema.Struct({
          type: Schema.Literal("content_block_delta"),
          delta: Schema.Struct({ type: Schema.Literal("text_delta"), text: Schema.String }),
        }),
      ]),
    }),
    Schema.Struct({
      type: Schema.Literals(["assistant", "user"]), message: Blocks,
      // Set on what a subagent does, whose context isn't the thread's.
      parent_tool_use_id: Schema.optional(Schema.NullOr(Schema.String)),
    }),
    Schema.Struct({
      type: Schema.Literal("result"),
      is_error: Schema.optional(Schema.Boolean),
      duration_ms: Schema.optional(Schema.Finite),
      num_turns: Schema.optional(Schema.Finite),
      usage: Schema.optional(Schema.Unknown),
      total_cost_usd: Schema.optional(Schema.Finite),
      modelUsage: Schema.optional(Schema.Unknown),
    }),
  ]),
)
// Content blocks are decoded one at a time, so a thinking or text block beside a tool call is skipped.
const ToolUse = Schema.Struct({ type: Schema.Literal("tool_use"), id: Schema.String, name: Schema.String, input: Schema.Unknown })
const ToolResult = Schema.Struct({
  type: Schema.Literal("tool_result"),
  tool_use_id: Schema.String,
  is_error: Schema.optional(Schema.Boolean),
  content: Schema.optional(Schema.Union([Schema.String, Schema.Array(Schema.Unknown)])),
})
const usage = Schema.decodeUnknownOption(Schema.Struct({
  input_tokens: Schema.Finite, output_tokens: Schema.Finite,
  cache_creation_input_tokens: Schema.optional(Schema.Finite), cache_read_input_tokens: Schema.optional(Schema.Finite),
}))

const tokensOf = (of: unknown) => Option.getOrUndefined(Option.map(usage(of), (u) =>
  u.input_tokens + u.output_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0)))
const cachedOf = (of: unknown) => Option.getOrUndefined(Option.map(usage(of), (u) => u.cache_read_input_tokens ?? 0))

/** The lines that tell what a call to the model used. It has read everything when its message starts,
 * and only the delta at the end says how much it wrote. */
const parent = { parent_tool_use_id: Schema.optional(Schema.NullOr(Schema.String)) }
const Told = Schema.Struct({ id: Schema.String, usage: Schema.Unknown })
const callLine = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Union([
  Schema.Struct({ type: Schema.Literal("assistant"), ...parent, message: Told }),
  Schema.Struct({ type: Schema.Literal("stream_event"), ...parent, event: Schema.Struct({ type: Schema.Literal("message_start"), message: Told }) }),
  Schema.Struct({ type: Schema.Literal("stream_event"), ...parent, event: Schema.Struct({ type: Schema.Literal("message_delta"), usage: Schema.Struct({ output_tokens: Schema.Finite }) }) }),
])))

/** Counts what a turn's calls to the model use, from its lines. Several lines can tell of one message,
 * so each message counts once, with the most that any of them says. */
const makeSpending = () => {
  const calls = new Map<string, { readonly helper: boolean; readonly read: number; readonly cached: number; readonly wrote: number }>()
  // The message being written, by the agent itself or by a subagent.
  const writing = new Map<string, string>()
  const total = (onlyHelpers = false) => [...calls.values()].filter(({ helper }) => helper || !onlyHelpers).reduce(
    (sum, { read, cached, wrote }) => ({ tokens: sum.tokens + read + wrote, cached: sum.cached + cached }), { tokens: 0, cached: 0 })
  /** Whether `line` says that more was used. */
  const add = (line: string) => {
    // Most lines are bits of text.
    const told = line.includes('"usage"') ? Option.getOrUndefined(callLine(line)) : undefined
    if (told === undefined) return false
    const by = told.parent_tool_use_id ?? ""
    const before = total().tokens
    const keep = (id: string, read: number, cached: number, wrote: number) => {
      const was = calls.get(id)
      calls.set(id, { helper: by !== "", read: Math.max(read, was?.read ?? 0), cached: Math.max(cached, was?.cached ?? 0), wrote: Math.max(wrote, was?.wrote ?? 0) })
    }
    const message = told.type === "assistant" ? told.message : told.event.type === "message_start" ? told.event.message : undefined
    if (told.type === "stream_event" && message) writing.set(by, message.id)
    const read = message && Option.getOrUndefined(usage(message.usage))
    const open = writing.get(by)
    if (message && read) {
      const cached = read.cache_read_input_tokens ?? 0
      keep(message.id, read.input_tokens + (read.cache_creation_input_tokens ?? 0) + cached, cached, read.output_tokens)
    } else if (told.type === "stream_event" && told.event.type === "message_delta" && open !== undefined) keep(open, 0, 0, told.event.usage.output_tokens)
    return total().tokens > before
  }
  return { add, total }
}

const seconds = Schema.optional(Schema.NullOr(Schema.Finite))
const words = Schema.optional(Schema.NullOr(Schema.String))
/** The lines that tell of the plan's limits. Claude Code says after each call to the model how the plan stands: `status` is
 * `rejected` once a window is used up, and `allowed_warning` close to that. `resetsAt` is in seconds. `unifiedWindows`, which
 * its types leave out, has every window. */
const limitLine = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Union([
  Schema.Struct({ type: Schema.Literal("rate_limit_event"), rate_limit_info: Schema.Struct({
    status: Schema.String, resetsAt: seconds, rateLimitType: words,
    unifiedWindows: Schema.optional(Schema.NullOr(Schema.Record(Schema.String, Schema.Struct({ status: words, resetsAt: seconds })))),
  }) }),
  Schema.Struct({ type: Schema.Literal("result"), is_error: Schema.optional(Schema.Boolean), api_error_status: Schema.optional(Schema.NullOr(Schema.Finite)), result: words }),
])))
/** The windows that are for all models. The others are for a family, or for what only the turn's own model is known to use. */
const shared = ["five_hour", "seven_day", "overage"]
const opuses: ReadonlyArray<Model> = [defaultOpus]
const sonnets: ReadonlyArray<Model> = ["claude-sonnet-5-6", "sonnet"]
const familyOf = (window: string) => window === "seven_day_opus" ? opuses : window === "seven_day_sonnet" ? sonnets : undefined

/** Follows what a turn on `model` says of its plan. `add` answers with what ran out if `line` ends the turn for that, and
 * `out` with what the plan last refused. */
const makePlanWatch = (model: Model) => {
  let refused: Out | undefined
  const until = (at: number | null | undefined) => at ? { until: at * 1000 } : {}
  const add = (line: string): Out | undefined => {
    // Most lines are bits of text.
    const told = line.includes('"rate_limit_event"') || line.includes('"result"') ? Option.getOrUndefined(limitLine(line)) : undefined
    if (told?.type === "rate_limit_event") {
      const { status, resetsAt, rateLimitType: window, unifiedWindows } = told.rate_limit_info
      if (status !== "rejected") {
        refused = undefined
        return
      }
      const whole = window == null || shared.includes(window)
      // With the week used up too, the end of the five hours brings nothing back.
      const ends = whole ? Object.entries(unifiedWindows ?? {}).flatMap(([name, { status, resetsAt }]) => shared.includes(name) && status === "rejected" && resetsAt ? [resetsAt] : []) : []
      refused = { ...(!whole && { models: familyOf(window) ?? [model] }), ...until(Math.max(resetsAt ?? 0, ...ends)) }
      return
    }
    // A 429 can also mean that the service is busy, and any other error isn't about the plan.
    if (!told?.is_error || (told.api_error_status ?? 429) !== 429) return
    const [, what] = /^You've (?:hit|reached) your ([^·]*?)limit/i.exec(told.result?.trim() ?? "") ?? []
    const family = /opus/i.test(what ?? "") ? opuses : /sonnet/i.test(what ?? "") ? sonnets : undefined
    return refused ?? (what === undefined ? undefined : family ? { models: family } : {})
  }
  return { add, out: () => refused }
}

const windows = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Struct({ contextWindow: Schema.Finite, cacheReadInputTokens: Schema.Finite })))
/** How many tokens the context of a turn's model holds. A turn can use other models too, such as a
 * subagent's, and Claude Code plans on Sonnet when it is asked for Haiku. So without `model`, it is the
 * one that read the most. */
const limitOf = (modelUsage: unknown, model: string) => {
  const used = Option.getOrUndefined(windows(modelUsage)) ?? {}
  return (used[model] ?? Object.values(used).sort((a, b) => b.cacheReadInputTokens - a.cacheReadInputTokens)[0])?.contextWindow
}

/** A tool result's text: its string, or its text blocks, with other blocks such as images named. */
const resultText = (content: string | ReadonlyArray<unknown> | undefined) =>
  clip(
    typeof content === "string"
      ? content
      : resultBlocks(content ?? []),
  )
const decodeLine = Schema.decodeUnknownOption(Line)
/** The commands and agents still running in the background, reported each time one starts or ends. */
const backgroundTasks = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({
  type: Schema.Literal("system"), subtype: Schema.Literal("background_tasks_changed"), tasks: Schema.Array(Schema.Unknown),
})))
const blocksOf = <A>(decode: (block: unknown) => Option.Option<A>, content: ReadonlyArray<unknown>) =>
  content.flatMap((block) => Option.toArray(decode(block)))
const toolUse = Schema.decodeUnknownOption(ToolUse)
const toolResult = Schema.decodeUnknownOption(ToolResult)

const toolDetail = (input: unknown): string => {
  const fields: Record<string, unknown> = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {}
  const first = [fields.command, fields.file_path, fields.pattern, fields.url, fields.description].find(
    (value) => typeof value === "string",
  )
  // Paths inside the repository, or a builder's worktree in it, read shorter relative to it.
  return typeof first === "string" ? first.replaceAll(process.cwd() + "/", "").replace(/\.adeptus-code\/worktrees\/[\w-]+\//g, "") : JSON.stringify(fields).slice(0, 120)
}

/** Turns one line of `claude -p --output-format stream-json` into the events the page draws.
 * Lines the page has no use for, such as hooks and thinking, give none. `model` is the
 * one that the turn started with. */
export const toEvents = (line: string, model = ""): ReadonlyArray<TurnEvent> => {
  const decoded = decodeLine(line)
  if (Option.isNone(decoded)) return []
  const message = decoded.value
  switch (message.type) {
    case "system":
      return [{ _tag: "start", provider: "claude", model: message.model, session: message.session_id }]
    case "stream_event":
      return message.event.type === "content_block_start"
        ? [{ _tag: "text-start" }]
        : [{ _tag: "text", text: message.event.delta.text }]
    case "assistant": {
      const used = message.parent_tool_use_id ? undefined : tokensOf(message.message.usage)
      return blocksOf(toolUse, message.message.content).map(
        (block): TurnEvent => ({ _tag: "tool", id: block.id, name: block.name, detail: toolDetail(block.input), input: clip(JSON.stringify(block.input ?? null, null, 2)), ...(used !== undefined && { used }) }),
      )
    }
    case "user":
      return blocksOf(toolResult, message.message.content).map(
        (block): TurnEvent => ({ _tag: "tool-done", id: block.tool_use_id, ok: !block.is_error, output: resultText(block.content) }),
      )
    case "result": {
      const limit = limitOf(message.modelUsage, model)
      return [
        {
          _tag: "done",
          ok: !message.is_error,
          ms: message.duration_ms ?? 0,
          turns: message.num_turns,
          tokens: tokensOf(message.usage),
          cached: cachedOf(message.usage),
          ...(message.total_cost_usd === undefined ? {} : { cost: message.total_cost_usd }),
          ...(limit !== undefined && { limit }),
        },
      ]
    }
  }
}

/** What makes the CLI take more messages while it works. It says each one back, with its ID, once the agent reads it. */
const takesMore = ["--input-format", "stream-json", "--replay-user-messages"] as const
const readBack = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ type: Schema.Literal("user"), isReplay: Schema.Literal(true), uuid: Schema.String })))

export const claudeCommand = [
  "claude",
  "-p",
  ...takesMore,
  "--output-format",
  "stream-json",
  "--verbose",
  "--include-partial-messages",
] as const

/** The commands a builder always needs, which skip Claude Code's automatic review: the project's
 * checks, its dev server, and recording its work. Codex runs most of these in its own sandbox and takes the rest
 * from `.codex/rules/checks.rules`; keep the two in step. */
const checks = ["npm run typecheck", "npm test", "npm test *", "npm run build", "npm run dev", "npm run dev *", "git add *", "git commit *"]

const permissionModes = { plan: "plan", build: "auto", full: "bypassPermissions" } as const

/** The CLI flags for a turn's mode, model and effort. Nobody is there to approve anything, so in
 * Build Claude Code's automatic review decides what runs, and what it doesn't let through is refused.
 * The model is always pinned, so "default" and the retired "opus" alias can't drift to another Opus. */
export const choiceArgs = ({ mode, model, effort }: Choice): ReadonlyArray<string> => [
  "--permission-mode",
  permissionModes[mode],
  ...(mode === "plan" ? [] : ["--allowedTools", checks.map((command) => `Bash(${command})`).join(",")]),
  "--model", pinnedModel(model),
  "--effort", effort,
]

/** The CLI flags that take away the tools which edit files, for a turn that only reads and runs. It can still run
 * commands, which its browser and a dev server need, so this alone doesn't keep it from changing a file. */
export const noEditArgs: ReadonlyArray<string> = ["--disallowedTools", "Edit,Write,NotebookEdit"]

/** The CLI flags that let a turn read, but not edit, everything in `folders`, given as absolute
 * paths. In a rule, "//" starts an absolute path; a single "/" is relative to the settings. */
export const readArgs = (folders: ReadonlyArray<string>): ReadonlyArray<string> => [
  "--allowedTools",
  folders.map((folder) => `Read(/${folder}/**)`).join(","),
]

/** How long Claude Code may take to say whether it is signed in, at each try. That takes under a second,
 * but on a busy computer it can be much more. */
const signInPatience: ReadonlyArray<Duration.Input> = ["15 seconds", "30 seconds"]

/** How long the CLI may stay after a result: to exit, or for its background tasks to end. It wakes
 * up when one ends and continues the turn, but a server left running never does. */
const patience = { exit: "10 seconds", tasks: "4 minutes" } as const

type Done = Extract<TurnEvent, { _tag: "done" }>
const plus = (a: number | undefined, b: number | undefined) => (a === undefined ? b : a + (b ?? 0))

/** One Claude Code turn on the signed-in subscription, in `cwd`, run by `command` with the
 * flags for its mode and model. It is done once the CLI has nothing left to wait for, not at its
 * first result. Closing the stream stops it. It gets its `Mail` while it works.
 * `command`, `grace`, `linger` and `tries` are for tests, which run a stand-in for the CLI. One without `takesMore` gets the
 * prompt as plain text, and no mail. */
export const claudeTurn = (
  prompt: string,
  cwd: string,
  command: ReadonlyArray<string> = claudeCommand,
  grace = 3000,
  linger: { readonly exit: Duration.Input; readonly tasks: Duration.Input } = patience,
  extraEnv: Readonly<Record<string, string>> = {},
  tries = signInPatience,
): Stream.Stream<TurnEvent, never, Mail> =>
  Stream.callback<TurnEvent, never, Mail>(
    Effect.fnUntraced(function* (queue) {
      const mail = yield* Mail
      const [file] = command
      const env: NodeJS.ProcessEnv = { ...process.env, ...extraEnv }
      delete env.ANTHROPIC_API_KEY
      delete env.ANTHROPIC_AUTH_TOKEN
      if (file === "claude") {
        let signedIn: boolean | undefined
        for (const patience of tries) if (signedIn === undefined) signedIn = yield* claudeConnected([file], { cwd, env, patience })
        // Without a yes no turn starts, since it could be billed. But only a no is a no.
        if (!signedIn) {
          Queue.offerUnsafe(queue, { _tag: "failed", reason: signedIn === false
            ? "Claude isn't connected to your plan. Connect your plans to continue. API billing is disabled."
            : !installed(file, env.PATH) ? "Claude Code isn't installed on this computer. Connect your plans to set it up."
            : "Claude Code didn't answer when asked about your plan, so this turn did not start. This computer may be busy. Try again." })
          return void Queue.endUnsafe(queue)
        }
      }
      const child = yield* agentProcess(command, cwd, grace, env)
      let finished = false
      let stderr = ""
      const end = (event: TurnEvent) => {
        if (finished) return
        finished = true
        Queue.offerUnsafe(queue, event)
        Queue.endUnsafe(queue)
      }
      const fail = (reason: string) => end({ _tag: "failed", reason })
      const plan = makePlanWatch(pinnedModel(command.includes("--model") ? command[command.indexOf("--model") + 1] as Model : "default"))
      child.stderr.on("data", (chunk) => (stderr = (stderr + chunk).slice(-2000)))
      child.on("error", (error) => fail("Could not start " + file + ": " + error.message))
      let tasks = 0
      // The results so far as one, and whether the CLI is past the last of them.
      let result: Done | undefined
      let waiting = false
      let model: string | undefined
      const spending = makeSpending()
      /** What the whole turn used. A result leaves out what subagents did. Without one that tells, the
       * turn's own count is all there is. */
      const spent = ({ tokens, cached }: Done) => {
        const { tokens: more, cached: moreCached } = spending.total(tokens !== undefined)
        return tokens === undefined ? (more > 0 ? { tokens: more, cached: moreCached } : {}) : { tokens: tokens + more, cached: (cached ?? 0) + moreCached }
      }
      const finish = (left?: number) => {
        if (finished || result === undefined) return
        finished = true
        Queue.offerUnsafe(queue, { ...result, ...spent(result), ...(left && { left }) })
        Queue.endUnsafe(queue)
      }
      const timer = yield* FiberHandle.make()
      const runTimer = yield* FiberHandle.runtime(timer)<never>()
      // Whether the CLI still takes messages.
      let open = takesMore.every((flag) => command.includes(flag))
      const write = (text: string, uuid?: string) =>
        child.stdin.write(JSON.stringify({ type: "user", ...(uuid && { uuid }), session_id: "", parent_tool_use_id: null, message: { role: "user", content: [{ type: "text", text }] } }) + "\n")
      /** Ends what the CLI reads, so that it exits once it has nothing left to do. */
      const close = () => {
        if (!open) return
        open = false
        child.stdin.end()
      }
      /** Set while a step is being cut: whether the result that then comes is of the cut. */
      let cut: Deferred.Deferred<boolean> | undefined
      /** Waits for what may follow a result: a background command that ends and what the agent does then, or a message that it
       * hasn't read. */
      const rest = () => runTimer(Effect.andThen(Effect.sleep(tasks > 0 ? linger.tasks : linger.exit), Effect.sync(() => finish(tasks))))
      createInterface({ input: child.stdout }).on("line", (line) => {
        if (finished) return
        const out = plan.add(line)
        // Its background commands have nobody left who hears how they end.
        if (out) return end(ranOut("claude", out))
        const before = tasks
        tasks = Option.match(backgroundTasks(line), { onNone: () => tasks, onSome: (changed) => changed.tasks.length })
        if (waiting && before > 0 && tasks === 0) rest()
        const read = line.includes('"isReplay"') ? Option.getOrUndefined(readBack(line)) : undefined
        const event = read && mail.read(read.uuid)
        if (event) {
          waiting = false
          runTimer(Effect.void)
          Queue.offerUnsafe(queue, event)
        }
        if (spending.add(line)) Queue.offerUnsafe(queue, { _tag: "spent", ...spending.total() })
        for (const e of toEvents(line, model)) {
          if (e._tag === "start") model = e.model
          waiting = e._tag === "done"
          if (e._tag === "done") {
            // The CLI calls a turn that was cut an error. This one goes on with the message that it was cut for.
            const wasCut = cut !== undefined && !e.ok
            // The cost already counts the results before it. If one doesn't tell its tokens, their sum isn't the turn's.
            const both = (of: "tokens" | "cached") => result === undefined ? e[of] : result[of] === undefined || e[of] === undefined ? undefined : result[of] + e[of]
            result = { ...e, ...(wasCut && { ok: true }), ms: e.ms + (result?.ms ?? 0), turns: plus(result?.turns, e.turns), tokens: both("tokens"), cached: both("cached") }
            if (cut) Deferred.doneUnsafe(cut, Effect.succeed(wasCut))
            if (tasks > 0 && !wasCut) Queue.offerUnsafe(queue, { _tag: "waiting", tasks })
            if (tasks === 0 && !mail.isPending()) close()
            rest()
            continue
          }
          runTimer(Effect.void)
          if (mail.follow(e)) Queue.offerUnsafe(queue, e)
        }
      })
      child.on("close", (code) => {
        if (waiting) return finish()
        const out = plan.out()
        if (out) return end(ranOut("claude", out))
        fail(stderr.trim() || file + " exited with code " + code)
      })
      // The prompt goes in on stdin, so one that starts with "-" is never read as a flag.
      if (!open) return void child.stdin.end(prompt)
      write(prompt)
      yield* mail.handOver({
        report: (event) => { if (!finished) Queue.offerUnsafe(queue, event) },
        give: ({ event, input }) => Effect.sync(() => {
          if (!open || finished) return false
          write(input, event.id)
          return true
        }),
        // Past a result there is no step to cut.
        cut: Effect.suspend(() => {
          if (!open || finished || waiting) return Effect.succeed(false)
          const over = cut = Deferred.makeUnsafe<boolean>()
          child.stdin.write(JSON.stringify({ type: "control_request", request_id: crypto.randomUUID(), request: { subtype: "interrupt" } }) + "\n")
          return Effect.ensuring(Deferred.await(over), Effect.sync(() => { cut = undefined }))
        }),
      })
    }),
  )
