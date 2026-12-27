import { execFileSync } from "node:child_process"
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect, Exit, Option, Scope } from "effect"
import { builtInJobs } from "../model/crew"
import type { Jobs, PlanStates, ThreadSummary } from "../model/threads"
import { makeTurns } from "../server/turns/turns.server"
import { makeWorktrees } from "../server/git/worktree.server"
import { personOf } from "./crews.fake"

// What the tests of worktrees and conversations share: a repository, a server for it, and an agent that does as its prompt says.

// Real git in a temporary repository. Its one check fails while a file named "broken" exists.
export const repository = Effect.acquireRelease(
  Effect.promise(async () => {
    const dir = await mkdtemp(join(tmpdir(), "worktree-"))
    const git = (cwd: string, ...args: ReadonlyArray<string>) => execFileSync("git", args, { cwd, stdio: "pipe" }).toString().trim()
    git(dir, "init", "-q", "-b", "main")
    git(dir, "config", "user.name", "t")
    git(dir, "config", "user.email", "t@t")
    await mkdir(join(dir, "node_modules"))
    await writeFile(join(dir, ".gitignore"), "node_modules\n.adeptus-code/\n")
    await writeFile(join(dir, "a.txt"), "one\n")
    git(dir, "add", ".")
    git(dir, "commit", "-qm", "first")
    const write = async (cwd: string, name: string, text: string) => {
      await writeFile(join(cwd, name), text)
      git(cwd, "add", "-A")
      git(cwd, "commit", "-qm", "write " + name)
    }
    return { dir, git, write }
  }),
  ({ dir }) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
)
export const text = (dir: string, name: string) => Effect.promise(() => readFile(join(dir, name), "utf8"))

export const build = { mode: "build", model: "default", effort: "medium" } as const
export interface Called {
  readonly token: string
  readonly prompt: string
  readonly cwd: string
  readonly args: ReadonlyArray<string>
}

/** A server with the switch on, in a repository of its own. The stand-in agent runs each line of its prompt
 * that starts with "SH ", where it works, and with "HOLD" it goes on until `release`. The checks write their
 * names to `ran`, and fail while a file named "broken" exists. A builder that gets its work back runs the command in `mend`.
 * A turn on one of the models that `runOut` names ends as the plan runs out, once it ran its commands.
 * With "HOLD AGAIN", the turn that goes on after that holds too. One that goes on after a restart runs `mend`, and holds while
 * the file `stay` is there. With "SAYS" a turn says something, so that its session is worth going on with. */
export const conversing = Effect.gen(function* () {
  const { dir, git, write } = yield* repository
  const kept = join(dir, ".adeptus-code")
  const [calls, ran, gate, mend, out, stay] = [join(kept, "calls"), join(kept, "ran"), join(kept, "gate"), join(kept, "mend"), join(kept, "out"), join(kept, "stay")]
  yield* Effect.promise(async () => {
    await mkdir(join(kept, "threads"), { recursive: true })
    await writeFile(calls, "")
    await writeFile(ran, "")
  })
  const script = `
    const fs = require("node:fs"), { execSync } = require("node:child_process"), calls = ${JSON.stringify(calls)}
    // Codex's app-server, which only holds until its release.
    const outFor = (model) => { try { const out = JSON.parse(fs.readFileSync(${JSON.stringify(out)}, "utf8")); return out.models.includes(model) && out } catch {} }
    const codex = () => {
      const out = (line) => console.log(JSON.stringify(line)), threadId = crypto.randomUUID()
      const sandbox = { "read-only": "readOnly", "workspace-write": "workspaceWrite", "danger-full-access": "dangerFullAccess" }
      let token, model
      require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
        const { id, method, params } = JSON.parse(line)
        if (id === undefined) return
        const open = method === "thread/start" || method === "thread/resume"
        if (method === "account/rateLimits/read") return out({ id, result: { rateLimits: { limitId: "codex", primary: { usedPercent: 100, resetsAt: outFor(model)?.until }, secondary: null } } })
        if (open) model = params.model
        if (open) token = params.config.mcp_servers["adeptus-code"].http_headers.Authorization.slice(7)
        out({ id, result: open ? { thread: { id: threadId }, model: params.model, modelProvider: "openai", approvalPolicy: params.approvalPolicy, approvalsReviewer: params.approvalsReviewer, sandbox: { type: sandbox[params.sandbox] } }
          : method === "account/read" ? { account: { type: "chatgpt" } }
          : method === "hooks/list" ? { data: [{ hooks: [{ key: "/<session-flags>/config.toml:pre_tool_use:0:0", currentHash: "test", trustStatus: "trusted", enabled: true }] }] } : {} })
        if (method !== "turn/start") return
        const prompt = params.input[0].text
        fs.appendFileSync(calls, JSON.stringify({ token, prompt, cwd: process.cwd(), args: process.argv.slice(1) }) + "\\n")
        const limit = outFor(params.model ?? model)
        if (limit) return out({ method: "turn/completed", params: { threadId, turn: { status: "failed", error: { message: "You've hit your usage limit.", codexErrorInfo: "usageLimitExceeded" } } } })
        const timer = setInterval(() => { if (prompt.includes("HOLD") && !fs.existsSync(calls + token)) return; clearInterval(timer); out({ method: "turn/completed", params: { threadId, turn: { status: "completed", durationMs: 1 } } }) }, 10)
      })
    }
    const claude = () => {
    const token = JSON.parse(process.argv[process.argv.indexOf("--mcp-config") + 1]).mcpServers["adeptus-code"].headers.Authorization.slice(7)
    const say = (line) => console.log(JSON.stringify(line))
    let prompt = ""
    process.stdin.on("data", (c) => (prompt += c)).on("end", () => {
      say({ type: "system", subtype: "init", model: "m", session_id: "s" })
      const last = prompt.slice(prompt.lastIndexOf("Current request:") + 1)
      const results = last.includes("Results from the threads")
      const commands = results ? [] : [...last.matchAll(/^SH (.*)$/gm)]
      // A thread that a test set up wrongly works in the folder of the tests, which is a real checkout.
      if (commands.length && !process.cwd().startsWith(fs.realpathSync(${JSON.stringify(dir)}))) throw new Error("Not in the test's repository: " + process.cwd())
      for (const [, command] of commands) execSync(command, { stdio: "pipe" })
      const back = last.includes("Note from the server: it restarted")
      if (last.includes("SAYS")) say({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "On it." } } })
      if ((back || last.includes("Note from the server: your work isn't finished yet")) && fs.existsSync(${JSON.stringify(mend)})) execSync(fs.readFileSync(${JSON.stringify(mend)}, "utf8"), { stdio: "pipe" })
      fs.appendFileSync(calls, JSON.stringify({ token, prompt, cwd: process.cwd(), args: process.argv.slice(1) }) + "\\n")
      const limit = outFor(process.argv[process.argv.indexOf("--model") + 1])
      if (limit) {
        say({ type: "rate_limit_event", rate_limit_info: { status: "rejected", rateLimitType: limit.window ?? "five_hour", ...(limit.until && { resetsAt: limit.until }) } })
        return say({ type: "result", subtype: "success", is_error: true, api_error_status: 429, result: "You've hit your session limit", duration_ms: 1, num_turns: 1 })
      }
      const end = () => say({ type: "result", is_error: false, duration_ms: 1, num_turns: 1 })
      if (results || !((back && fs.existsSync(${JSON.stringify(stay)})) || last.includes("HOLD") || (last.includes("Note from the server: your plan ran out") && prompt.includes("HOLD AGAIN")))) return end()
      const timer = setInterval(() => { if (fs.existsSync(calls + token)) { clearInterval(timer); end() } }, 10)
    })
    }
    process.argv.includes("--mcp-config") ? claude() : codex()`
  // A shell starts in a few milliseconds, and node on a Mac can take most of a second.
  const named = (name: string) => ["sh", "-c", `while [ -e '${gate}' ]; do sleep 0.02; done; echo ${name} >> '${ran}'; if [ -e broken ]; then echo "a.test.ts broke"; exit 1; fi`]
  /** Without `jobs`, the crew has nobody that tests, so that a builder's work is done once it is in. */
  const start = (branches = true, keepFor?: "0 millis", jobs: Jobs = builtInJobs.map((job) => ({ ...job, on: job.id === "builder" })), plans?: PlanStates) => Effect.gen(function* () {
    const scope = yield* Scope.make()
    // Also when the test ends without its shutdown, or no one would end the agents that hold.
    yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void))
    const worktrees = yield* makeWorktrees({ root: dir, checks: [named("types"), named("tests")] })
    const turns = yield* Scope.provide(makeTurns({ command: [process.execPath, "-e", script, "--"], grace: 0, dir: join(kept, "threads"), messages: true, worktrees, branches, ...(keepFor && { keepFor }), ...(plans && { plans: Effect.sync(() => plans) }) }), scope)
    const person = yield* Scope.provide(personOf(turns), scope)
    yield* person.KeepJobs({ jobs })
    yield* turns.resume
    return { turns, person, worktrees, shutdown: Scope.close(scope, Exit.void) }
  })
  const received = Effect.promise(async () => (await readFile(calls, "utf8")).split("\n").filter(Boolean).map((line): Called => JSON.parse(line)))
  const call = (part: string) => received.pipe(Effect.map((all) => all.find(({ prompt }) => prompt.includes(part))),
    Effect.delay("10 millis"), Effect.repeat({ until: (found) => found !== undefined }), Effect.timeout("30 seconds"), Effect.map((found) => found!))
  const release = ({ token }: Called) => Effect.promise(() => writeFile(calls + token, ""))
  /** Until `until`, in seconds by the clock, or until this is called without models. */
  const runOut = (models: ReadonlyArray<string> = [], until?: number, window?: string) => Effect.promise(() => writeFile(out, JSON.stringify({ models, until, window })))
  const branchAt = (cwd: string) => git(cwd, "branch", "--show-current")
  return { dir, git, write, start, received, call, release, runOut, branchAt, gate, mend, stay, ran: text(kept, "ran") }
})
export type Turns = Effect.Success<ReturnType<typeof makeTurns>>
/** A thread's summary, once `until` holds for it. */
export const reach = (turns: Turns, id: string, until: (thread: ThreadSummary) => boolean) =>
  Effect.suspend(() => Option.getOrThrow(turns.get(id))).pipe(Effect.delay("10 millis"), Effect.repeat({ until }), Effect.timeout("90 seconds"))
export const rests = ({ state }: ThreadSummary) => state !== "running"
export const commits = (file: string, text = file) => `SH echo ${text} > ${file} && git add -A && git commit -qm "${file}"`

/** A builder from before the helpers of a conversation shared its worktree, in the logs that a server reads when it starts. It
 * has a worktree of its own, which it gets at its next turn. */
export const older = (dir: string, lead: string, branch: string, title: string) => Effect.promise(async () => {
  const id = crypto.randomUUID()
  const log = (thread: string, ...entries: ReadonlyArray<object>) => appendFile(join(dir, ".adeptus-code/threads", thread + ".jsonl"), entries.map((entry) => JSON.stringify(entry) + "\n").join(""))
  const began = Date.now()
  const job = { id: "builder", name: "Builder", may: "change" }
  await log(lead, { at: 1, event: { _tag: "child", thread: id } })
  await log(id, { at: 0, event: { _tag: "title", text: title } },
    { at: 0, began, event: { _tag: "prompt", text: "Get ready", ...build, forwarded: true, worktree: true, conversation: branch, parent: lead, from: [{ thread: lead, turn: 1, at: began, text: "Get ready", job }] } },
    { at: 1, event: { _tag: "done", ok: true, ms: 1, turns: 1 } },
    { at: 1, event: { _tag: "landed", ok: true } })
  return id
})

export const stands = (state: NonNullable<ThreadSummary["conversation"]>["state"]) => ({ conversation }: ThreadSummary) => conversation?.state === state
// Merged, and Git has said whether main still has it. After a restart that takes a moment.
export const landed = (thread: ThreadSummary) => stands("merged")(thread) && thread.conversation?.merges.at(-1)?.on !== undefined
/** What the person does with a conversation that is ready. */
export const press = (turns: Turns, id: string) => Effect.flatMap(Option.getOrThrow(turns.get(id)), ({ conversation }) => turns.merge(id, conversation!.head!))
