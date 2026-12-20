import { spawn, type ChildProcess } from "node:child_process"
import { createInterface } from "node:readline"
import { Effect, Option, Queue, Schema, Stream } from "effect"
import type { Choice, TurnEvent } from "./turn"

// The lines of `claude -p --output-format stream-json` the page uses, trimmed to the fields it
// reads. Any other line, or one whose fields don't match, decodes to nothing.
const Blocks = Schema.Struct({ content: Schema.Array(Schema.Unknown) })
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
    Schema.Struct({ type: Schema.Literals(["assistant", "user"]), message: Blocks }),
    Schema.Struct({
      type: Schema.Literal("result"),
      is_error: Schema.optional(Schema.Boolean),
      duration_ms: Schema.optional(Schema.Number),
      num_turns: Schema.optional(Schema.Number),
      total_cost_usd: Schema.optional(Schema.Number),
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
const TextBlock = Schema.Struct({ type: Schema.Literal("text"), text: Schema.String })
const textBlock = Schema.decodeUnknownOption(TextBlock)

/** How much of a tool's input or result a log keeps; a long file read is cut there. */
const keptChars = 20_000
const clip = (text: string) => (text.length > keptChars ? text.slice(0, keptChars) + "\n… cut short" : text)

/** A tool result's text: its string, or its text blocks, with other blocks such as images named. */
const resultText = (content: string | ReadonlyArray<unknown> | undefined) =>
  clip(
    typeof content === "string"
      ? content
      : (content ?? []).map((block) => Option.match(textBlock(block), { onNone: () => "[non-text content]", onSome: (b) => b.text })).join("\n"),
  )
const decodeLine = Schema.decodeUnknownOption(Line)
const blocksOf = <A>(decode: (block: unknown) => Option.Option<A>, content: ReadonlyArray<unknown>) =>
  content.flatMap((block) => Option.toArray(decode(block)))
const toolUse = Schema.decodeUnknownOption(ToolUse)
const toolResult = Schema.decodeUnknownOption(ToolResult)

const toolDetail = (input: unknown): string => {
  const fields: Record<string, unknown> = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {}
  const first = [fields.command, fields.file_path, fields.pattern, fields.url, fields.description].find(
    (value) => typeof value === "string",
  )
  // Paths inside the repository read shorter relative to it.
  return typeof first === "string" ? first.replaceAll(process.cwd() + "/", "") : JSON.stringify(fields).slice(0, 120)
}

/** Turns one line of `claude -p --output-format stream-json` into the events the page draws.
 * Lines the page has no use for, such as hooks, thinking and rate limits, give none. */
export const toEvents = (line: string): ReadonlyArray<TurnEvent> => {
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
    case "assistant":
      return blocksOf(toolUse, message.message.content).map(
        (block): TurnEvent => ({ _tag: "tool", id: block.id, name: block.name, detail: toolDetail(block.input), input: clip(JSON.stringify(block.input ?? null, null, 2)) }),
      )
    case "user":
      return blocksOf(toolResult, message.message.content).map(
        (block): TurnEvent => ({ _tag: "tool-done", id: block.tool_use_id, ok: !block.is_error, output: resultText(block.content) }),
      )
    case "result":
      return [
        {
          _tag: "done",
          ok: !message.is_error,
          ms: message.duration_ms ?? 0,
          turns: message.num_turns ?? 0,
          ...(message.total_cost_usd === undefined ? {} : { cost: message.total_cost_usd }),
        },
      ]
  }
}

export const claudeCommand = [
  "claude",
  "-p",
  "--output-format",
  "stream-json",
  "--verbose",
  "--include-partial-messages",
] as const

/** The CLI flags for a turn's mode and model. Build accepts file edits without asking; a
 * command that would need approval is still refused, since nobody is there to approve it. */
export const choiceArgs = ({ mode, model }: Choice): ReadonlyArray<string> => [
  "--permission-mode",
  mode === "plan" ? "plan" : "acceptEdits",
  ...(model === "default" ? [] : ["--model", model]),
]

/** Stops a turn's process and everything it started: TERM to its process group, then KILL to
 * the whole group after `grace` milliseconds. It signals the group rather than checking the
 * CLI alone, since a tool it started can outlive it and ignore TERM. */
const stop = (child: ChildProcess, grace: number) => {
  const signal = (name: NodeJS.Signals) => {
    try {
      process.kill(-child.pid!, name)
    } catch {
      // The group is already gone.
    }
  }
  if (child.pid === undefined) return
  signal("SIGTERM")
  if (grace === 0) return signal("SIGKILL")
  setTimeout(() => signal("SIGKILL"), grace).unref()
}

// The child has its own process group, so the terminal's Ctrl+C never reaches it. Node skips
// "exit" when a signal ends it, as Vite's dev server does, so listen for those signals too.
const shutdown = ["exit", "SIGINT", "SIGTERM", "SIGHUP"] as const

/** One Claude Code turn on the signed-in subscription, in `cwd`, run by `command` with the
 * flags for its mode and model. Closing the stream stops it.
 * `command` and `grace` are for tests, which run a stand-in for the CLI. */
export const claudeTurn = (
  prompt: string,
  cwd: string,
  command: ReadonlyArray<string> = claudeCommand,
  grace = 3000,
): Stream.Stream<TurnEvent> =>
  Stream.callback<TurnEvent>(
    Effect.fnUntraced(function* (queue) {
      const [file, ...args] = command
      // Its own process group, so stopping it also stops the commands it runs.
      const child = yield* Effect.acquireRelease(
        Effect.sync(() => {
          const child = spawn(file!, args, { cwd, detached: true, stdio: ["pipe", "pipe", "pipe"] })
          const onExit = (signal: unknown) => {
            stop(child, 0)
            // Listening for a signal replaces Node's default of exiting on it, so exit as it would.
            if (typeof signal === "string" && process.listenerCount(signal) === 0) process.kill(process.pid, signal)
          }
          for (const name of shutdown) process.once(name, onExit)
          child.once("close", () => shutdown.forEach((name) => process.off(name, onExit)))
          return child
        }),
        (child) => Effect.sync(() => stop(child, grace)),
      )
      let finished = false
      let stderr = ""
      const fail = (reason: string) => {
        if (finished) return
        finished = true
        Queue.offerUnsafe(queue, { _tag: "failed", reason })
        Queue.endUnsafe(queue)
      }
      child.stderr.on("data", (chunk) => (stderr = (stderr + chunk).slice(-2000)))
      child.on("error", (error) => fail("Could not start " + file + ": " + error.message))
      // A process that exits before reading its prompt breaks the pipe; "close" reports it.
      child.stdin.on("error", () => {})
      createInterface({ input: child.stdout }).on("line", (line) => {
        for (const e of toEvents(line)) {
          Queue.offerUnsafe(queue, e)
          if (e._tag === "done") finished = true
        }
      })
      child.on("close", (code) => {
        if (finished) return void Queue.endUnsafe(queue)
        fail(stderr.trim() || file + " exited with code " + code)
      })
      // The prompt goes in on stdin, so one that starts with "-" is never read as a flag.
      child.stdin.end(prompt)
    }),
  )
