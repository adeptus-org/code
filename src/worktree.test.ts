import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { appendFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect, Exit, Option, Schedule, Scope } from "effect"
import { expect, it } from "@effect/vitest"
import { live } from "./live.fake"
import { makeTurns } from "./turns.server"
import type { ThreadSummary } from "./threads"
import { branchName, branchOf, makeWorktrees, openWorktrees } from "./worktree.server"

// Real git in a temporary repository. Its one check fails while a file named "broken" exists.
const repository = Effect.acquireRelease(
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
const check = [process.execPath, "-e", `if (require("node:fs").existsSync("broken")) { console.log("a.test.ts broke"); process.exit(1) }`]
const land = (trees: Effect.Success<ReturnType<typeof makeWorktrees>>, id: string) =>
  Effect.uninterruptibleMask((restore) => trees.land(id, restore))
const text = (dir: string, name: string) => Effect.promise(() => readFile(join(dir, name), "utf8"))

live("merges what passes, and gives a conflict back to the builder to resolve", () =>
  Effect.gen(function* () {
    const { dir, git, write } = yield* repository
    const trees = yield* makeWorktrees({ root: dir, checks: [check] })
    const one = yield* trees.open("11111111-one")
    const two = yield* trees.open("22222222-two")
    // The linked dependencies are not work of theirs.
    expect(git(one, "status", "--porcelain")).toBe("")
    expect(yield* land(trees, "11111111-one")).toEqual({ ok: true })

    yield* Effect.promise(() => write(one, "a.txt", "from one\n"))
    yield* Effect.promise(() => write(two, "a.txt", "from two\n"))
    // A file that only shows what a conflict looks like is no conflict, wherever it comes from.
    yield* Effect.promise(() => write(one, "guide.md", "<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> main\n"))
    const landed = yield* land(trees, "11111111-one")
    expect(landed).toEqual({ ok: true, commit: git(dir, "rev-parse", "HEAD").slice(0, 7) })
    expect(yield* text(dir, "a.txt")).toBe("from one\n")

    const conflict = yield* land(trees, "22222222-two")
    expect(conflict).toMatchObject({ ok: false, reason: expect.stringContaining("conflicts with main in a.txt.") })
    expect(yield* text(dir, "a.txt")).toBe("from one\n")
    // Its next turn finds the markers, and only needs to edit, add and commit.
    yield* trees.open("22222222-two")
    expect(yield* text(two, "a.txt")).toContain("<<<<<<<")
    // Only its own work counts as its changes, not what main brought.
    expect((yield* openWorktrees(dir)).find(({ id }) => id === "22222222-two")?.base).toBe(git(dir, "rev-parse", "main"))
    // The conflict stays the reason until it is resolved, even if its markers are committed.
    expect(yield* land(trees, "22222222-two")).toEqual(conflict)
    git(two, "add", "-A")
    expect(yield* land(trees, "22222222-two")).toEqual(conflict)
    git(two, "commit", "-qm", "markers and all")
    expect(yield* land(trees, "22222222-two")).toEqual(conflict)
    expect(yield* text(dir, "a.txt")).toBe("from one\n")
    yield* Effect.promise(() => write(two, "a.txt", "from both\n"))
    expect(yield* land(trees, "22222222-two")).toMatchObject({ ok: true, commit: expect.any(String) })
    expect(yield* text(dir, "a.txt")).toBe("from both\n")
  }))

live("records where a builder's work goes although git's config is locked, and finds a lost record again", () =>
  Effect.gen(function* () {
    const { dir, git, write } = yield* repository
    const trees = yield* makeWorktrees({ root: dir, checks: [check] })
    const id = "66666666-six"
    // The thread list asks before the worktree is made.
    expect(yield* trees.target(id)).toBe("")
    const lock = join(dir, ".git", "config.lock")
    yield* Effect.promise(() => writeFile(lock, ""))
    yield* Effect.forkScoped(Effect.andThen(Effect.sleep("300 millis"), Effect.promise(() => rm(lock))))
    const cwd = yield* trees.open(id)
    const key = `branch.${branchOf(id)}.target`
    expect(git(dir, "config", key)).toBe("main")
    expect(yield* trees.target(id)).toBe("main")

    git(dir, "config", "--unset", key)
    yield* Effect.promise(() => write(cwd, "a.txt", "six\n"))
    expect(yield* land(trees, id)).toMatchObject({ ok: true, commit: expect.any(String) })
  }))

live("leaves main alone when work is uncommitted, fails its checks or would overwrite edits", () =>
  Effect.gen(function* () {
    const { dir, git, write } = yield* repository
    const trees = yield* makeWorktrees({ root: dir, checks: [check] })
    const id = "33333333-three"
    const cwd = yield* trees.open(id)
    const first = git(dir, "rev-parse", "HEAD")
    const reason = Effect.map(land(trees, id), (landed) => landed.reason)

    yield* Effect.promise(() => writeFile(join(cwd, "a.txt"), "two\n"))
    expect(yield* reason).toContain("uncommitted changes")
    yield* Effect.promise(() => write(cwd, "broken", "x"))
    expect(yield* reason).toContain("a.test.ts broke")
    git(cwd, "rm", "-q", "broken")
    git(cwd, "commit", "-qm", "fix")
    yield* Effect.promise(() => writeFile(join(dir, "a.txt"), "my own edit\n"))
    expect(yield* reason).toContain("in the way")
    expect(yield* text(dir, "a.txt")).toBe("my own edit\n")
    expect(git(dir, "rev-parse", "HEAD")).toBe(first)

    // An edit elsewhere is no obstacle.
    git(dir, "checkout", "-q", "a.txt")
    yield* Effect.promise(() => writeFile(join(dir, "notes.txt"), "mine\n"))
    expect(yield* land(trees, id)).toMatchObject({ ok: true })
    expect(git(dir, "status", "--porcelain")).toBe("?? notes.txt")
  }))

live("removes a worktree, and keeps the branch only when it has work that was not merged", () =>
  Effect.gen(function* () {
    const { dir, git, write } = yield* repository
    const trees = yield* makeWorktrees({ root: dir, checks: [] })
    const merged = "44444444-four"
    const unfinished = "55555555-five"
    yield* Effect.promise(async () => write(await Effect.runPromise(trees.open(merged)), "b.txt", "b\n"))
    yield* land(trees, merged)
    const cwd = yield* trees.open(unfinished)
    yield* Effect.promise(() => writeFile(join(cwd, "c.txt"), "c\n"))
    expect((yield* openWorktrees(dir)).map(({ id }) => id).sort()).toEqual([merged, unfinished])

    yield* trees.remove(merged)
    yield* trees.remove(unfinished)
    expect(yield* openWorktrees(dir)).toEqual([])
    expect(git(dir, "branch", "--format=%(refname:short)").split("\n")).toEqual([branchOf(unfinished), "main"])
    expect(git(dir, "show", branchOf(unfinished) + ":c.txt")).toBe("c")
    // The link went, not what it points to.
    expect(existsSync(join(dir, "node_modules"))).toBe(true)
  }))

live("keeps a conflict only when asked to, and says which merge is unfinished", () =>
  Effect.gen(function* () {
    const { dir, git, write } = yield* repository
    const trees = yield* makeWorktrees({ root: dir, checks: [] })
    const id = "66666666-six"
    const cwd = yield* trees.open(id)
    yield* Effect.promise(() => write(cwd, "a.txt", "from six\n"))
    yield* Effect.promise(() => write(dir, "a.txt", "from main\n"))

    yield* trees.open(id)
    expect(git(cwd, "status", "--porcelain")).toBe("")
    expect(yield* trees.unfinishedMerge(id)).toEqual(Option.none())
    // Other unfinished work is left as it is, with nothing to say about it.
    yield* Effect.promise(() => writeFile(join(cwd, "b.txt"), "b\n"))
    yield* trees.open(id, true)
    expect(git(cwd, "status", "--porcelain")).toBe("?? b.txt")
    expect(yield* trees.unfinishedMerge(id)).toEqual(Option.none())
    yield* Effect.promise(() => rm(join(cwd, "b.txt")))

    yield* trees.open(id, true)
    expect(yield* text(cwd, "a.txt")).toContain("<<<<<<<")
    expect(Option.getOrThrow(yield* trees.unfinishedMerge(id))).toContain("merge of main, with conflicts in a.txt.")
    // Staging a file resolves nothing while its markers are still in it.
    git(cwd, "add", "a.txt")
    expect(git(cwd, "diff", "--name-only", "--diff-filter=U")).toBe("")
    expect(Option.getOrThrow(yield* trees.unfinishedMerge(id))).toContain("with conflicts in a.txt.")
    git(cwd, "checkout", "-m", "a.txt")
    // Resolved to its own side, the status is clean, but the merge still needs its commit.
    git(cwd, "checkout", "--ours", "a.txt")
    git(cwd, "add", "a.txt")
    expect(git(cwd, "status", "--porcelain")).toBe("")
    yield* trees.open(id, true)
    expect(Option.getOrThrow(yield* trees.unfinishedMerge(id))).toContain("no conflicts left")
    git(cwd, "commit", "-qm", "resolve")
    expect(yield* trees.unfinishedMerge(id)).toEqual(Option.none())
    expect(yield* land(trees, id)).toMatchObject({ ok: true, commit: expect.any(String) })
  }))

live("undoes a merge that fails without a conflict", () =>
  Effect.gen(function* () {
    const { dir, git, write } = yield* repository
    const trees = yield* makeWorktrees({ root: dir, checks: [] })
    const id = "77777777-seven"
    const cwd = yield* trees.open(id)
    yield* Effect.promise(() => write(cwd, "b.txt", "b\n"))
    yield* Effect.promise(() => write(dir, "c.txt", "c\n"))
    // The hook refuses the merge commit, which leaves the merge begun with nothing in conflict.
    const hooks = join(dir, ".adeptus-code", "hooks")
    yield* Effect.promise(() => mkdir(hooks, { recursive: true }))
    yield* Effect.promise(() => writeFile(join(hooks, "pre-merge-commit"), "#!/bin/sh\nexit 1\n", { mode: 0o755 }))
    git(dir, "config", "core.hooksPath", hooks)

    yield* trees.open(id, true)
    expect(git(cwd, "status", "--porcelain")).toBe("")
    expect(yield* trees.unfinishedMerge(id)).toEqual(Option.none())
  }))

live("tells a builder about a conflict at the start of a build turn, and not of a plan turn", () =>
  Effect.gen(function* () {
    const { dir, git, write } = yield* repository
    const calls = join(dir, ".adeptus-code", "calls")
    yield* Effect.promise(() => mkdir(join(dir, ".adeptus-code"), { recursive: true }))
    yield* Effect.promise(() => writeFile(calls, ""))
    // The stand-in agent records its prompt and what it finds. The lead runs until it is stopped.
    const script = `
      const fs = require("node:fs"), { execFileSync } = require("node:child_process")
      const token = JSON.parse(process.argv[process.argv.indexOf("--mcp-config") + 1]).mcpServers["adeptus-code"].headers.Authorization.slice(7)
      const say = (line) => console.log(JSON.stringify(line))
      const git = (...args) => execFileSync("git", args).toString().trim()
      let prompt = ""
      process.stdin.on("data", (c) => (prompt += c)).on("end", () => {
        say({ type: "system", subtype: "init", model: "m", session_id: "s" })
        // The lead isn't in the temporary repository, so it has no a.txt.
        const leads = prompt.includes("Lead the work")
        const found = leads ? {} : { status: git("status", "--porcelain"), file: fs.readFileSync("a.txt", "utf8") }
        fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ token, prompt, ...found, args: process.argv.slice(1) }) + "\\n")
        if (leads) return setInterval(() => {}, 1000)
        const text = /WRITE (\\w+)/.exec(prompt)?.[1]
        // Main moves while the builder works, so only the merge after its turn finds the conflict.
        if (prompt.includes("RACE")) {
          fs.writeFileSync(${JSON.stringify(join(dir, "a.txt"))}, "raced\\n")
          git("-C", ${JSON.stringify(dir)}, "commit", "-qam", "race")
        }
        if (text) {
          fs.writeFileSync("a.txt", text)
          git("add", "-A")
          git("commit", "-qm", text)
        }
        say({ type: "result", is_error: false, duration_ms: 1, num_turns: 1 })
      })`
    const worktrees = yield* makeWorktrees({ root: dir, checks: [check] })
    const turns =yield* makeTurns({ command: [process.execPath, "-e", script, "--"], grace: 0, messages: true, worktrees })
    interface Call {
      readonly token: string
      readonly prompt: string
      readonly status: string
      readonly file: string
      readonly args: ReadonlyArray<string>
    }
    const call = (part: string) =>
      Effect.promise(async () => (await readFile(calls, "utf8")).split("\n").filter(Boolean)
        .map((line): Call => JSON.parse(line)).find(({ prompt }) => prompt.includes(part))).pipe(
        Effect.delay("10 millis"), Effect.repeat({ until: (found) => found !== undefined }), Effect.timeout("30 seconds"), Effect.map((found) => found!))
    const build = { mode: "build", model: "default", effort: "medium" } as const

    const lead = yield* turns.start("Lead the work", build)
    const { id } = yield* turns.create((yield* call("Lead the work")).token, { title: "Builder", brief: "WRITE first" })
    const ended = Effect.suspend(() => Option.getOrThrow(turns.get(id))).pipe(
      Effect.delay("10 millis"), Effect.repeat({ until: ({ state }) => state !== "running" }), Effect.timeout("30 seconds"))
    expect(yield* ended).toMatchObject({ state: "done", worktree: { state: "merged" } })
    expect((yield* call("WRITE first")).prompt).not.toContain("unfinished merge")

    // Without its commander, the builder takes a person's instructions.
    yield* turns.remove(lead)
    const cwd = worktrees.path(id)
    yield* Effect.promise(() => write(cwd, "a.txt", "mine\n"))
    yield* Effect.promise(() => write(dir, "a.txt", "theirs\n"))

    yield* turns.reply(id, "Only look", { ...build, mode: "plan" })
    yield* ended
    expect(yield* call("Only look")).toMatchObject({ prompt: "Only look", status: "", file: "mine\n" })
    expect(git(cwd, "status", "--porcelain")).toBe("")

    yield* turns.reply(id, "WRITE both", build)
    // The thread keeps the prompt as it was asked. Only the agent sees the note.
    expect(yield* ended).toMatchObject({ state: "done", latest: "WRITE both", worktree: { state: "merged" } })
    const told = yield* call("WRITE both")
    const unfinished = "Note from the server: your worktree has an unfinished merge of main, with conflicts in a.txt. As part of your work, resolve the conflict markers, then git add and git commit. Don't run git merge, and don't abort this one."
    expect(told.prompt).toBe(unfinished + "\n\nWRITE both")
    expect(told).toMatchObject({ status: "UU a.txt", file: expect.stringContaining("<<<<<<<") })
    // It still continues its session.
    expect(told.args.slice(-2)).toEqual(["--resume", "s"])
    expect(yield* text(dir, "a.txt")).toBe("both")

    // After a conflict in the merge that follows a turn, the next one gets a single note about it.
    yield* turns.reply(id, "RACE and WRITE late", build)
    const conflict = expect.stringContaining("It conflicts with main in a.txt.")
    expect(yield* ended).toMatchObject({ worktree: { state: "held", detail: conflict } })
    yield* turns.reply(id, "Do nothing", build)
    // Left unresolved, the conflict is still the reason it is held back.
    expect(yield* ended).toMatchObject({ worktree: { state: "held", detail: conflict } })
    expect((yield* call("Do nothing")).prompt).toBe(unfinished + "\n\nDo nothing")
    // A plan turn hears of it, but not that it should resolve it.
    yield* turns.reply(id, "Plan it", { ...build, mode: "plan" })
    expect(yield* ended).toMatchObject({ state: "done", worktree: { state: "held", detail: conflict } })
    expect((yield* call("Plan it")).prompt).toBe(
      "Note from the server: your last work was NOT merged. It conflicts with main in a.txt. This turn only plans, so leave that for a build turn.\n\nPlan it")
    // A plan merges nothing, so the next turn still hears why.
    // The turn before ends for its thread only once its CLI has exited.
    yield* Effect.suspend(() => turns.reply(id, "Plan again", { ...build, mode: "plan" })).pipe(Effect.retry({ times: 100, schedule: Schedule.spaced("50 millis") }))
    yield* ended
    expect((yield* call("Plan again")).prompt).toContain("NOT merged. It conflicts with main in a.txt.")
    yield* Effect.suspend(() => turns.reply(id, "WRITE settled", build)).pipe(Effect.retry({ times: 100, schedule: Schedule.spaced("50 millis") }))
    const { worktree: settled } = yield* ended
    expect(settled).toMatchObject({ state: "merged", detail: expect.any(String) })
    // A turn that commits nothing leaves the work before it merged.
    yield* Effect.suspend(() => turns.reply(id, "Say what you did", build)).pipe(Effect.retry({ times: 100, schedule: Schedule.spaced("50 millis") }))
    expect((yield* ended).worktree).toEqual(settled)

    // A failed check is another matter than the conflict that main brought since, so it hears both.
    yield* Effect.promise(() => write(cwd, "broken", "x"))
    yield* Effect.suspend(() => turns.reply(id, "WRITE more", build)).pipe(Effect.retry({ times: 100, schedule: Schedule.spaced("50 millis") }))
    expect(yield* ended).toMatchObject({ worktree: { state: "held", target: "main", detail: expect.stringContaining("a.test.ts broke"), checks: [{ command: check.join(" "), ok: false }] } })
    yield* Effect.promise(() => write(dir, "a.txt", "moved\n"))
    yield* turns.reply(id, "WRITE last", build)
    yield* ended
    const both = (yield* call("WRITE last")).prompt
    expect(both).toContain("NOT merged. `" + check.join(" ") + "` failed:\na.test.ts broke")
    expect(both.endsWith(unfinished + "\n\nWRITE last")).toBe(true)
  }))

live("runs a created builder in its worktree, and tells the lead how the merge went, also after a restart", () =>
  Effect.gen(function* () {
    const { dir, git } = yield* repository
    const threads = join(dir, ".adeptus-code", "threads")
    const calls = join(dir, ".adeptus-code", "calls")
    const browsers = join(dir, ".adeptus-code", "browser")
    yield* Effect.promise(() => mkdir(threads, { recursive: true }))
    yield* Effect.promise(() => writeFile(calls, ""))
    // The stand-in agent notes where it runs. A builder commits a file; the lead waits to be let go.
    const script = `
      const fs = require("node:fs"), { execFileSync } = require("node:child_process")
      const token = JSON.parse(process.argv[process.argv.indexOf("--mcp-config") + 1]).mcpServers["adeptus-code"].headers.Authorization.slice(7)
      const say = (line) => console.log(JSON.stringify(line))
      let prompt = ""
      process.stdin.on("data", (c) => (prompt += c)).on("end", () => {
        say({ type: "system", subtype: "init", model: "m", session_id: "s" })
        fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ token, prompt, cwd: process.cwd(), args: process.argv.slice(1) }) + "\\n")
        const file = /BUILD (\\S+)/.exec(prompt)?.[1]
        const end = () => say({ type: "result", is_error: false, duration_ms: 1, num_turns: 1 })
        if (file && !prompt.includes("Results from")) {
          fs.writeFileSync(file, "built")
          execFileSync("git", ["add", "-A"])
          execFileSync("git", ["commit", "-qm", "build"])
          return end()
        }
        const timer = setInterval(() => { if (fs.existsSync(${JSON.stringify(calls)} + token)) { clearInterval(timer); end() } }, 10)
      })`
    // The check waits for a file, so the server can be stopped in the middle of it.
    const gate = join(dir, ".adeptus-code", "gate")
    const slow = [process.execPath, "-e", `setInterval(() => { if (require("node:fs").existsSync(${JSON.stringify(gate)})) process.exit(0) }, 10)`]
    const start = Effect.gen(function* () {
      const scope = yield* Scope.make()
      const worktrees = yield* makeWorktrees({ root: dir, checks: [slow] })
      const turns = yield* Scope.provide(
        makeTurns({ command: [process.execPath, "-e", script, "--"], grace: 0, dir: threads, messages: true, worktrees, browsers }), scope)
      yield* turns.resume
      return { turns, shutdown: Scope.close(scope, Exit.void) }
    })
    const call = (part: string) =>
      Effect.promise(async () => (await readFile(calls, "utf8")).split("\n").filter(Boolean)
        .map((line): { token: string; prompt: string; cwd: string; args: ReadonlyArray<string> } => JSON.parse(line)).find(({ prompt }) => prompt.includes(part))).pipe(
        Effect.delay("10 millis"), Effect.repeat({ until: (found) => found !== undefined }), Effect.timeout("30 seconds"), Effect.map((found) => found!))
    const build = { mode: "build", model: "default", effort: "medium" } as const

    const before = yield* start
    const lead = yield* before.turns.start("Lead the work", build)
    const leading = yield* call("Lead the work")
    const builder = yield* before.turns.create(leading.token, { title: "Builder", brief: "BUILD new.txt" })
    const building = yield* call("BUILD new.txt")
    expect(building.cwd).toMatch(new RegExp(builder.id + "$"))
    // Only the builder may read the linked dependencies, by either path, and nothing lets it edit them.
    // Each may read what its own browser saved.
    const link = join(dir, ".adeptus-code/worktrees", builder.id, "node_modules")
    const rules = building.args.filter((_, i, args) => args[i - 1] === "--allowedTools")
    expect(rules).toContain(`Read(/${link}/**),Read(/${dir}/node_modules/**),Read(/${join(browsers, builder.id)}/**)`)
    expect(rules.join()).not.toMatch(/Edit|Write/)
    expect(building.args).not.toContain("--add-dir")
    expect(leading.args.filter((arg) => arg.includes("Read("))).toEqual([`Read(/${join(browsers, lead)}/**)`])
    // A plan has no browser, since pages can be changed through one.
    yield* before.turns.start("Only plan", { ...build, mode: "plan" })
    expect((yield* call("Only plan")).args.join(" ")).not.toContain("browser")
    const summary = (turns: typeof before.turns, id: string) => Option.getOrThrow(turns.get(id))
    const reaches = (turns: typeof before.turns, state: string) =>
      summary(turns, builder.id).pipe(Effect.delay("10 millis"), Effect.repeat({ until: ({ worktree }) => worktree?.state === state }), Effect.timeout("30 seconds"))
    // Not finished, and nothing told to the lead, until the merge is.
    expect((yield* reaches(before.turns, "merging")).state).toBe("running")
    expect((yield* summary(before.turns, lead)).worktree).toBeUndefined()
    yield* before.shutdown
    expect(existsSync(join(dir, "new.txt"))).toBe(false)

    const after = yield* start
    yield* reaches(after.turns, "merging")
    // Written whole, then moved into place.
    yield* Effect.promise(async () => {
      await appendFile(gate + ".part", "")
      await rename(gate + ".part", gate)
    })
    const merged = yield* reaches(after.turns, "merged")
    expect(merged).toMatchObject({ state: "done", worktree: { detail: git(dir, "rev-parse", "HEAD").slice(0, 7) } })
    expect(yield* text(dir, "new.txt")).toBe("built")
    expect((yield* call("Results from")).prompt).toContain("merged as " + merged.worktree!.detail)

    // Its commander can stop the checks, and gets no result for that.
    yield* Effect.promise(() => rm(gate))
    const told = yield* call("Results from")
    yield* after.turns.message(told.token, builder.id, "BUILD more.txt")
    yield* reaches(after.turns, "merging")
    expect(yield* after.turns.stopHelper(told.token, builder.id)).toContain("Its work isn't merged")
    expect((yield* reaches(after.turns, "held")).worktree?.detail).toContain("The commander stopped it")
    yield* Effect.promise(() => writeFile(calls + told.token, ""))
    yield* summary(after.turns, lead).pipe(Effect.delay("10 millis"), Effect.repeat({ until: ({ state }) => state === "done" }), Effect.timeout("30 seconds"))
    yield* Effect.sleep("300 millis")
    expect((yield* Effect.promise(() => readFile(calls, "utf8"))).split("\n").filter((line) => line.includes("Results from"))).toHaveLength(1)

    // A person can stop the checks. Its commander is gone, so it takes their messages.
    yield* after.turns.remove(lead)
    yield* after.turns.reply(builder.id, "BUILD again.txt", build)
    yield* reaches(after.turns, "merging")
    yield* after.turns.stop(builder.id)
    expect((yield* reaches(after.turns, "held")).worktree?.detail).toBe("It was stopped before the merge.")
    expect(existsSync(join(dir, "again.txt"))).toBe(false)
    // The person's button asks for the merge again, once.
    const { turns: turn } = yield* reaches(after.turns, "held")
    expect(yield* Effect.flip(after.turns.retry(builder.id, turn - 1, {}))).toContain("gone on since")
    yield* after.turns.retry(builder.id, turn, {})
    expect((yield* call("try to merge your work again")).prompt).toContain("NOT merged. It was stopped before the merge.")
    const log = yield* Effect.promise(() => readFile(join(threads, builder.id + ".jsonl"), "utf8"))
    expect(log.split("\n").filter((line) => line.includes("try to merge your work again")).map((line) => JSON.parse(line).event)).toMatchObject([{ mode: "build" }])
    yield* after.turns.stop(builder.id)
    // Its agent hears that from the server, since the person may only say "fix it".
    yield* after.turns.reply(builder.id, "What happened?", build)
    expect((yield* call("What happened?")).prompt).toContain("NOT merged. It was stopped before the merge.")
    yield* after.turns.stop(builder.id)

    yield* after.turns.remove(builder.id)
    expect(yield* openWorktrees(dir)).toEqual([])
    yield* after.shutdown
  }))

live("never merges what a helper that only tests did, and has it test again after a fix", () =>
  Effect.gen(function* () {
    const { dir, git, write } = yield* repository
    const calls = join(dir, "node_modules", "calls")
    yield* Effect.promise(() => writeFile(calls, ""))
    const first = git(dir, "rev-parse", "HEAD")
    // The tester commits a file and then checks out another commit. The lead runs until it is stopped.
    const script = `
      const fs = require("node:fs"), { execFileSync } = require("node:child_process")
      const git = (...args) => execFileSync("git", args).toString().trim()
      const token = JSON.parse(process.argv[process.argv.indexOf("--mcp-config") + 1]).mcpServers["adeptus-code"].headers.Authorization.slice(7)
      const say = (line) => console.log(JSON.stringify(line))
      let prompt = ""
      process.stdin.on("data", (c) => (prompt += c)).on("end", () => {
        say({ type: "system", subtype: "init", model: "m", session_id: "s" })
        const tests = prompt.includes("own git worktree")
        fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ token, prompt, ...(tests && { file: fs.readFileSync("a.txt", "utf8") }) }) + "\\n")
        // The lead ends once it is let go, and then hears of each report.
        if (prompt.startsWith("Lead the work")) return setInterval(() => { if (fs.existsSync(${JSON.stringify(calls)} + ".go")) { say({ type: "result", is_error: false, duration_ms: 1, num_turns: 1 }); process.exit() } }, 10)
        if (prompt.startsWith("Results from")) {}
        else if (prompt.includes("Clash")) {
          fs.writeFileSync("a.txt", "mine")
          git("commit", "-qam", "clash")
        }
        else if (prompt.includes("Test it")) {
          fs.writeFileSync("found.txt", "x")
          git("add", "-A")
          git("commit", "-qm", "found")
          git("checkout", "-q", "${first}")
        }
        say({ type: "result", is_error: false, duration_ms: 1, num_turns: 1 })
      })`
    const worktrees = yield* makeWorktrees({ root: dir, checks: [check] })
    const turns = yield* makeTurns({ command: [process.execPath, "-e", script, "--"], grace: 0, messages: true, worktrees })
    const call = (part: string) =>
      Effect.promise(async () => (await readFile(calls, "utf8")).split("\n").filter(Boolean)
        .map((line): { token: string; prompt: string; file: string } => JSON.parse(line)).find(({ prompt }) => prompt.includes(part))).pipe(
        Effect.delay("10 millis"), Effect.repeat({ until: (found) => found !== undefined }), Effect.timeout("30 seconds"), Effect.map((found) => found!))
    yield* turns.start("Lead the work", { mode: "build", model: "default", effort: "medium" })
    const { token } = yield* call("Lead the work")
    const { id } = yield* turns.create(token, { title: "Tester", brief: "Test it", testsOnly: true })
    const ended = Effect.suspend(() => Option.getOrThrow(turns.get(id))).pipe(
      Effect.delay("10 millis"), Effect.repeat({ until: ({ state }) => state !== "running" }), Effect.timeout("30 seconds"))
    expect((yield* call("Test it")).prompt).toContain("Nothing you change here is merged.")
    const tested = yield* ended
    expect(tested.state).toBe("done")
    expect(tested.worktree).toBeUndefined()
    expect(git(dir, "rev-parse", "HEAD")).toBe(first)

    // The fix is merged meanwhile. The same helper then finds it in its worktree.
    yield* Effect.promise(() => write(dir, "a.txt", "fixed\n"))
    const fixed = git(dir, "rev-parse", "HEAD")
    yield* Effect.suspend(() => turns.message(token, id, "Look again")).pipe(Effect.retry({ times: 100, schedule: Schedule.spaced("50 millis") }))
    const again = yield* call("Look again")
    expect(again.prompt).toContain("Nothing you change here is merged.")
    expect(again.prompt).not.toContain("Commit your work")
    expect(again.file).toBe("fixed\n")
    yield* ended
    expect(git(dir, "rev-parse", "HEAD")).toBe(fixed)

    // Its commit conflicts with the next fix, which it isn't asked to resolve.
    const more = (text: string) => Effect.suspend(() => turns.message(token, id, text)).pipe(Effect.retry({ times: 100, schedule: Schedule.spaced("50 millis") }))
    yield* more("Clash")
    yield* call("Clash")
    yield* ended
    yield* Effect.promise(() => write(dir, "a.txt", "fixed again\n"))
    yield* more("Third look")
    const third = yield* call("Third look")
    expect(third.prompt).not.toContain("unfinished merge")
    expect(third.file).toBe("mine")
    yield* ended

    // The lead hears of every job, not only of the first.
    yield* Effect.promise(() => writeFile(calls + ".go", ""))
    const told = Effect.promise(async () => (await readFile(calls, "utf8")).split("\n").filter(Boolean)
      .map((line): { prompt: string } => JSON.parse(line)).filter(({ prompt }) => prompt.startsWith("Results from")).flatMap(({ prompt }) => prompt.match(/"Tester" \(thread [^)]+\) finished/g) ?? []))
    expect(yield* told.pipe(Effect.delay("10 millis"), Effect.repeat({ until: (all) => all.length >= 4 }), Effect.timeout("30 seconds"))).toHaveLength(4)
  }))

live("holds back a builder that ends on another branch than its own", () =>
  Effect.gen(function* () {
    const { dir, git, write } = yield* repository
    const trees = yield* makeWorktrees({ root: dir, checks: [] })
    const id = "88888888-eight"
    const cwd = yield* trees.open(id)
    const first = git(dir, "rev-parse", "HEAD")
    git(cwd, "switch", "-qc", "elsewhere")
    yield* Effect.promise(() => write(cwd, "b.txt", "b\n"))
    const commit = git(cwd, "rev-parse", "--short", "HEAD")
    expect(yield* land(trees, id)).toMatchObject({ ok: false, reason: expect.stringContaining("git merge " + commit) })
    expect(git(dir, "rev-parse", "HEAD")).toBe(first)
    yield* trees.open(id)
    expect(git(cwd, "branch", "--show-current")).toBe(branchOf(id))

    // One that renamed its branch goes on with the same work under the old name.
    git(cwd, "merge", "-q", commit)
    git(cwd, "branch", "-m", "renamed")
    expect(yield* land(trees, id)).toMatchObject({ ok: false })
    yield* trees.open(id)
    expect(yield* land(trees, id)).toMatchObject({ ok: true, commit: expect.any(String) })
    expect(yield* text(dir, "b.txt")).toBe("b\n")
  }))

live("stops the checks of a crew for good, also when one helper asked another", () =>
  Effect.gen(function* () {
    const { dir } = yield* repository
    const calls = join(dir, "node_modules", "calls")
    yield* Effect.promise(() => writeFile(calls, ""))
    // The stand-in agent records its prompt. A builder commits a file, and ends once the test says so.
    const script = `
      const fs = require("node:fs"), { execFileSync } = require("node:child_process"), calls = ${JSON.stringify(calls)}
      const token = JSON.parse(process.argv[process.argv.indexOf("--mcp-config") + 1]).mcpServers["adeptus-code"].headers.Authorization.slice(7)
      const say = (line) => console.log(JSON.stringify(line))
      let prompt = ""
      process.stdin.on("data", (c) => (prompt += c)).on("end", () => {
        say({ type: "system", subtype: "init", model: "m", session_id: "s" })
        const file = prompt.match(/BUILD (\\S+)/)?.[1]
        if (file) {
          fs.writeFileSync(file, "built")
          execFileSync("git", ["add", "-A"])
          execFileSync("git", ["commit", "-qm", "build"])
        }
        fs.appendFileSync(calls, JSON.stringify({ token, prompt }) + "\\n")
        const timer = setInterval(() => {
          if (!fs.existsSync(calls + token)) return
          clearInterval(timer)
          say({ type: "result", is_error: false, duration_ms: 1, num_turns: 1 })
        }, 10)
      })`
    const slow = [process.execPath, "-e", "setInterval(() => {}, 1000)"]
    const start = Effect.gen(function* () {
      const scope = yield* Scope.make()
      const worktrees = yield* makeWorktrees({ root: dir, checks: [slow] })
      const turns = yield* Scope.provide(makeTurns({ command: [process.execPath, "-e", script, "--"], grace: 0, dir: join(dir, "node_modules", "threads"), messages: true, worktrees }), scope)
      yield* turns.resume
      return { turns, shutdown: Scope.close(scope, Exit.void) }
    })
    const received = Effect.promise(async () => (await readFile(calls, "utf8")).split("\n").filter(Boolean).map((line): { token: string; prompt: string } => JSON.parse(line)))
    const call = (part: string) => received.pipe(Effect.map((all) => all.find(({ prompt }) => prompt.includes(part))),
      Effect.delay("10 millis"), Effect.repeat({ until: (found) => found !== undefined }), Effect.timeout("30 seconds"), Effect.map((found) => found!))
    const end = ({ token }: { readonly token: string }) => Effect.promise(() => writeFile(calls + token, ""))
    const one = yield* start
    const lead = yield* one.turns.start("Lead the work", { mode: "build", model: "default", effort: "medium" })
    const leading = yield* call("Lead the work")
    const form = yield* one.turns.create(leading.token, { title: "Form", brief: "BUILD form.txt" })
    const theme = yield* one.turns.create(leading.token, { title: "Theme", brief: "BUILD theme.txt" })
    const [asking, asked] = [yield* call("BUILD form.txt"), yield* call("BUILD theme.txt")]
    yield* one.turns.message(asking.token, theme.id, "Which field?", true)
    yield* end(asking)
    yield* end(asked)
    yield* end(leading)
    const summaries = (turns: typeof one.turns) => Effect.forEach([lead, form.id, theme.id], (id) => Option.getOrThrow(turns.get(id)))
    yield* summaries(one.turns).pipe(Effect.delay("10 millis"), Effect.repeat({ until: ([first, ...builders]) => first!.state === "done" && builders.every(({ worktree }) => worktree?.state === "merging") }), Effect.timeout("30 seconds"))

    yield* one.turns.stop(lead)
    const shown = (turns: typeof one.turns) => Effect.map(summaries(turns), (all) => all.map(({ state, worktree, pulse }) => [state, worktree?.detail, pulse?.health.word]))
    const held = ["stopped", "It was stopped with its crew before the merge.", "Stopped"]
    yield* Effect.sleep("300 millis")
    expect(yield* shown(one.turns)).toEqual([["stopped", undefined, undefined], held, held])
    yield* one.shutdown
    const two = yield* start
    yield* Effect.sleep("500 millis")
    expect(yield* shown(two.turns)).toEqual([["stopped", undefined, undefined], held, held])
    expect(yield* received).toHaveLength(3)
    yield* two.shutdown
  }), 60_000)

// ---------------------------------------------------------------- Conversations with a branch of their own

const build = { mode: "build", model: "default", effort: "medium" } as const
interface Called {
  readonly token: string
  readonly prompt: string
  readonly cwd: string
  readonly args: ReadonlyArray<string>
}

/** A server with the switch on, in a repository of its own. The stand-in agent runs each line of its prompt
 * that starts with "SH ", where it works, and with "HOLD" it goes on until `release`. The checks write their
 * names to `ran`, and fail while a file named "broken" exists. */
const conversing = Effect.gen(function* () {
  const { dir, git, write } = yield* repository
  const kept = join(dir, ".adeptus-code")
  const [calls, ran, gate] = [join(kept, "calls"), join(kept, "ran"), join(kept, "gate")]
  yield* Effect.promise(async () => {
    await mkdir(join(kept, "threads"), { recursive: true })
    await writeFile(calls, "")
    await writeFile(ran, "")
  })
  const script = `
    const fs = require("node:fs"), { execSync } = require("node:child_process"), calls = ${JSON.stringify(calls)}
    const token = JSON.parse(process.argv[process.argv.indexOf("--mcp-config") + 1]).mcpServers["adeptus-code"].headers.Authorization.slice(7)
    const say = (line) => console.log(JSON.stringify(line))
    let prompt = ""
    process.stdin.on("data", (c) => (prompt += c)).on("end", () => {
      say({ type: "system", subtype: "init", model: "m", session_id: "s" })
      const last = prompt.slice(prompt.lastIndexOf("Current request:") + 1)
      const results = last.includes("Results from the threads")
      for (const [, command] of results ? [] : last.matchAll(/^SH (.*)$/gm)) execSync(command, { stdio: "pipe" })
      fs.appendFileSync(calls, JSON.stringify({ token, prompt, cwd: process.cwd(), args: process.argv.slice(1) }) + "\\n")
      const end = () => say({ type: "result", is_error: false, duration_ms: 1, num_turns: 1 })
      if (results || !last.includes("HOLD")) return end()
      const timer = setInterval(() => { if (fs.existsSync(calls + token)) { clearInterval(timer); end() } }, 10)
    })`
  const named = (name: string) => [process.execPath, "-e", `const fs = require("node:fs"), end = () => {
    fs.appendFileSync(${JSON.stringify(ran)}, ${JSON.stringify(name + "\n")})
    if (fs.existsSync("broken")) { console.log("a.test.ts broke"); process.exit(1) }
    process.exit(0)
  }
  if (!fs.existsSync(${JSON.stringify(gate)})) end()
  else setInterval(() => { if (!fs.existsSync(${JSON.stringify(gate)})) end() }, 10)`]
  const start = (branches = true) => Effect.gen(function* () {
    const scope = yield* Scope.make()
    const worktrees = yield* makeWorktrees({ root: dir, checks: [named("types"), named("tests")] })
    const turns = yield* Scope.provide(makeTurns({ command: [process.execPath, "-e", script, "--"], grace: 0, dir: join(kept, "threads"), messages: true, worktrees, branches }), scope)
    yield* turns.resume
    return { turns, worktrees, shutdown: Scope.close(scope, Exit.void) }
  })
  const received = Effect.promise(async () => (await readFile(calls, "utf8")).split("\n").filter(Boolean).map((line): Called => JSON.parse(line)))
  const call = (part: string) => received.pipe(Effect.map((all) => all.find(({ prompt }) => prompt.includes(part))),
    Effect.delay("10 millis"), Effect.repeat({ until: (found) => found !== undefined }), Effect.timeout("30 seconds"), Effect.map((found) => found!))
  const release = ({ token }: Called) => Effect.promise(() => writeFile(calls + token, ""))
  const branchAt = (cwd: string) => git(cwd, "branch", "--show-current")
  return { dir, git, write, start, received, call, release, branchAt, gate, ran: text(kept, "ran") }
})
type Turns = Effect.Success<ReturnType<typeof makeTurns>>
/** A thread's summary, once `until` holds for it. */
const reach = (turns: Turns, id: string, until: (thread: ThreadSummary) => boolean) =>
  Effect.suspend(() => Option.getOrThrow(turns.get(id))).pipe(Effect.delay("10 millis"), Effect.repeat({ until }), Effect.timeout("30 seconds"))
const rests = ({ state }: ThreadSummary) => state !== "running"
const commits = (file: string, text = file) => `SH echo ${text} > ${file} && git add -A && git commit -qm "${file}"`

it("names a branch after a conversation's first line", () => {
  expect(branchName("Ship the settings page\nand more")).toBe("ship-the-settings-page")
  expect(branchName("  Añade un botón: “Café”, don't wait! ")).toBe("anade-un-boton-cafe-dont-wait")
  expect(branchName("Move every one of the settings to a page that people can find")).toBe("move-every-one-of-the-settings-to-a-page")
  expect(branchName("日本語")).toBe("")
})

live("gives a new conversation its own worktree before its first turn, and its builders merge into that branch", () =>
  Effect.gen(function* () {
    const { dir, git, start, call, release, branchAt, ran } = yield* conversing
    yield* Effect.promise(async () => {
      await writeFile(join(dir, ".gitignore"), "node_modules\n.adeptus-code/\n.env*\n")
      await writeFile(join(dir, ".env"), "KEY=1\n")
      await writeFile(join(dir, ".mcp.json"), `{"mcpServers":{"adeptus":{"type":"http","url":"http://localhost:5176/__adeptus/mcp"}}}`)
    })
    git(dir, "add", "-A")
    git(dir, "commit", "-qm", "settings")
    const first = git(dir, "rev-parse", "main")
    const { turns, worktrees } = yield* start()
    // Also in Plan mode, since it can't move later.
    const planned = yield* turns.start("Fix it", { ...build, mode: "plan" })
    const plan = yield* call("Fix it")
    expect(plan.cwd).toBe(git(worktrees.path(planned), "rev-parse", "--show-toplevel"))
    expect(branchAt(plan.cwd)).toBe("fix-it")
    // A name is taken once.
    const lead = yield* turns.start("Fix it\nHOLD", build)
    const leading = yield* call("HOLD")
    expect(branchAt(leading.cwd)).toBe("fix-it-2")
    expect(git(leading.cwd, "status", "--porcelain")).toBe("")
    expect(yield* text(leading.cwd, ".env")).toBe("KEY=1\n")
    expect(existsSync(join(leading.cwd, "node_modules"))).toBe(true)
    // Each has a port of its own, and is told so.
    const ports = ["fix-it", "fix-it-2"].map((branch) => git(dir, "config", `branch.${branch}.port`))
    expect(new Set(ports).size).toBe(2)
    const told = leading.args[leading.args.indexOf("--append-system-prompt") + 1]!
    expect(told).toContain(`on the branch fix-it-2, made from main`)
    expect(told).toContain(`http://localhost:${ports[1]}/__adeptus/mcp`)
    expect(leading.args.join(" ")).toContain("/api/mcp/conversation")
    // A new name for the thread leaves the branch as it is.
    yield* turns.rename(lead, "Something else")

    const builder = yield* turns.create(leading.token, { title: "Builder", brief: commits("b.txt") })
    const building = yield* call("b.txt")
    expect(building.prompt).toContain("made from this conversation's branch, fix-it-2")
    expect(yield* reach(turns, builder.id, rests)).toMatchObject({ worktree: { state: "merged", target: "fix-it-2" } })
    expect(yield* text(leading.cwd, "b.txt")).toBe("b.txt\n")
    // Only the type check ran, and main is as it was.
    expect(yield* ran).toBe("types\n")
    expect(git(dir, "rev-parse", "main")).toBe(first)
    expect(existsSync(join(dir, "b.txt"))).toBe(false)

    // One that only reads or tests is where the commander is. One that checks out another commit isn't.
    yield* turns.create(leading.token, { title: "Tester", brief: "Look at it", testsOnly: true })
    const looking = yield* call("Look at it")
    expect(looking.cwd).toBe(leading.cwd)
    expect(looking.prompt).toContain("You work in the worktree of your commander")
    yield* turns.create(leading.token, { title: "Reader", brief: "Read it", mode: "plan" })
    expect((yield* call("Read it")).cwd).toBe(leading.cwd)
    const comparing = yield* turns.create(leading.token, { title: "Comparer", brief: "SH git checkout -q " + first + "\nCompare", testsOnly: true, ownCheckout: true })
    expect((yield* call("Compare")).cwd).toMatch(new RegExp(comparing.id + "$"))
    expect((yield* reach(turns, comparing.id, rests)).worktree).toBeUndefined()

    // Deleted, its work that isn't on main stays on its branch.
    yield* release(leading)
    yield* reach(turns, lead, rests)
    yield* turns.remove(lead)
    expect(existsSync(leading.cwd)).toBe(false)
    expect(git(dir, "show", "fix-it-2:b.txt")).toBe("b.txt")
    yield* turns.remove(planned)
    expect(git(dir, "branch", "--list", "fix-it")).toBe("")
  }))

live("never overwrites the commander's edits when a builder merges, and keeps the builder's work", () =>
  Effect.gen(function* () {
    const { git, start, call } = yield* conversing
    const { turns } = yield* start()
    yield* turns.start("Lead it\nSH echo mine > a.txt\nHOLD", build)
    const leading = yield* call("Lead it")
    // An edit in another file is no obstacle.
    const other = yield* turns.create(leading.token, { title: "Other", brief: commits("b.txt") })
    expect(yield* reach(turns, other.id, rests)).toMatchObject({ worktree: { state: "merged" } })
    const same = yield* turns.create(leading.token, { title: "Same", brief: commits("a.txt", "theirs") })
    expect(yield* reach(turns, same.id, rests)).toMatchObject({ worktree: { state: "held", detail: expect.stringContaining("uncommitted changes in the way") } })
    expect(yield* text(leading.cwd, "a.txt")).toBe("mine\n")
    expect(git(leading.cwd, "show", branchOf(same.id) + ":a.txt")).toBe("theirs")
  }))

live("leaves threads as they began, whatever the switch says later", () =>
  Effect.gen(function* () {
    const { dir, git, start, call, release } = yield* conversing
    const before = yield* start(false)
    const old = yield* before.turns.start("Old one", build)
    expect((yield* call("Old one")).cwd).toBe(process.cwd())
    yield* reach(before.turns, old, rests)
    yield* before.shutdown

    const on = yield* start(true)
    yield* on.turns.reply(old, "Lead the old way\nHOLD", build)
    const leading = yield* call("Lead the old way")
    expect(leading.cwd).toBe(process.cwd())
    expect(leading.args.join(" ")).not.toContain("/api/mcp/conversation")
    const builder = yield* on.turns.create(leading.token, { title: "Builder", brief: commits("old.txt") })
    expect((yield* call("old.txt")).prompt).toContain("runs the checks and moves the main branch")
    expect(yield* reach(on.turns, builder.id, rests)).toMatchObject({ worktree: { state: "merged", target: "main" } })
    expect(git(dir, "show", "main:old.txt")).toBe("old.txt")
    yield* release(leading)
    const fresh = yield* on.turns.start("New one", build)
    const { cwd } = yield* call("New one")
    expect(cwd).toContain(fresh)
    yield* reach(on.turns, fresh, rests)
    yield* on.shutdown

    const off = yield* start(false)
    yield* off.turns.reply(fresh, "Go on", build)
    const again = yield* call("Go on")
    expect(again.cwd).toBe(cwd)
    expect(again.args.slice(-2)).toEqual(["--resume", "s"])
    yield* off.shutdown
  }))

live("keeps an agent of a conversation from merging, committing or pushing main", () =>
  Effect.gen(function* () {
    const { dir, start, call } = yield* conversing
    const { turns } = yield* start()
    const lead = yield* turns.start("Lead it\nHOLD", build)
    const { token, cwd } = yield* call("Lead it")
    yield* turns.guard(token, "git commit -am done", cwd)
    expect(yield* Effect.flip(turns.guard(token, `cd ${dir} && git commit -am done`, cwd))).toContain("only the user merges")
    expect(yield* Effect.flip(turns.guard(token, "git merge lead-it", dir))).toContain("only the user merges")
    // The user can ask for a push, so that waits for their approval.
    expect(yield* Effect.flip(turns.guard(token, "git push origin main", cwd))).toContain("the request is now in their inbox")
    expect(yield* Option.getOrThrow(turns.get(lead))).toMatchObject({ ask: { command: "git push origin main" } })
  }))
