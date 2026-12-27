import { execFileSync, spawn } from "node:child_process"
import { chmod, mkdir, mkdtemp, open, readFile, rm, stat, symlink, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import * as NodeServices from "@effect/platform-node/NodeServices"
import { Git } from "../git/git.server"
import { Duration, Effect, Layer, Option, Schedule, Stream, SubscriptionRef } from "effect"
import { expect, it } from "@effect/vitest"
import { live } from "../../testing/live.fake"
import { createServerEntry } from "@adeptus/core/server"
import { app } from "../../app"
import { choiceArgs, claudeTurn as turnWithMail, toEvents } from "./claude.server"
import { Mail } from "./mail.server"
import type { TurnEvent } from "../../model/turn"
import actions from "../turns/turn.actions.server"
import { services } from "../../app.server"
import { threadServices } from "../turns/threads.server"
import { Accounts, makeAccounts } from "./accounts.server"
import { WorkingTree } from "../git/tree.server"
import { routes } from "../turns/routes.server"
import { crewsLayer } from "../turns/crews.server"
import { personLayer } from "../turns/person.server"
import { makeTurns, Turns } from "../turns/turns.server"
import { messagingRoutes } from "../turns/messages.server"

const claudeTurn = (...args: Parameters<typeof turnWithMail>) => Stream.provide(turnWithMail(...args), Mail.layer)
// Lines shaped like `claude -p --output-format stream-json --verbose --include-partial-messages`
// output, trimmed to the fields that matter.
const lines = [
  { type: "system", subtype: "hook_started", hook_name: "SessionStart:startup" },
  { type: "system", subtype: "init", model: "claude-opus-5-5", session_id: "s1" },
  { type: "stream_event", event: { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "" } } },
  { type: "stream_event", event: { type: "content_block_start", content_block: { type: "text", text: "" } } },
  { type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Line one\nline two" } } },
  {
    type: "assistant",
    message: { content: [{ type: "thinking" }, { type: "tool_use", id: "t1", name: "Bash", input: { command: "ls -la" } }] },
  },
  { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", is_error: true, content: "boom" }] } },
  // A tool call whose input is null must not throw inside the line listener.
  // A malformed block is skipped; the valid one beside it still counts.
  {
    type: "assistant",
    message: { content: [{ type: "tool_use", name: 7 }, { type: "tool_use", id: "t2", name: "Odd", input: null }] },
  },
  // A result in blocks keeps its text and names what it can't show.
  {
    type: "user",
    message: { content: [{ type: "tool_result", tool_use_id: "t2", content: [{ type: "text", text: "a" }, { type: "image" }, { type: "text", text: "b" }] }] },
  },
  { type: "result", subtype: "success", is_error: false, duration_ms: 5111, num_turns: 2, total_cost_usd: 0.22 },
].map((line) => JSON.stringify(line))

it("pins Opus 5.6 for the default and the retired opus alias, and always sends the effort", () => {
  const flags = (model: "default" | "opus" | "sonnet", effort: "medium" | "max") => {
    const args = choiceArgs({ mode: "plan", model, effort })
    return [args[args.indexOf("--model") + 1], args[args.indexOf("--effort") + 1]]
  }
  expect(flags("default", "medium")).toEqual(["claude-opus-5-6", "medium"])
  expect(flags("opus", "max")).toEqual(["claude-opus-5-6", "max"])
  expect(flags("sonnet", "medium")).toEqual(["sonnet", "medium"])
})

const windowsOf = (five: string, seven: string) => ({ five_hour: { utilization: 1, resetsAt: 1798155600, status: five }, seven_day: { utilization: 1, resetsAt: 1798387200, status: seven } })
const rate = (status: string, rateLimitType = "five_hour", unifiedWindows?: object) => ({ type: "rate_limit_event", rate_limit_info: { status, resetsAt: 1798155600, rateLimitType, ...(unifiedWindows && { unifiedWindows }) } })
const failing = (text: string, status?: number) => ({ type: "result", subtype: "success", is_error: true, result: text, duration_ms: 5, num_turns: 1, ...(status && { api_error_status: status }) })
it.live("says that a plan ran out and until when, only when that ended the turn", () =>
  Effect.gen(function* () {
    const last = (output: ReadonlyArray<object>, model = "claude-opus-5-6") => claudeTurn("", process.cwd(), [process.execPath, "-e", `for (const line of ${JSON.stringify(output)}) console.log(JSON.stringify(line))`, "--", "--model", model], 0)
      .pipe(Stream.runCollect, Effect.map((events) => events.at(-1)))
    const hit = failing("You've hit your session limit · resets 3:45pm", 429)
    const out = { _tag: "failed", reason: "Your Claude plan ran out." }
    expect(yield* last([rate("allowed_warning"), rate("rejected"), hit])).toEqual({ ...out, limit: { until: 1798155600_000 } })
    // With the week used up too, that one counts.
    expect(yield* last([rate("rejected", "five_hour", windowsOf("rejected", "rejected")), hit])).toEqual({ ...out, limit: { until: 1798387200_000 } })
    expect(yield* last([rate("rejected", "five_hour", windowsOf("rejected", "allowed")), hit])).toEqual({ ...out, limit: { until: 1798155600_000 } })
    expect(yield* last([rate("rejected", "seven_day_opus"), hit])).toEqual({ _tag: "failed", reason: "Your Claude plan ran out of Opus.", limit: { models: ["claude-opus-5-6"], until: 1798155600_000 } })
    // A window that isn't known counts for the turn's model alone.
    expect(yield* last([rate("rejected", "seven_day_new"), hit], "haiku")).toMatchObject({ limit: { models: ["haiku"] } })
    // Without the event only the words tell, and not until when.
    expect(yield* last([hit])).toEqual({ ...out, limit: {} })
    expect(yield* last([failing("You've hit your Sonnet limit · resets Mon 12:00am")])).toMatchObject({ limit: { models: ["claude-sonnet-5-6", "sonnet"] } })
    // One that ends before its result.
    expect(yield* last([rate("rejected")])).toMatchObject({ limit: { until: 1798155600_000 } })
    // Being near a limit, a busy service, another error and a turn that went on all the same are none.
    for (const output of [[rate("allowed_warning"), failing("Overloaded", 529)], [failing("API Error: Server is temporarily limiting requests (not your usage limit)", 429)], [rate("rejected"), failing("Overloaded", 529)], [rate("rejected"), { ...hit, is_error: false }], [rate("rejected"), rate("allowed"), failing("It broke")]])
      expect(yield* last(output)).toMatchObject({ _tag: "done" })
  }), 60_000)

it("turns Claude Code's stream into the page's events", () => {
  expect([...lines, "not json", "null"].flatMap((line) => toEvents(line))).toEqual([
    { _tag: "start", provider: "claude", model: "claude-opus-5-5", session: "s1" },
    { _tag: "text-start" },
    { _tag: "text", text: "Line one\nline two" },
    { _tag: "tool", id: "t1", name: "Bash", detail: "ls -la", input: '{\n  "command": "ls -la"\n}' },
    { _tag: "tool-done", id: "t1", ok: false, output: "boom" },
    { _tag: "tool", id: "t2", name: "Odd", detail: "{}", input: "null" },
    { _tag: "tool-done", id: "t2", ok: true, output: "a\nImage · 16 B\nb" },
    { _tag: "done", ok: true, ms: 5111, turns: 2, cost: 0.22 },
  ])
})

it("reads how full the thread's own context is, and what its model can hold", () => {
  const usage = { input_tokens: 2, cache_creation_input_tokens: 946, cache_read_input_tokens: 37_403, output_tokens: 4 }
  const used = (parent: string | null) => toEvents(JSON.stringify({ type: "assistant", parent_tool_use_id: parent, message: { usage, content: [{ type: "tool_use", id: "t", name: "Read", input: {} }] } }))
  expect(used(null)).toEqual([expect.objectContaining({ used: 38_355 })])
  expect(used("agent")[0]).not.toHaveProperty("used")
  const limit = (model: string) => toEvents(JSON.stringify({ type: "result", modelUsage: { small: { contextWindow: 200, cacheReadInputTokens: 5 }, main: { contextWindow: 1000, cacheReadInputTokens: 90 } } }), model)[0]
  expect(limit("small")).toMatchObject({ limit: 200 })
  // Claude Code plans on Sonnet when it is asked for Haiku.
  expect(limit("claude-haiku-5-5")).toMatchObject({ limit: 1000 })
})

it.live("starts no turn without a yes to the plan, and tells silence from a no", () =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(Effect.promise(() => mkdtemp(join(tmpdir(), "signin-"))), (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })))
    const log = join(dir, "log")
    // It writes down each start with its key. `answers` has what it says each time it is asked about the plan. A shell
    // script, since Node can take seconds to start on a busy computer. So can a new script, but fewer.
    const run = (...answers: ReadonlyArray<object | undefined>) => Effect.gen(function* () {
      yield* Effect.promise(() => writeFile(log, ""))
      const says = answers.map((answer, index) => `${index + 1}) ${answer ? `echo '${JSON.stringify(answer)}'` : "exec /bin/sleep 60"} ;;`)
      yield* Effect.promise(() => writeFile(join(dir, "claude"), `#!/bin/sh
if [ "$1" != auth ]; then
  echo "turn $ANTHROPIC_API_KEY" >> '${log}'
  echo '{"type":"result","is_error":false,"duration_ms":1}'
  exit
fi
echo "asked $ANTHROPIC_API_KEY" >> '${log}'
case $(($(/usr/bin/wc -l < '${log}'))) in ${says.join(" ")} esac
`))
      yield* Effect.promise(() => chmod(join(dir, "claude"), 0o755))
      const events = yield* Stream.runCollect(claudeTurn("hello", process.cwd(), ["claude"], 0, undefined, { PATH: dir, ANTHROPIC_API_KEY: "never" }, ["8 seconds", "8 seconds"]))
      return { last: events.at(-1), log: (yield* Effect.promise(() => readFile(log, "utf8"))).trim().split("\n").map((line) => line.trim()) }
    })
    const yes = { loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty" }
    const [asked, turn] = ["asked", "turn"]
    expect(yield* run(yes)).toMatchObject({ last: { _tag: "done", ok: true }, log: [asked, turn] })
    expect(yield* run(undefined, yes)).toMatchObject({ last: { _tag: "done", ok: true }, log: [asked, asked, turn] })
    const silent = yield* run(undefined, undefined)
    expect(silent).toMatchObject({ last: { _tag: "failed", reason: expect.stringContaining("Claude Code didn't answer") }, log: [asked, asked] })
    expect(JSON.stringify(silent.last)).not.toMatch(/isn't connected|Connect your plans/)
    // A no is asked once. An API key is a no too.
    for (const no of [{ loggedIn: false, authMethod: "none" }, { ...yes, authMethod: "api_key" }])
      expect(yield* run(no)).toMatchObject({ last: { _tag: "failed", reason: expect.stringContaining("Claude isn't connected to your plan") }, log: [asked] })
  }), 90_000)

// A stand-in for the CLI: a Node script that reads the prompt and acts as told.
// "--" hands the arguments the server adds, such as --resume, to the script instead of Node.
const plan = { mode: "plan", model: "default", effort: "medium" } as const
const fake = (script: string) => [process.execPath, "-e", script, "--"]
const turn = (script: string, grace?: number) => claudeTurn("hello", process.cwd(), fake(script), grace)
const run = (script: string) => Stream.runCollect(turn(script))

live("ends with done when the CLI reports a result, after reading the prompt", () =>
  Effect.gen(function* () {
    const events = yield* run(`
      let prompt = ""
      process.stdin.on("data", (c) => (prompt += c)).on("end", () => {
        console.log(JSON.stringify({ type: "system", subtype: "init", model: prompt, session_id: "s" }))
        console.log(JSON.stringify({ type: "result", is_error: false, duration_ms: 1, num_turns: 1 }))
      })`)
    // A result without a cost leaves it out rather than inventing one.
    expect(events).toEqual([
      { _tag: "start", provider: "claude", model: "hello", session: "s" },
      { _tag: "done", ok: true, ms: 1, turns: 1 },
    ])
  }),
)

const says = (...lines: ReadonlyArray<object>) => lines.map((line) => `console.log(${JSON.stringify(JSON.stringify(line))})`).join(";")
const init = { type: "system", subtype: "init", model: "m", session_id: "s" }
const background = (...tasks: ReadonlyArray<object>) => ({ type: "system", subtype: "background_tasks_changed", tasks })
const result = (cost: number) => ({ type: "result", is_error: false, duration_ms: 10, num_turns: 1, total_cost_usd: cost })
const say = (text: string) => ({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } })

live("stays one turn while a background command runs, and goes on when it ends", () =>
  Effect.gen(function* () {
    // The command outlasts the time the CLI gets to exit, so only the open task keeps the turn.
    const events = yield* Stream.runCollect(claudeTurn("hello", process.cwd(), fake(`
      ${says(init, background({ task_id: "a" }), say("Waiting"), result(1))}
      setTimeout(() => { ${says(background(), init, say("Passed"), result(3))} }, 600)`), 200, { exit: "100 millis", tasks: "30 seconds" }))
    expect(events).toEqual([
      { _tag: "start", provider: "claude", model: "m", session: "s" },
      { _tag: "text", text: "Waiting" },
      { _tag: "waiting", tasks: 1 },
      { _tag: "start", provider: "claude", model: "m", session: "s" },
      { _tag: "text", text: "Passed" },
      { _tag: "done", ok: true, ms: 20, turns: 2, cost: 3 },
    ])
  }),
)

live("goes on after a result while the CLI has a message that the agent hasn't read, and is one turn with it", () =>
  Effect.gen(function* () {
    const letter = { event: { _tag: "read" as const, id: "one", text: "Also this" }, input: "Note\n\nAlso this" }
    // It gets the message while it works, reads it only after its result, and ends once its input does.
    const events = yield* Effect.gen(function* () {
      const mail = yield* Mail
      yield* mail.post(letter)
      yield* mail.post(letter)
      return yield* Stream.runCollect(turnWithMail("hello", process.cwd(), [...fake(`
        const got = []
        require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
          got.push(JSON.parse(line))
          if (got.length !== 2) return
          const [prompt, more] = got
          console.log(JSON.stringify({ type: "system", subtype: "init", model: prompt.message.content[0].text, session_id: "s" }))
          ${says(result(1))}
          setTimeout(() => {
            console.log(JSON.stringify({ type: "user", isReplay: true, uuid: "someone else's", message: more.message }))
            console.log(JSON.stringify({ ...more, isReplay: true }))
            ${says(say("Both"), result(3))}
          }, 300)
        }).on("close", () => { if (got.length !== 2) process.exit(1) })`), "--input-format", "stream-json", "--replay-user-messages"], 200, { exit: "20 seconds", tasks: "30 seconds" }))
    }).pipe(Effect.provide(Mail.layer), Effect.timeout("15 seconds"))
    expect(events).toEqual([
      { _tag: "start", provider: "claude", model: "hello", session: "s" },
      letter.event,
      { _tag: "text", text: "Both" },
      { _tag: "done", ok: true, ms: 20, turns: 2, cost: 3 },
    ])
  }),
)

it.live("cuts a command for a message, waits for a file to be saved first, and goes on in the same turn", () =>
  Effect.gen(function* () {
    const event = { _tag: "read" as const, id: "one", text: "Use blue" }
    /** `call` runs when the message comes. The stand-in says what it got, in order. */
    const cut = (call: { readonly name: string; readonly [field: string]: unknown }, during: string) => Effect.gen(function* () {
      const mail = yield* Mail
      const seen: Array<TurnEvent> = []
      yield* turnWithMail("hello", process.cwd(), [...fake(`
        const got = [], say = (line) => console.log(JSON.stringify(line))
        const answer = (id, is_error) => say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error, content: "x" }] } })
        require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
          const more = JSON.parse(line)
          got.push(more.request?.subtype ?? "message")
          if (got.length === 1) {
            say({ type: "system", subtype: "init", model: "m", session_id: "s" })
            say({ type: "assistant", message: { content: [${JSON.stringify(call)}] } })
            ${during}
          } else if (more.request) {
            say({ type: "control_response", response: { subtype: "success", request_id: more.request_id } })
            if (${call.name === "Bash"}) answer("t1", true)
            say({ ...${JSON.stringify(result(1))}, subtype: "error_during_execution", is_error: true })
          } else {
            say({ ...more, isReplay: true })
            say({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: got.join() + " " + more.message.content[0].text } } })
            say(${JSON.stringify(result(3))})
          }
        })`), "--input-format", "stream-json", "--replay-user-messages"], 200, { exit: "20 seconds", tasks: "30 seconds" }).pipe(Stream.runForEach((e) => {
        seen.push(e)
        return e._tag === "tool" ? mail.post({ event, input: "Use blue", now: true }) : Effect.void
      }))
      return seen.filter(({ _tag }) => _tag !== "start" && _tag !== "tool")
    }).pipe(Effect.provide(Mail.layer), Effect.timeout("15 seconds"))
    const use = { type: "tool_use", id: "t1", input: {} }
    const done = { _tag: "done", ok: true, ms: 20, turns: 2, cost: 3 }
    expect(yield* cut({ ...use, name: "Bash", input: { command: "npm test" } }, "")).toEqual([
      { _tag: "cut", id: "one", steps: ["t1"], what: "npm test", after: 0 }, event,
      { _tag: "text", text: expect.stringMatching(/^message,interrupt,message Note[^]*Cut short: `npm test`[^]*Use blue$/) }, done,
    ])
    // The save ends by itself, so nothing of it is cut.
    expect(yield* cut({ ...use, name: "Edit", input: { file_path: "a.ts" } }, `setTimeout(() => answer("t1", false), 400)`)).toEqual([
      { _tag: "tool-done", id: "t1", ok: true, output: "x" }, { _tag: "cut", id: "one", steps: [] }, event,
      { _tag: "text", text: expect.stringContaining("No command was cut.") }, done,
    ])
  }),
)

/** What Claude Code writes of one call to the model: it has read `read` tokens anew and `cached` from its
 * cache when it starts, and only the end says how much it `wrote`. */
const call = (id: string, read: number, cached: number, wrote: number, parent: string | null = null) => {
  const usage = { input_tokens: read, cache_creation_input_tokens: 0, cache_read_input_tokens: cached, output_tokens: 1 }
  const line = { type: "assistant", parent_tool_use_id: parent, message: { id, usage, content: [{ type: "text", text: "" }] } }
  // Each block of a message is a line of its own. A subagent's lines come without its stream.
  return parent ? [line, line] : [
    { type: "stream_event", parent_tool_use_id: null, event: { type: "message_start", message: { id, usage } } }, line, line,
    { type: "stream_event", parent_tool_use_id: null, event: { type: "message_delta", delta: {}, usage: { output_tokens: wrote } } },
  ]
}
const told = (read: number, cached: number, wrote: number) => ({ ...result(1), usage: { input_tokens: read, cache_read_input_tokens: cached, output_tokens: wrote } })

live("counts what a turn uses while it runs, each message once, and a subagent's with it", () =>
  Effect.gen(function* () {
    const spending = (...lines: ReadonlyArray<object>) => Effect.map(run(says(init, ...lines)), (events) =>
      events.flatMap((event) => event._tag === "spent" || event._tag === "done" ? [[event._tag, event.tokens, event.cached]] : []))
    expect(yield* spending(...call("a", 10, 100, 5), ...call("b", 2, 110, 7), told(12, 210, 12))).toEqual([
      ["spent", 111, 100], ["spent", 115, 100], ["spent", 228, 210], ["spent", 234, 210], ["done", 234, 210],
    ])
    // Claude Code's result leaves the subagent out.
    expect((yield* spending(...call("a", 10, 100, 5), ...call("s", 20, 30, 9, "tool"), told(10, 100, 5))).slice(-2)).toEqual([["spent", 166, 130], ["done", 166, 130]])
    // Several results are one turn's.
    expect((yield* spending(...call("a", 10, 100, 5), told(10, 100, 5), init, ...call("b", 2, 110, 7), told(2, 110, 7))).at(-1)).toEqual(["done", 234, 210])
    // One that doesn't tell leaves the turn's own count.
    expect((yield* spending(...call("a", 10, 100, 5), result(1), init, ...call("b", 2, 110, 7), told(2, 110, 7))).at(-1)).toEqual(["done", 234, 210])
  }),
)

live("ends a turn that left a server running, and stops the server", () =>
  Effect.gen(function* () {
    const events = yield* Stream.runCollect(claudeTurn("hello", process.cwd(), fake(`
      const server = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"])
      console.log(JSON.stringify({ type: "system", subtype: "init", model: process.pid + "," + server.pid, session_id: "s" }))
      ${says(background({ task_id: "a" }), result(1))}`), 200, { exit: "30 seconds", tasks: "300 millis" })).pipe(Effect.timeout("20 seconds"))
    expect(events.map(({ _tag }) => _tag)).toEqual(["start", "waiting", "done"])
    expect(events.at(-1)).toMatchObject({ ok: true, left: 1 })
    const [start] = events
    expect(yield* gone(...(start?._tag === "start" ? start.model.split(",").map(Number) : []))).toBe(true)
  }),
)

live("fails with the CLI's own message when it exits with an error", () =>
  Effect.gen(function* () {
    expect(yield* run(`process.stderr.write("Not signed in"); process.exit(1)`)).toEqual([
      { _tag: "failed", reason: "Not signed in" },
    ])
  }),
)

live("fails when the CLI exits without a result", () =>
  Effect.gen(function* () {
    expect(yield* run(`process.exit(0)`)).toEqual([{ _tag: "failed", reason: process.execPath + " exited with code 0" }])
  }),
)

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
/** Waits for these processes to end, and answers whether they did. */
const gone = (...pids: ReadonlyArray<number>) =>
  Effect.sync(() => !pids.some(alive)).pipe(
    Effect.delay("10 millis"),
    Effect.repeat({ until: (ended) => ended }),
    Effect.timeoutOption("30 seconds"),
    Effect.map(Option.isSome),
  )

live("stops the CLI and what it started when the reader leaves, even if it ignores SIGTERM", () =>
  Effect.gen(function* () {
    let pids: Array<number> = []
    let aliveWhileRunning = false
    // The fake CLI ignores SIGTERM and starts a long command, then reports both pids.
    yield* turn(
      `
        process.on("SIGTERM", () => {})
        const tool = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"])
        console.log(JSON.stringify({ type: "system", subtype: "init", model: process.pid + "," + tool.pid, session_id: "s" }))
        setInterval(() => {}, 1000)`,
      200,
    ).pipe(
      Stream.tap((event) =>
        Effect.sync(() => {
          if (event._tag !== "start") return
          pids = event.model.split(",").map(Number)
          aliveWhileRunning = pids.every(alive)
        }),
      ),
      Stream.take(1),
      Stream.runDrain,
    )
    expect(pids).toHaveLength(2)
    expect(aliveWhileRunning).toBe(true)
    expect(yield* gone(...pids)).toBe(true)
  }),
)

live("stops a tool that ignores SIGTERM after the CLI itself has exited", () =>
  Effect.gen(function* () {
    let pids: Array<number> = []
    yield* turn(
      `
        // The tool says it is ready once it ignores SIGTERM, and only then does the turn start.
        const tool = require("node:child_process").spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); console.log('ready'); setInterval(() => {}, 1000)"])
        tool.stdout.once("data", () =>
          console.log(JSON.stringify({ type: "system", subtype: "init", model: process.pid + "," + tool.pid, session_id: "s" })))
        setInterval(() => {}, 1000)`,
      // Long enough to see the tool outlive the CLI on a busy machine.
      3000,
    ).pipe(
      Stream.tap((event) => Effect.sync(() => event._tag === "start" && (pids = event.model.split(",").map(Number)))),
      Stream.take(1),
      Stream.runDrain,
    )
    const [cli, tool] = pids as [number, number]
    // The CLI is gone on SIGTERM, but its tool is still in the group until SIGKILL.
    expect(yield* gone(cli)).toBe(true)
    expect(alive(tool)).toBe(true)
    expect(yield* gone(tool)).toBe(true)
  }),
)

// The server as the generated entry builds it: the real routes and form actions, over a
// Turns service that runs a stand-in CLI instead of Claude Code, and a working tree whose
// changes the test reports itself.
const local = "http://localhost:5176"
const ours = { "sec-fetch-site": "same-origin", host: "localhost:5176" }
const serve = (
  script: string,
  idleAfter: Duration.Input = "1 minute",
  tree: Stream.Stream<number> = Stream.concat(Stream.make(0), Stream.never),
  dir?: string,
  messages = false,
) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      createServerEntry(app, {
        routes: Layer.mergeAll(routes, messagingRoutes),
        appLayer: threadServices.pipe(Layer.provideMerge(personLayer), Layer.provideMerge(Layer.mergeAll(
          Layer.effect(Turns, makeTurns({ command: fake(script), grace: 200, idleAfter, dir, messages })),
          Layer.effect(Accounts, makeAccounts({ commands: { claude: ["false"], codex: ["false"] } })),
          Layer.succeed(WorkingTree, { version: Stream.runHead(tree).pipe(Effect.map(Option.getOrThrow)), changes: tree, edited: () => 0, place: () => undefined, placed: Effect.succeed(0), moves: Stream.concat(Stream.make(0), Stream.never), builders: Stream.never, touch: Effect.void, commit: () => Effect.succeed("abc1234") }),
        )), Layer.provideMerge(crewsLayer()), Layer.provide(Git.layer), Layer.provide(NodeServices.layer)),
        requestLayer: services,
        actions,
      }),
    ),
    (entry) => Effect.promise(() => entry.dispose()),
  )
type Entry = Effect.Success<ReturnType<typeof serve>>

const post = (entry: Entry, path: string, intent: string, fields: Record<string, string> = {}) =>
  Effect.promise(async () => {
    const body = new FormData()
    for (const [name, value] of Object.entries(fields)) body.set(name, value)
    body.set("intent", intent)
    return (await entry.handleRequest(new Request(local + path, { method: "POST", body, headers: { origin: local } })))!
  })
const get = (entry: Entry, path: string, headers: Record<string, string> = ours) =>
  Effect.promise(async () => (await entry.handleRequest(new Request(local + path, { headers })))!)

// The id, name and data of each event in a server-sent event stream.
const read = (response: Response) =>
  Effect.promise(async () =>
    (await response.text())
      .split("\n\n")
      .filter((block) => block.includes("data:"))
      .map((block) => {
        const field = (name: string) => block.split("\n").find((line) => line.startsWith(name + ":"))?.slice(name.length + 1).trim()
        return { id: field("id"), event: field("event"), data: field("data")! }
      })
      // That the stream still works is no part of the log.
      .filter(({ event }) => event !== "alive")
      .map((entry) => ({ ...entry, data: JSON.parse(entry.data).event })),
  )

/** Reads turn `id` until its CLI has started, then leaves. */
const started = (entry: Entry, id: string) =>
  Effect.flatMap(get(entry, "/api/turns/" + id + "/events"), (response) =>
    Effect.promise(async () => {
      const body = response.body!.pipeThrough(new TextDecoderStream()).getReader()
      let text = ""
      while (!/^event: ?start$/m.test(text)) {
        const { done, value } = await body.read()
        if (done) throw new Error("The turn ended before its CLI started: " + text)
        text += value
      }
      await body.cancel()
    }))

const startTurn = (entry: Entry, prompt = "hello") =>
  Effect.gen(function* () {
    const response = yield* post(entry, "/", "start", { prompt })
    expect(response.status).toBe(303)
    const id = response.headers.get("location")!.match(/^\/t\/([\w-]+)$/)![1]!
    return id
  })

live("gives a page what a step comes to, and the step's texts only at its own address", () =>
  Effect.gen(function* () {
    // Made here, since the page also shows the changes of this checkout, which can be this file's.
    const [from, to, answer] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()]
    const entry = yield* serve(`
      const say = (type, content) => console.log(JSON.stringify({ type, message: { content: [content] } }))
      process.stdin.resume().on("end", () => {
        console.log(JSON.stringify({ type: "system", subtype: "init", model: "m", session_id: "s" }))
        say("assistant", { type: "tool_use", id: "t1", name: "Edit", input: { file_path: "a.ts", old_string: "${from}", new_string: "${to}\\nToo" } })
        say("user", { type: "tool_result", tool_use_id: "t1", content: "${answer}" })
        console.log(JSON.stringify({ type: "result", is_error: false, duration_ms: 1, num_turns: 1 }))
      })`)
    const id = yield* startTurn(entry)
    const events = yield* read(yield* get(entry, "/api/turns/" + id + "/events"))
    expect(events.filter(({ event }) => event!.startsWith("tool")).map(({ data }) => data)).toMatchObject([
      { id: "t1", detail: "", input: "", called: { kind: "Edit", label: "a.ts", file: "a.ts", edits: [{ path: "a.ts", added: 2, removed: 1 }] } },
      { id: "t1", ok: true, output: "", answered: {} },
    ])
    const template = '<!doctype html><html><head></head><body><main id="view"><!--router-view--></main><!--router-tail--></body></html>'
    const page = (search: string) => Effect.promise(async () => (await entry.render(new Request(local + "/t/" + id + search), template)).text())
    const [folded, open] = [yield* page(""), yield* page("?step=t1")]
    for (const text of [from, to, answer]) expect([folded.includes(text), open.includes(text)]).toEqual([false, true])
    expect(yield* page("?step=t2")).toContain(">This thread has no such step.<")
  }),
)

live("starts a turn from the form and streams its log, resuming after Last-Event-ID", () =>
  Effect.gen(function* () {
    // A resumed session reports itself as the one it resumed, plus "+". Its model says the
    // prompt it read and the flags it was given for the turn's mode and model.
    const entry = yield* serve(`
      let prompt = ""
      const resumed = process.argv.indexOf("--resume")
      const session = resumed < 0 ? "s" : process.argv[resumed + 1] + "+"
      const flags = process.argv.slice(1, resumed < 0 ? undefined : resumed).join(" ")
      process.stdin.on("data", (c) => (prompt += c)).on("end", () => {
        console.log(JSON.stringify({ type: "system", subtype: "init", model: prompt + " " + flags, session_id: session }))
        console.log(JSON.stringify({ type: "result", is_error: false, duration_ms: 1, num_turns: 1 }))
      })`)
    // The form trims the prompt before the CLI reads it on stdin. A form without a mode or
    // model, such as one posted by an older page, runs in plan mode on the default model.
    const id = yield* startTurn(entry, "  hello  ")
    const events = yield* get(entry, "/api/turns/" + id + "/events")
    expect(events.headers.get("content-type")).toContain("text/event-stream")
    expect(yield* read(events)).toEqual([
      { id: "1", event: "prompt", data: { _tag: "prompt", text: "hello", forwarded: false, mode: "plan", model: "default", effort: "medium" } },
      { id: "2", event: "start", data: { _tag: "start", provider: "claude", model: "hello --permission-mode plan --model claude-opus-5-6 --effort medium", session: "s" } },
      { id: "3", event: "done", data: { _tag: "done", ok: true, ms: 1, turns: 1 } },
    ])
    // A reconnecting browser gets only what it has not seen.
    expect(yield* read(yield* get(entry, "/api/turns/" + id + "/events", { ...ours, "last-event-id": "2" }))).toEqual([
      { id: "3", event: "done", data: { _tag: "done", ok: true, ms: 1, turns: 1 } },
    ])
    // So does a page that asks to start after what it already drew; a reconnect's own
    // Last-Event-ID, being newer, wins over where it asked to start.
    expect(yield* read(yield* get(entry, "/api/turns/" + id + "/events?after=2"))).toEqual([
      { id: "3", event: "done", data: { _tag: "done", ok: true, ms: 1, turns: 1 } },
    ])
    expect(yield* read(yield* get(entry, "/api/turns/" + id + "/events?after=1", { ...ours, "last-event-id": "3" }))).toEqual([])

    // A follow-up stays in the thread and continues the first turn's Claude session.
    // It runs in the mode, on the model and at the effort the composer posted.
    const answered = yield* post(entry, "/t/" + id, "reply", { prompt: "  again  ", mode: "build", model: "haiku", effort: "high" })
    expect(answered.status).toBe(303)
    expect(answered.headers.get("location")).toBe("/t/" + id)
    expect(yield* read(yield* get(entry, "/api/turns/" + id + "/events", { ...ours, "last-event-id": "3" }))).toEqual([
      { id: "4", event: "prompt", data: { _tag: "prompt", text: "again", forwarded: false, mode: "build", model: "haiku", effort: "high" } },
      { id: "5", event: "start", data: { _tag: "start", provider: "claude", model: "again --permission-mode auto --allowedTools Bash(npm run typecheck),Bash(npm test),Bash(npm test *),Bash(npm run build),Bash(npm run dev),Bash(npm run dev *),Bash(git add *),Bash(git commit *) --model haiku --effort high", session: "s+" } },
      { id: "6", event: "done", data: { _tag: "done", ok: true, ms: 1, turns: 1 } },
    ])

    // From a page with another thread beside it, the side pane's follow-up goes to that thread,
    // in its own session, and comes back to the pair.
    const beside = yield* startTurn(entry, "other")
    yield* read(yield* get(entry, "/api/turns/" + beside + "/events"))
    const pair = "/t/" + id + "?with=" + beside
    const sideways = yield* post(entry, pair, "replyBeside", { prompt: "next", mode: "plan", model: "default", thread: beside })
    expect(sideways.status).toBe(303)
    expect(sideways.headers.get("location")).toBe(pair)
    expect((yield* read(yield* get(entry, "/api/turns/" + beside + "/events", { ...ours, "last-event-id": "3" }))).map((e) => e.data)).toEqual([
      { _tag: "prompt", text: "next", forwarded: false, mode: "plan", model: "default", effort: "medium" },
      { _tag: "start", provider: "claude", model: "next --permission-mode plan --model claude-opus-5-6 --effort medium", session: "s+" },
      { _tag: "done", ok: true, ms: 1, turns: 1 },
    ])
    // The page's own thread has no new turn.
    expect(yield* read(yield* get(entry, "/api/turns/" + id + "/events", { ...ours, "last-event-id": "6" }))).toEqual([])
  }),
)

live("refuses a blank prompt or an unknown mode, and reads only from this app", () =>
  Effect.gen(function* () {
    const entry = yield* serve(`process.exit(0)`)
    expect((yield* post(entry, "/", "start", { prompt: "   " })).status).toBe(422)
    expect((yield* post(entry, "/", "start", { prompt: "hi", mode: "yolo" })).status).toBe(422)
    const id = yield* startTurn(entry)
    const path = "/api/turns/" + id + "/events"
    // Another site, a script with no browser headers, a page on another name rebound to this
    // machine, and a cross-origin request from a same-site page.
    for (const headers of [
      { ...ours, "sec-fetch-site": "cross-site" },
      {},
      { ...ours, host: "evil.example:5176" },
      { ...ours, origin: "http://evil.example:5176" },
    ]) {
      expect((yield* get(entry, path, headers)).status).toBe(403)
    }
    expect((yield* get(entry, "/api/turns/nope/events")).status).toBe(404)
    expect((yield* get(entry, path)).status).toBe(200)
  }),
)

live("runs as many threads at once as are started, one turn each, and Stop ends one and its process", () =>
  Effect.gen(function* () {
    const entry = yield* serve(`
      console.log(JSON.stringify({ type: "system", subtype: "init", model: String(process.pid), session_id: "s" }))
      setInterval(() => {}, 1000)`)
    const id = yield* startTurn(entry)
    const beside = yield* startTurn(entry, "beside")
    const more = yield* Effect.forEach(["third", "fourth", "fifth", "sixth", "seventh", "eighth"], (prompt) => startTurn(entry, prompt))
    // Each has its CLI at work while the others still are.
    yield* Effect.forEach([id, beside, ...more], (thread) => started(entry, thread))
    // A reply still being written isn't sent to another thread.
    const early = yield* post(entry, "/t/" + id + "?with=" + beside, "sendBeside", { from: id, to: beside })
    expect(early.status).toBe(422)
    expect(yield* Effect.promise(() => early.text())).toContain("This thread is still writing its reply.")
    expect((yield* post(entry, "/t/" + id, "stop")).status).toBe(303)
    const events = yield* read(yield* get(entry, "/api/turns/" + id + "/events"))
    expect(events.map((e) => e.data)).toEqual([
      { _tag: "prompt", text: "hello", forwarded: false, mode: "plan", model: "default", effort: "medium" },
      { _tag: "start", provider: "claude", model: expect.any(String), session: "s" },
      { _tag: "halted", by: "person" },
      { _tag: "failed", reason: "Stopped." },
    ])
    expect(yield* gone(Number(events[1]!.data.model))).toBe(true)
    // A thread still running takes no second turn. The message waits for this one.
    expect((yield* post(entry, "/t/" + beside, "reply", { prompt: "more" })).status).toBe(303)
  }),
)

live("answers two follow-ups sent to a thread at the same moment one after the other", () =>
  Effect.gen(function* () {
    // On disk, as in the app: saving the prompt is the moment a second follow-up could slip in.
    const dir = yield* Effect.acquireRelease(
      Effect.promise(() => mkdtemp(join(tmpdir(), "threads-"))),
      (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
    )
    const entry = yield* serve(
      `
      console.log(JSON.stringify({ type: "system", subtype: "init", model: "m", session_id: "s" }))
      setTimeout(() => console.log(JSON.stringify({ type: "result", is_error: false, duration_ms: 1, num_turns: 1 })), 200)`,
      undefined,
      undefined,
      dir,
    )
    const id = yield* startTurn(entry)
    yield* read(yield* get(entry, "/api/turns/" + id + "/events"))
    // Two tabs, say, both answering the finished thread. The
    // thread itself makes the second wait.
    const sent = yield* Effect.forEach(["one", "two"], (prompt) => post(entry, "/t/" + id, "reply", { prompt }),
      { concurrency: "unbounded" },
    )
    expect(sent.map(({ status }) => status)).toEqual([303, 303])
    const events = yield* read(yield* get(entry, "/api/turns/" + id + "/events", { ...ours, "last-event-id": "3" }))
    expect(events.map(({ data }) => data._tag).filter((tag) => tag !== "queued")).toEqual(["prompt", "start", "done", "prompt", "start", "done"])
    expect(events.flatMap(({ data }): Array<string> => (data._tag === "prompt" ? [data.text] : [])).sort()).toEqual(["one", "two"])
  }),
)

live("sends one thread's newest reply to the thread beside, as its next follow-up", () =>
  Effect.gen(function* () {
    // Each turn answers with what it was asked, reversed, so a forwarded reply is recognisable.
    const entry = yield* serve(`
      let prompt = ""
      process.stdin.on("data", (c) => (prompt += c)).on("end", () => {
        console.log(JSON.stringify({ type: "system", subtype: "init", model: "m", session_id: "s" }))
        console.log(JSON.stringify({ type: "stream_event", event: { type: "content_block_start", content_block: { type: "text", text: "" } } }))
        console.log(JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: [...prompt].reverse().join("") } } }))
        console.log(JSON.stringify({ type: "result", is_error: false, duration_ms: 1, num_turns: 1 }))
      })`)
    const left = yield* startTurn(entry, "left")
    const right = yield* startTurn(entry, "right")
    for (const id of [left, right]) yield* read(yield* get(entry, "/api/turns/" + id + "/events"))
    const pair = "/t/" + left + "?with=" + right
    // The newest reply of the left thread, "tfel", goes to the right one and comes back to the pair.
    const sent = yield* post(entry, pair, "sendBeside", { from: left, to: right })
    expect(sent.status).toBe(303)
    expect(sent.headers.get("location")).toBe(pair)
    const prompts = (yield* read(yield* get(entry, "/api/turns/" + right + "/events")))
      .map(({ data }) => data)
      .filter(({ _tag }) => _tag === "prompt")
    expect(prompts.at(-1)).toEqual({
      _tag: "prompt",
      forwarded: true,
      text: 'A message from the thread "left", which is open beside this one:\n\ntfel',
      from: [{ thread: left, turn: 1, at: expect.any(Number), text: "tfel" }],
      mode: "plan",
      model: "default",
      effort: "medium",
    })
    // A thread can't message itself.
    expect((yield* post(entry, pair, "sendBack", { from: left, to: left })).status).toBe(422)
  }),
)

// One JSON-RPC call to the messaging tools, as a turn's CLI makes it with its token.
const mcp = (entry: Entry, token: string, method: string, params: object, session?: string) =>
  Effect.promise(async () => {
    const response = (await entry.handleRequest(
      new Request(local + "/api/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: "Bearer " + token,
          ...(session ? { "mcp-session-id": session, "mcp-protocol-version": "2025-06-18" } : {}),
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }),
    ))!
    return { session: response.headers.get("mcp-session-id") ?? "", body: (await response.json()) as any }
  })

live("lets a running turn's agent list and message other threads, a few hops at most", () =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.promise(() => mkdtemp(join(tmpdir(), "threads-"))),
      (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
    )
    // Each fake CLI stays busy until the test releases that specific turn.
    const tokens = join(dir, "tokens")
    yield* Effect.promise(() => writeFile(tokens, ""))
    const entry = yield* serve(
      `
      const config = JSON.parse(process.argv[process.argv.indexOf("--mcp-config") + 1])
      const token = config.mcpServers["adeptus-code"].headers.Authorization.slice("Bearer ".length)
      console.log(JSON.stringify({ type: "system", subtype: "init", model: "m", session_id: "s" }))
      let prompt = ""
      process.stdin.on("data", c => prompt += c).on("end", () => {
        require("node:fs").writeFileSync(${JSON.stringify(tokens)} + token, prompt)
        require("node:fs").appendFileSync(${JSON.stringify(tokens)}, token + "\\n")
        const timer = setInterval(() => {
          if (!require("node:fs").existsSync(${JSON.stringify(tokens)} + token + ".finish")) return
          clearInterval(timer)
          console.log(JSON.stringify({ type: "result", is_error: false, duration_ms: 1, num_turns: 1 }))
        }, 10)
      })`,
      undefined,
      undefined,
      undefined,
      true,
    )
    // Wait for the next CLI to receive its prompt, even on a busy runner.
    const nextToken = (previous: string) => Effect.promise(async () => (await readFile(tokens, "utf8")).trim().split("\n").at(-1)!).pipe(
      Effect.delay("10 millis"),
      Effect.repeat({ until: (token) => token !== previous }),
      Effect.timeout("30 seconds"),
    )
    const call = (token: string, name: string, args: object) =>
      Effect.gen(function* () {
        const { session } = yield* mcp(entry, token, "initialize", {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "test", version: "1" },
        })
        return (yield* mcp(entry, token, "tools/call", { name, arguments: args }, session)).body.result
      })
    const text = (result: any): string => result.content.map((part: any) => part.text).join("")

    const a = yield* startTurn(entry, "Send an earlier request to another thread")
    const ta = yield* nextToken("")
    const b = yield* startTurn(entry, "b")
    const tb = yield* nextToken(ta)
    yield* post(entry, "/t/" + b, "stop")
    yield* read(yield* get(entry, `/api/turns/${b}/events`))

    // A's agent sees B, and its message starts B's next turn.
    const listed = yield* call(ta, "list_threads", {})
    expect(JSON.parse(text(listed))).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: b, title: "b" })]),
    )
    expect(text(yield* call(ta, "send_message", { thread: b, text: "one", needs_reply: false }))).toContain("Sent")
    // Hops: a person asked A (0), A told B (1), B tells A (2), A tells B (3), and B may not go on.
    // Neither sender can finish until both tools return. Release the two recipients separately.
    const fromB = yield* nextToken(tb)
    const queued = yield* Effect.all([
      call(fromB, "send_message", { thread: a, text: "two", needs_reply: false }),
      call(ta, "send_message", { thread: b, text: "crossing", needs_reply: false }),
    ], { concurrency: 2 }).pipe(Effect.timeout("30 seconds"))
    expect(queued.map(text)).toEqual([expect.stringContaining("Queued"), expect.stringContaining("Queued")])
    expect(text(yield* call(fromB, "send_message", { thread: a, text: "second note", needs_reply: false }))).toContain("Queued")
    const finish = (token: string) => Effect.promise(() => writeFile(tokens + token + ".finish", ""))
    const promptOf = (token: string) => Effect.promise(() => readFile(tokens + token, "utf8"))
    yield* finish(ta)
    const fromA = yield* nextToken(fromB)
    const delivered = yield* promptOf(fromB)
    expect(delivered).toContain(`Sender ID:\n${a}\n`)
    expect(delivered).not.toContain("Send an earlier request")
    expect(yield* promptOf(fromA)).toMatch(/two[\s\S]*second note/)
    yield* finish(fromB)
    const crossing = yield* nextToken(fromA)
    expect(yield* promptOf(crossing)).toContain("crossing")
    expect(text(yield* call(crossing, "send_message", { thread: a, text: "cancel me", needs_reply: false }))).toContain("Queued")
    expect(text(yield* call(fromA, "send_message", { thread: b, text: "three", needs_reply: false }))).toContain("Queued")
    yield* finish(crossing)
    const last = yield* nextToken(crossing)
    expect(yield* promptOf(last)).toMatch(/three$/)
    yield* post(entry, "/t/" + a, "stop")
    const history = yield* read(yield* get(entry, `/api/turns/${a}/events`))
    expect(history.filter(({ event }) => event === "prompt")).toHaveLength(2)
    expect(history.at(-1)?.data).toEqual({ _tag: "failed", reason: "Stopped." })
    const refused = yield* call(last, "send_message", { thread: a, text: "four", needs_reply: false })
    expect(refused.isError).toBe(true)
    expect(text(refused)).toContain("already passed 3 messages")
    // A token from a turn that ended speaks for nobody.
    const ended = yield* call(ta, "send_message", { thread: b, text: "late", needs_reply: false })
    expect(ended.isError).toBe(true)
    expect(text(ended)).toContain("This turn has ended")
    yield* post(entry, "/t/" + b, "remove")
    expect((yield* get(entry, `/api/turns/${b}/events`)).status).toBe(404)
  }),
)

live("resumes a waiting thread after a restart with tools on the port this server answers", () =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.promise(() => mkdtemp(join(tmpdir(), "threads-"))),
      (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
    )
    const log = (id: string, ...events: ReadonlyArray<object>) =>
      Effect.promise(() => writeFile(join(dir, id + ".jsonl"), events.map((event) => JSON.stringify({ at: 0, began: 1, event }) + "\n").join("")))
    const done = { _tag: "done", ok: true, ms: 1 }
    yield* log("lead", { _tag: "prompt", text: "Lead", mode: "build" }, { _tag: "child", thread: "helper" }, done)
    yield* log("helper", { _tag: "prompt", text: "Job", mode: "build", parent: "lead", forwarded: true }, done)
    const config = join(dir, "config")
    const entry = yield* serve(
      `require("node:fs").writeFileSync(${JSON.stringify(config)}, process.argv[process.argv.indexOf("--mcp-config") + 1])`,
      undefined, undefined, dir, true,
    )
    yield* Effect.promise(async () => (await entry.handleRequest(new Request("http://localhost:5177/_data/workspace", { headers: { ...ours, host: "localhost:5177" } })))!.text())
    const written = yield* Effect.tryPromise(() => readFile(config, "utf8")).pipe(
      Effect.filterOrFail((text) => text !== ""),
      Effect.retry({ schedule: Schedule.spaced("10 millis"), times: 3000 }),
    )
    expect(JSON.parse(written).mcpServers["adeptus-code"].url).toBe("http://localhost:5177/api/mcp")
  }),
)

live("ends a CLI's commands in groups of their own when the server is told to exit", () =>
  Effect.gen(function* () {
    // Like Codex, the CLI starts its command detached, so killing the CLI's group misses it.
    const cli = `
      const tool = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { detached: true })
      console.log(tool.pid)
      setInterval(() => {}, 1000)`
    const host = `
      import { Effect } from "effect"
      import { agentProcess } from ${JSON.stringify(new URL("./agent.server.ts", import.meta.url).href)}
      Effect.runFork(Effect.scoped(Effect.gen(function* () {
        const child = yield* agentProcess([process.execPath, "-e", ${JSON.stringify(cli)}], process.cwd())
        child.stdout.pipe(process.stdout)
        yield* Effect.never
      })))
      // Ends with the test's process, however that ends. Vitest would wait for it for ever.
      process.stdin.resume().on("end", () => process.exit())
      setInterval(() => {}, 1000)`
    const server = yield* Effect.acquireRelease(
      Effect.sync(() => spawn(process.execPath, ["--input-type=module", "-e", host], { stdio: ["pipe", "pipe", "inherit"] })),
      (server) => Effect.sync(() => server.kill("SIGTERM")),
    )
    const tool = yield* Effect.promise(() => new Promise<number>((resolve) => server.stdout.once("data", (data) => resolve(Number(data)))))
    expect(alive(tool)).toBe(true)
    const closed = new Promise((resolve) => server.once("exit", resolve))
    server.kill("SIGTERM")
    yield* Effect.promise(() => closed)
    const survived = !(yield* gone(tool))
    if (survived) process.kill(tool, "SIGKILL")
    expect(survived).toBe(false)
  }),
)

live("stops a turn nobody is reading, but not while someone reads it", () =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.promise(() => mkdtemp(join(tmpdir(), "threads-"))),
      (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
    )
    const entry = yield* serve(
      `
      console.log(JSON.stringify({ type: "system", subtype: "init", model: String(process.pid), session_id: "s" }))
      setInterval(() => {}, 1000)`,
      "300 millis", undefined, dir,
    )
    // The last entry of a turn's log, with when it happened.
    const last = (id: string) =>
      Effect.promise(async () => {
        const text = await (await entry.handleRequest(new Request(local + "/api/turns/" + id + "/events", { headers: ours })))!.text()
        const data = text.split("\n").filter((line) => /^data: ?\{/.test(line)).map((line) => JSON.parse(line.slice(5)))
        return { pids: data.filter(({ event }) => event._tag === "start").map(({ event }) => Number(event.model)), last: data[data.length - 1] }
      })
    // Waits until the turn has ended, from its file: reading the turn itself would keep it going.
    const ended = (id: string) =>
      Effect.promise(() => readFile(join(dir, id + ".jsonl"), "utf8")).pipe(
        Effect.delay("20 millis"),
        Effect.repeat({ until: (text) => text.includes('"_tag":"failed"') }),
        Effect.timeout("30 seconds"),
      )
    const reason = "Stopped because nobody had this turn open."

    // Nobody opens the turn's page.
    const unread = yield* startTurn(entry)
    yield* ended(unread)
    const forgotten = yield* last(unread)
    expect(forgotten.last.event).toEqual({ _tag: "failed", reason })
    // On a busy machine the limit can pass before the CLI gives its pid. The one below always does.
    expect(yield* gone(...forgotten.pids)).toBe(true)

    // A reader holds the connection open well past the limit, then leaves.
    const read = yield* startTurn(entry)
    const body = (yield* get(entry, "/api/turns/" + read + "/events")).body!.getReader()
    yield* started(entry, read)
    yield* Effect.sleep("800 millis")
    yield* Effect.promise(() => body.cancel())
    yield* ended(read)
    const watched = yield* last(read)
    expect(watched.last.event).toEqual({ _tag: "failed", reason })
    expect(watched.pids).toHaveLength(1)
    expect(yield* gone(...watched.pids)).toBe(true)
    // It ran on while read, so it stopped only a limit after the reader left.
    expect(watched.last.at).toBeGreaterThan(1)
  }),
)

live("gives a turn nobody watches the whole limit again after it waited for a background command", () =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(Effect.promise(() => mkdtemp(join(tmpdir(), "unread-"))), (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })))
    const pipe = join(dir, "pipe")
    execFileSync("mkfifo", [pipe])
    // A busy computer can take seconds to start Node, or to wake what sleeps. So a shell stands in for the CLI,
    // and goes on when this test says so, whose clock is the one of the limit.
    const print = (...lines: ReadonlyArray<object>) => lines.map((line) => `echo '${JSON.stringify(line)}'`).join("\n")
    const turns = yield* makeTurns({ idleAfter: "3 seconds", grace: 200, command: ["/bin/sh", "-c", `
      ${print(init, background({ task_id: "a" }), say("Answer"), result(1))}
      exec 3< '${pipe}'
      read go <&3
      ${print(background(), init, say("More"))}
      read go <&3
      ${print(result(2))}`, "--"] })
    const id = yield* turns.start("hello", plan)
    // It opens once the shell reads, so after the command began.
    const stand = yield* Effect.acquireRelease(Effect.promise(() => open(pipe, "w")), (file) => Effect.promise(() => file.close()))
    // A shell that was stopped can't be told. How the turn ended says so below.
    const goOn = Effect.promise(() => stand.write("go\n").catch(() => {}))
    // The command ends after the limit for a turn nobody reads, and the rest takes most of another.
    yield* Effect.delay(goOn, "3500 millis")
    yield* Effect.delay(goOn, "2 seconds")
    const ended = yield* Option.getOrThrow(turns.get(id)).pipe(
      Effect.delay("10 millis"), Effect.repeat({ until: ({ state }) => state !== "running" }), Effect.timeout("20 seconds"))
    expect(ended.state).toBe("done")
  }),
)

live("tells the shell when a turn starts or ends, and when the working tree changes", () =>
  Effect.gen(function* () {
    const tree = yield* SubscriptionRef.make(0)
    const entry = yield* serve(`setTimeout(() => process.exit(0), 300)`, undefined, SubscriptionRef.changes(tree))
    const response = yield* get(entry, "/api/events")
    // The feed never ends on its own: closing it also ends a read still waiting.
    const body = yield* Effect.acquireRelease(
      Effect.sync(() => response.body!.pipeThrough(new TextDecoderStream()).getReader()),
      (body) => Effect.promise(() => body.cancel()),
    )
    let text = ""
    // Each feed's counts sent so far, waiting for at least `count` events in all.
    const versions = (count: number) =>
      Effect.promise(async () => {
        const seen = () => [...text.matchAll(/^event: ?(\w+)\ndata: ?(\d+)$/gm)]
        while (seen().length < count) {
          const { done, value } = await body.read()
          if (done) break
          text += value
        }
        const of = (feed: string) => seen().filter((match) => match[1] === feed).map((match) => Number(match[2]))
        return { threads: of("threads"), tree: of("tree"), accounts: of("accounts"), places: of("places") }
      }).pipe(Effect.timeout("30 seconds"))
    // A reader that connects first learns each current count.
    expect(yield* versions(4)).toEqual({ threads: [0], tree: [0], accounts: [0], places: [0] })
    // And that the server gives signs, so it can tell a connection that died. With an ID, a browser would resume from it.
    expect(text.split("\n\n").filter((block) => block.includes("alive"))).toEqual([expect.stringMatching(/^event: ?alive\ndata: ?yes$/)])
    yield* startTurn(entry)
    expect(yield* versions(5)).toEqual({ threads: [0, 1], tree: [0], accounts: [0], places: [0] })
    // The turn ended on the server, with no one reading it.
    expect(yield* versions(6)).toEqual({ threads: [0, 1, 2], tree: [0], accounts: [0], places: [0] })
    // The working tree changed, say because the turn edited a file.
    yield* SubscriptionRef.set(tree, 1)
    expect(yield* versions(7)).toEqual({ threads: [0, 1, 2], tree: [0, 1], accounts: [0], places: [0] })
  }),
)

live("accepts a reply as soon as the client receives done even if the CLI exits late", () =>
  Effect.gen(function* () {
    const turns = yield* makeTurns({ command: fake(`
      process.stdin.resume().on('end', () => {
        console.log(JSON.stringify({ type: 'result', duration_ms: 2 }))
        setTimeout(() => process.exit(0), 300)
      })`) })
    const id = yield* turns.start("first", plan)
    yield* Option.getOrThrow(turns.read(id, 0)).pipe(Stream.takeUntil(({ entry }) => entry.event._tag === "done"), Stream.runDrain)
    expect(yield* turns.reply(id, "second", plan)).toBe(id)
  }),
)

live("keeps threads on disk, and ends a turn the server was running when it stopped", () =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.promise(() => mkdtemp(join(tmpdir(), "threads-"))),
      (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
    )
    const script = `
      process.stdin.resume().on("end", () => {
        console.log(JSON.stringify({ type: "system", subtype: "init", model: "m", session_id: "s1" }))
        console.log(JSON.stringify({ type: "result", is_error: false, duration_ms: 1, num_turns: 1 }))
      })`
    // The first server runs a turn to its end, then shuts down.
    const [ended, open] = yield* Effect.scoped(
      Effect.gen(function* () {
        const turns = yield* makeTurns({ command: fake(script), grace: 200, dir })
        const id = yield* turns.start("First\nsecond line", plan)
        yield* Stream.runDrain(Option.getOrThrow(turns.read(id, 0)))
        return [id, crypto.randomUUID()] as const
      }),
    )
    // A server that stopped mid-turn left a log with no end; a torn last line is skipped.
    const prompt = JSON.stringify({ at: 0, event: { _tag: "prompt", text: "Half done" } })
    // It was last active an hour before the other thread.
    const hourAgo = new Date(Date.now() - 3_600_000)
    yield* Effect.promise(async () => {
      await writeFile(join(dir, open + ".jsonl"), prompt + "\n" + '{"at":1,"ev')
      await utimes(join(dir, open + ".jsonl"), hourAgo, hourAgo)
    })

    const turns = yield* makeTurns({ command: fake(script), grace: 200, dir })
    // The newest activity is on top. Rewriting the open turn's file kept its time, so it
    // stays below the thread that was active after it.
    expect((yield* turns.list).map(({ id, title, state, turns }) => ({ id, title, state, turns }))).toEqual([
      { id: ended, title: "First\nsecond line", state: "done", turns: 1 },
      { id: open, title: "Half done", state: "stopped", turns: 1 },
    ])
    // Filesystems keep the time at their own precision, and reading it rounds down to a millisecond.
    const kept = (yield* Effect.promise(() => stat(join(dir, open + ".jsonl")))).mtimeMs
    expect(Math.abs(kept - hourAgo.getTime())).toBeLessThan(2)
    const log = yield* Stream.runCollect(Option.getOrThrow(turns.read(ended, 0)))
    expect(log.map(({ entry }) => entry.event._tag)).toEqual(["prompt", "start", "done"])
    // A page loads what that log comes to.
    expect(yield* Option.getOrThrow(turns.soFar(ended))).toMatchObject({ seen: 3, ended: 1, status: { _tag: "Done" } })
    // A follow-up resumes the same Claude session after the restart.
    yield* turns.reply(ended, "Again", plan)
    yield* Stream.runDrain(Option.getOrThrow(turns.read(ended, 3)))
    expect((yield* Option.getOrThrow(turns.get(ended))).turns).toBe(2)
    // The stopped turn's end was written too, so the next restart reads the same.
    const lines = (yield* Effect.promise(() => readFile(join(dir, open + ".jsonl"), "utf8"))).trim().split("\n")
    expect(JSON.parse(lines.at(-1)!).event).toEqual({ _tag: "failed", reason: "Stopped when the server restarted." })
  }),
)

live("keeps the other threads when one's file can't be read, and lists it again once it can", () =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.promise(() => mkdtemp(join(tmpdir(), "threads-"))),
      (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
    )
    const log = (text: string) => [{ _tag: "prompt", text }, { _tag: "done", ok: true, ms: 2, turns: 1 }]
      .map((event) => JSON.stringify({ at: 0, event }) + "\n").join("")
    const child = JSON.stringify({ at: 0, event: { _tag: "child", thread: "bad" } }) + "\n"
    const bad = join(dir, "bad.jsonl")
    // A folder in the file's place can't be read by any user, and a link to nothing can't be looked up.
    yield* Effect.promise(async () => {
      await writeFile(join(dir, "good.jsonl"), log("good") + child)
      await mkdir(bad)
      await symlink(join(dir, "nowhere"), join(dir, "lost.jsonl"))
    })
    const turns = yield* makeTurns({ dir })
    expect((yield* turns.list).map(({ id }) => id)).toEqual(["good"])
    expect((yield* Effect.flip(turns.reply("bad", "Again", plan))).message).toContain("can't be read")
    yield* Effect.promise(async () => {
      await rm(bad, { recursive: true })
      await writeFile(bad, log("bad"))
    })
    expect((yield* turns.list).map(({ id, title }) => id + " " + title).sort()).toEqual(["bad bad", "good good"])
  }),
)

live("imports a missed provider turn once without writing the handoff into the log", () =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.promise(() => mkdtemp(join(tmpdir(), "threads-"))),
      (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
    )
    const file = join(dir, "mixed.jsonl")
    const done = { _tag: "done", ok: true, ms: 2, turns: 1 }
    const history = [
      { _tag: "prompt", text: "first" }, { _tag: "start", model: "legacy", session: "original" }, done,
      { _tag: "prompt", text: "second" }, { _tag: "start", provider: "codex", model: "gpt", session: "other" },
      { _tag: "text", text: "PEAR37" }, done,
    ].map((event) => JSON.stringify({ at: 0, event }) + "\n").join("")
    yield* Effect.promise(() => writeFile(file, history))
    const command = fake(`
      const input = require("node:fs").readFileSync(0, "utf8")
      const session_id = process.argv[process.argv.indexOf("--resume") + 1]
      console.log(JSON.stringify({ type: "system", subtype: "init", model: input, session_id }))
      console.log(JSON.stringify({ type: "result", is_error: false, duration_ms: 2, num_turns: 1 }))`)
    const follow = (prompt: string) => Effect.scoped(Effect.gen(function* () {
      const turns = yield* makeTurns({ dir, command })
      yield* turns.reply("mixed", prompt, plan)
      const events = yield* Stream.runCollect(Option.getOrThrow(turns.read("mixed", 0)))
      return events.map(({ entry }) => entry.event).slice(-3)
    }))
    expect(yield* follow("third")).toMatchObject([
      { _tag: "prompt", text: "third" },
      { _tag: "start", session: "original", model: expect.stringMatching(/second.*PEAR37.*third$/s) }, done,
    ])
    expect(yield* follow("fourth")).toMatchObject([
      { _tag: "prompt", text: "fourth" }, { _tag: "start", session: "original", model: "fourth" }, done,
    ])
  }),
)

live("reopens a Claude bookmark outside the recent 50 and resumes its original session", () =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.promise(() => mkdtemp(join(tmpdir(), "threads-"))),
      (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
    )
    const old = join(dir, "old.jsonl")
    const history = [
      { _tag: "prompt", text: "original" },
      { _tag: "start", model: "old-model", session: "old-session" },
      { _tag: "done", ok: true, ms: 2, turns: 1 },
    ].map((event) => JSON.stringify({ at: 0, event }) + "\n").join("")
    yield* Effect.promise(async () => {
      await writeFile(old, history)
      await utimes(old, 1, 1)
      await Promise.all(Array.from({ length: 50 }, (_, n) => writeFile(join(dir, `${n}.jsonl`), history)))
    })
    const command = fake(`
      const resumed = process.argv[process.argv.indexOf("--resume") + 1]
      console.log(JSON.stringify({ type: "system", subtype: "init", model: "new-model", session_id: resumed }))
      console.log(JSON.stringify({ type: "result", is_error: false, duration_ms: 2, num_turns: 1 }))`)
    const turns = yield* makeTurns({ dir, command })
    const recent = yield* turns.list
    expect(recent).toHaveLength(50)
    expect(recent.some(({ id }) => id === "old")).toBe(false)
    expect((yield* Option.getOrThrow(turns.get("old"))).title).toBe("original")
    yield* turns.reply("old", "continue", { ...plan, model: "haiku" })
    const log = yield* Stream.runCollect(Option.getOrThrow(turns.read("old", 0)))
    expect(log.map(({ entry }) => entry.event).filter((event) => event._tag === "start")).toEqual([
      { _tag: "start", provider: "claude", model: "old-model", session: "old-session" },
      { _tag: "start", provider: "claude", model: "new-model", session: "old-session" },
    ])
    expect((yield* turns.list)[0]).toMatchObject({ id: "old", model: "haiku", turns: 2 })
    const restarted = yield* makeTurns({ dir, command })
    expect((yield* Option.getOrThrow(restarted.get(recent.at(-1)!.id))).title).toBe("original")
    expect((yield* Option.getOrThrow(restarted.get("old"))).turns).toBe(2)
  }),
)

for (const linked of [false, true]) live(`hands the threads over when new services build before the old ones are released${linked ? ", also when they know the folder by a link" : ""}`, () =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.promise(() => mkdtemp(join(tmpdir(), "threads-"))),
      (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
    )
    // A CLI that reports a tool call every 50 ms and never ends on its own.
    const busy = fake(`
      process.stdin.resume().on("end", () => {
        console.log(JSON.stringify({ type: "system", subtype: "init", model: "m", session_id: "s1" }))
        let n = 0
        setInterval(() => console.log(JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "t" + n++, name: "Read", input: {} }] } })), 50)
      })`)
    const old = yield* makeTurns({ command: busy, grace: 200, dir })
    const id = yield* old.start("Keep going", plan)
    yield* Option.getOrThrow(old.read(id, 0)).pipe(Stream.takeUntil(({ entry }) => entry.event._tag === "tool"), Stream.runDrain)
    // The dev server builds the next services while the old ones still hold a request.
    if (linked) yield* Effect.acquireRelease(Effect.promise(() => symlink(dir, dir + "-link")), () => Effect.promise(() => rm(dir + "-link", { force: true })))
    const next = yield* makeTurns({ command: busy, grace: 200, dir: linked ? dir + "-link" : dir })
    const file = Effect.promise(() => readFile(join(dir, id + ".jsonl"), "utf8"))
    const written = (yield* file).trim().split("\n")
    expect(JSON.parse(written.at(-1)!).event).toEqual({ _tag: "failed", reason: "Stopped when the server restarted." })
    expect((yield* Option.getOrThrow(next.get(id))).state).toBe("stopped")
    // The old services refuse new turns, and their stopped turn writes nothing more.
    expect((yield* Effect.flip(old.start("Another", plan))).message).toBe("The server restarted. Reload the page and try again.")
    yield* Effect.sleep("300 millis")
    expect((yield* file).trim().split("\n")).toEqual(written)
  }),
)

live("ends an open change feed when new services take over, so the browser connects to them", () =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.promise(() => mkdtemp(join(tmpdir(), "threads-"))),
      (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
    )
    const old = yield* serve(`process.exit(0)`, undefined, undefined, dir)
    const feed = (yield* get(old, "/api/events")).body!.getReader()
    yield* Effect.promise(() => feed.read())
    const next = yield* serve(`process.exit(0)`, undefined, undefined, dir)
    yield* get(next, "/_data/workspace")
    const ended = Effect.promise(async () => {
      while (!(await feed.read()).done);
      return true
    })
    expect(yield* ended.pipe(Effect.timeout("30 seconds"))).toBe(true)
  }),
)

live("commits from the Changes panel on any page, but not while a turn is running", () =>
  Effect.gen(function* () {
    // A CLI that keeps its turn running until it is stopped.
    const entry = yield* serve(`
      console.log(JSON.stringify({ type: "system", subtype: "init", model: "m", session_id: "s" }))
      setInterval(() => {}, 1000)`)
    // The shell owns the form, so it posts from whichever page is open.
    expect((yield* post(entry, "/", "commit", { message: "   " })).status).toBe(422)
    const id = yield* startTurn(entry)
    yield* started(entry, id)
    const refused = yield* post(entry, "/t/" + id, "commit", { message: "Save work" })
    expect(refused.status).toBe(409)
    const redrawn = yield* Effect.promise(() => refused.text())
    expect(redrawn).toContain("A turn is running")
    // Without JavaScript the redrawn form keeps the message, so nobody types it again.
    expect(redrawn).toMatch(/name="message" value="Save work"/)
    yield* post(entry, "/t/" + id, "stop")
    yield* read(yield* get(entry, "/api/turns/" + id + "/events"))
    const made = yield* post(entry, "/t/" + id, "commit", { message: "Save work" })
    expect(made.status).toBe(303)
    expect(made.headers.get("location")).toBe("/t/" + id)
  }),
)

live("starts a turn that is asked for during a commit once the commit is made, also one that was cut off", () =>
  Effect.gen(function* () {
    const turns = yield* makeTurns({ command: fake(`
      process.stdin.resume().on("end", () => {
        console.log(JSON.stringify({ type: "system", subtype: "init", model: "m", session_id: "s" }))
        console.log(JSON.stringify({ type: "result", is_error: false, duration_ms: 1, num_turns: 1 }))
      })`), grace: 200 })
    const tags = (id: string) => Effect.map(Stream.runCollect(Option.getOrThrow(turns.read(id, 0))), (all) => all.map(({ entry }) => entry.event._tag))
    const stateOf = (id: string) => Effect.map(Option.getOrThrow(turns.get(id)), ({ state }) => state)
    const during = yield* turns.whileIdle(Effect.gen(function* () {
      const id = yield* turns.start("Meanwhile", plan)
      yield* Effect.sleep("1 second")
      return [id, yield* stateOf(id)] as const
    }))
    const [id, state] = Option.getOrThrow(during)
    expect(state).toBe("running")
    expect(yield* tags(id)).toEqual(["prompt", "start", "done"])
    // The person leaves the page while their commit is being made.
    expect(Option.isNone(yield* turns.whileIdle(Effect.never).pipe(Effect.timeoutOption("50 millis")))).toBe(true)
    expect(yield* tags(yield* turns.start("After", plan)).pipe(Effect.timeout("10 seconds"))).toEqual(["prompt", "start", "done"])
  }),
)

live("renames a thread, keeping its name and place over a restart, and deletes one mid-turn", () =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.promise(() => mkdtemp(join(tmpdir(), "threads-"))),
      (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
    )
    const quick = fake(`
      process.stdin.resume().on("end", () => {
        console.log(JSON.stringify({ type: "system", subtype: "init", model: "m", session_id: "s1" }))
        console.log(JSON.stringify({ type: "result", is_error: false, duration_ms: 1, num_turns: 1 }))
      })`)
    const [older, newer] = yield* Effect.scoped(
      Effect.gen(function* () {
        const turns = yield* makeTurns({ command: quick, grace: 200, dir })
        const older = yield* turns.start("First thread", plan)
        yield* Stream.runDrain(Option.getOrThrow(turns.read(older, 0)))
        yield* Effect.sleep("20 millis")
        const newer = yield* turns.start("Second thread", plan)
        yield* Stream.runDrain(Option.getOrThrow(turns.read(newer, 0)))
        // Renaming the older thread names it without moving it up.
        yield* Effect.sleep("20 millis")
        expect(yield* turns.rename(older, "Renamed")).toBe("Renamed")
        return [older, newer] as const
      }),
    )
    const turns = yield* makeTurns({ command: quick, grace: 200, dir })
    expect((yield* turns.list).map(({ id, title, state }) => ({ id, title, state }))).toEqual([
      { id: newer, title: "Second thread", state: "done" },
      { id: older, title: "Renamed", state: "done" },
    ])
    // A rename after a turn isn't read as an open turn: nothing was appended on restart.
    const lines = (yield* Effect.promise(() => readFile(join(dir, older + ".jsonl"), "utf8"))).trim().split("\n")
    expect(JSON.parse(lines.at(-1)!).event).toEqual({ _tag: "title", text: "Renamed" })
    // Deleting a thread deletes its file, so it stays gone after a restart.
    yield* turns.remove(newer)
    expect(yield* Effect.promise(() => stat(join(dir, newer + ".jsonl")).then(() => true, () => false))).toBe(false)
    expect((yield* turns.list).map(({ id }) => id)).toEqual([older])
  }),
)

live("renames and deletes from the thread page's forms", () =>
  Effect.gen(function* () {
    const entry = yield* serve(`
      console.log(JSON.stringify({ type: "system", subtype: "init", model: "m", session_id: "s" }))
      setInterval(() => {}, 1000)`)
    const id = yield* startTurn(entry)
    expect((yield* post(entry, "/t/" + id, "rename", { title: "  " })).status).toBe(422)
    expect((yield* post(entry, "/t/" + id, "rename", { title: "x".repeat(121) })).status).toBe(422)
    const renamed = yield* post(entry, "/t/" + id, "rename", { title: "  Better name  " })
    expect(renamed.status).toBe(303)
    expect(renamed.headers.get("location")).toBe("/t/" + id)
    // Deleting the running thread stops its turn and moves on to a new thread.
    const deleted = yield* post(entry, "/t/" + id, "remove")
    expect(deleted.status).toBe(303)
    expect(deleted.headers.get("location")).toBe("/")
    expect((yield* get(entry, "/api/turns/" + id + "/events")).status).toBe(404)
  }),
)
