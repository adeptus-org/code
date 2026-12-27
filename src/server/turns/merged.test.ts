import { execFileSync } from "node:child_process"
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect, Layer, Option } from "effect"
import { expect, vi } from "@effect/vitest"
import { Testing } from "@adeptus/core/testing"
import * as NodeServices from "@effect/platform-node/NodeServices"
import { Git } from "../git/git.server"
import { Accounts, makeAccounts } from "../agents/accounts.server"
import { app } from "../../app"
import { PersonApi } from "../../domain/PersonApi.api"
import { personOf } from "../../testing/crews.fake"
import { options } from "../../app.server"
import { Held } from "../../model/turn"
import { live } from "../../testing/live.fake"
import { threadServices } from "./threads.server"
import { makeWorkingTree, WorkingTree } from "../git/tree.server"
import { makeTurns, Turns } from "./turns.server"
import { makeWorktrees } from "../git/worktree.server"

// Real git, threads and reads. The stand-in CLI of a helper commits a file; the lead's only notes its token.
live("keeps a helper in Changes once its work is merged, while the server runs", () =>
  Effect.gen(function* () {
    const root = yield* Effect.acquireRelease(
      Effect.promise(async () => realpath(await mkdtemp(join(tmpdir(), "merged-")))),
      (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
    )
    yield* Effect.acquireRelease(Effect.sync(() => vi.spyOn(process, "cwd").mockReturnValue(root)), (spy) => Effect.sync(() => spy.mockRestore()))
    const git = (...args: ReadonlyArray<string>) => execFileSync("git", args, { cwd: root, stdio: "pipe" }).toString().trim()
    const token = join(root, ".adeptus-code", "token")
    yield* Effect.promise(async () => {
      await mkdir(join(root, ".adeptus-code"))
      await mkdir(join(root, "node_modules"))
      await writeFile(join(root, ".gitignore"), ".adeptus-code/\nnode_modules\n")
      git("init", "-q", "-b", "main")
      git("config", "user.name", "t")
      git("config", "user.email", "t@t")
      git("add", ".")
      git("commit", "-qm", "first")
    })
    const script = `
      const fs = require("node:fs"), args = process.argv, config = JSON.parse(args[args.indexOf("--mcp-config") + 1])
      const say = (line) => console.log(JSON.stringify(line))
      let prompt = ""
      process.stdin.on("data", (c) => (prompt += c)).on("end", () => {
        say({ type: "system", subtype: "init", model: "m", session_id: "s" })
        if (prompt.includes("Lead it")) {
          fs.writeFileSync(${JSON.stringify(token)}, config.mcpServers["adeptus-code"].headers.Authorization.slice(7))
          return setInterval(() => {}, 1000)
        }
        const name = prompt.includes("Write two") ? "two.txt" : "one.txt"
        fs.writeFileSync(name, "hello\\n")
        const git = (...args) => require("node:child_process").execFileSync("git", args, { stdio: "ignore" })
        git("add", "-A")
        git("commit", "-qm", "work")
        say({ type: "result", is_error: false, duration_ms: 1, num_turns: 1 })
      })`
    const worktrees = yield* makeWorktrees({ root, checks: [] })
    const turns = yield* makeTurns({ command: [process.execPath, "-e", script, "--"], grace: 0, messages: true, worktrees })
    const server = yield* Testing.server(app, {
      ...options,
      services: threadServices.pipe(
        Layer.provide(Layer.mergeAll(Layer.succeed(Turns, turns), Layer.succeed(PersonApi.Client, yield* personOf(turns)), Layer.effect(WorkingTree, makeWorkingTree({ cwd: root, settle: 50 })),
          Layer.effect(Accounts, makeAccounts({ commands: { claude: ["false"], codex: ["false"] } })))),
        Layer.provide(Git.layer), Layer.provide(NodeServices.layer), Layer.merge(Held.layer)),
    })
    const panel = (id: string) => Effect.map(Effect.flatMap(server.fetch(`/t/${id}?panel=changes`), (response) => Effect.promise(() => response.text())),
      (html) => /<aside[^>]*class="changes".*?<\/aside>/s.exec(html)![0])
    /** What `read` gives once it is as wanted, however long a busy machine takes. Only the whole test has a limit. */
    const once = <A, E>(read: Effect.Effect<A, E>, wanted: (now: A) => boolean) => read.pipe(Effect.delay("100 millis"), Effect.repeat({ until: wanted }))
    /** The panel of thread `id` once it says `text`. */
    const says = (id: string, text: string) => once(panel(id), (html) => html.includes(text))

    const build = { mode: "build", model: "default", effort: "medium" } as const
    const lead = yield* turns.start("Lead it", build)
    // The page is open before there is anything to merge.
    yield* says(lead, "No uncommitted files")
    const held = yield* once(Effect.promise(() => readFile(token, "utf8").catch(() => "")), (found) => found !== "")
    const { id } = yield* turns.create(held, { title: "Helper", job: "builder", brief: "Write one" })
    yield* once(Effect.flatten(Effect.sync(() => Option.getOrThrow(turns.get(id)))), ({ worktree }) => worktree?.state === "merged")
    // Nothing else happens in the lead, which still works, so only the merge itself can bring it here.
    yield* once(panel(lead), (html) => /helper-changes.*?Helper.*?Merged.*?1 file/s.test(html))
    expect(yield* says(id, "Diff of one.txt")).not.toContain("No changes")
    // What it merges later is added to that.
    yield* turns.message(held, id, "Write two")
    yield* once(panel(id), (html) => /Diff of one\.txt.*Diff of two\.txt/s.test(html))
  }), 180_000)
