import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect, Layer } from "effect"
import { expect } from "@effect/vitest"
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

// The page's real reads, over real threads on disk. The stand-in CLI notes its token and never ends.
live("reads a deleted thread as missing in its own pane, and never one that is only old", () =>
  Effect.gen(function* () {
    const root = yield* Effect.acquireRelease(
      Effect.promise(() => mkdtemp(join(tmpdir(), "threads-"))),
      (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
    )
    const git = (...args: ReadonlyArray<string>) => execFileSync("git", args, { cwd: root, stdio: "pipe" })
    const dir = join(root, ".adeptus-code", "threads")
    const token = join(root, ".adeptus-code", "token")
    yield* Effect.promise(async () => {
      await mkdir(dir, { recursive: true })
      await writeFile(join(root, ".gitignore"), ".adeptus-code/\n")
      git("init", "-q", "-b", "main")
      git("config", "user.name", "t")
      git("config", "user.email", "t@t")
      git("add", ".")
      git("commit", "-qm", "first")
      // "old" is the oldest of 52, so the sidebar, which lists 50, leaves it out.
      for (const [index, id] of ["old", ...Array.from({ length: 50 }, (_, n) => "n" + n), "pair"].entries()) {
        const file = join(dir, id + ".jsonl")
        const entries = [
          { at: 0, began: index + 1, event: { _tag: "prompt", text: "Title " + id } },
          { at: 1, event: { _tag: "done", ok: true, ms: 1 } },
        ]
        await writeFile(file, entries.map((entry) => JSON.stringify(entry) + "\n").join(""))
        await utimes(file, index + 1, index + 1)
      }
    })
    const script = `
      const args = process.argv, config = JSON.parse(args[args.indexOf("--mcp-config") + 1])
      require("node:fs").writeFileSync(${JSON.stringify(token)}, config.mcpServers["adeptus-code"].headers.Authorization.slice(7))
      console.log(JSON.stringify({ type: "system", subtype: "init", model: "m", session_id: "s" }))
      setInterval(() => {}, 1000)`
    const worktrees = yield* makeWorktrees({ root, checks: [] })
    const turns = yield* makeTurns({ command: [process.execPath, "-e", script, "--"], grace: 0, dir, messages: true, worktrees })
    const tree = Layer.effect(WorkingTree, makeWorkingTree({ cwd: root }))
    // A program that only fails stands in for each agent's sign-in.
    const accounts = Layer.effect(Accounts, makeAccounts({ commands: { claude: ["false"], codex: ["false"] } }))
    const server = yield* Testing.server(app, {
      ...options,
      services: threadServices.pipe(Layer.provide(Layer.mergeAll(Layer.succeed(Turns, turns), Layer.succeed(PersonApi.Client, yield* personOf(turns)), tree, accounts)), Layer.provide(Git.layer), Layer.provide(NodeServices.layer), Layer.merge(Held.layer)),
    })
    /** The status, whether the sidebar links to "old", and the title in each pane. */
    const page = (path: string) =>
      Effect.gen(function* () {
        const response = yield* server.fetch(path)
        // Without the Changes panel, which shows this checkout's own edits, even to this file.
        const html = (yield* Effect.promise(() => response.text())).split("<aside")[0]!
        const title = (pane: string) =>
          html.match(new RegExp(`data-pane="${pane}".*?<h[12][^>]*>(.*?)</h[12]>`, "s"))?.[1]?.replace(/<span.*?<\/span>/s, "")
        return { status: response.status, listed: html.includes('href="/t/old"'), main: title("main"), side: title("side") }
      })
    const missing = "Thread not found"

    expect(yield* page("/t/old")).toEqual({ status: 200, listed: false, main: "Title old", side: undefined })
    expect(yield* page("/t/pair?with=old")).toMatchObject({ status: 200, main: "Title pair", side: "Title old" })

    // Deleted while they run: a thread, and a helper working in its own worktree.
    const build = { mode: "build", model: "default", effort: "medium" } as const
    const lead = yield* turns.start("Lead", build)
    const held = yield* Effect.promise(() => readFile(token, "utf8").catch(() => "")).pipe(
      Effect.delay("10 millis"), Effect.repeat({ until: (found) => found !== "" }), Effect.timeout("30 seconds"))
    const helper = yield* turns.create(held, { title: "Helper", job: "builder", brief: "Work" })
    expect(yield* page(`/t/${helper.id}?with=${lead}`)).toMatchObject({ status: 200, main: "Helper", side: "Lead" })
    yield* turns.remove(helper.id)
    expect(existsSync(worktrees.path(helper.id))).toBe(false)
    expect(yield* page(`/t/${helper.id}?with=${lead}`)).toMatchObject({ status: 404, main: missing, side: "Lead" })
    expect(yield* page(`/t/${lead}?with=${helper.id}`)).toMatchObject({ status: 200, main: "Lead", side: missing })
    yield* turns.remove(lead)
    expect(yield* page(`/t/${lead}?with=${helper.id}`)).toMatchObject({ status: 404, main: missing, side: missing })

    // Without a sidebar every conversation has one tab, by when it was started, also those that the list of 50
    // leaves out. The one that was deleted above is gone.
    const strip = Effect.gen(function* () {
      const html = yield* Effect.flatMap(server.fetch("/connect", { headers: { cookie: "adeptus-code-layout=sides" } }), (response) => Effect.promise(() => response.text()))
      const listed = new Set((yield* turns.list).map(({ id }) => id))
      return [...html.matchAll(/<li[^>]*data-thread="([^"]+)".*?class="title">([^<]*)</gs)].map(([, id, title]) => ({ id: id!, title, listed: listed.has(id!) }))
    })
    const started = ["old", ...Array.from({ length: 50 }, (_, n) => "n" + n), "pair"]
    const first = yield* strip
    expect(first.map(({ id }) => id)).toEqual(started)
    expect(first.filter(({ listed }) => !listed).map(({ id }) => id)).toEqual(["old", "n0"])
    expect(yield* turns.older(yield* turns.list)).toMatchObject([{ id: "old", title: "Title old" }, { id: "n0" }])
    // A new name shows, and doesn't bring the thread into the list.
    yield* turns.rename("old", "Renamed")
    expect((yield* strip)[0]).toEqual({ id: "old", title: "Renamed", listed: false })
    // A new turn does, which pushes another one out. Both keep their one tab, in its place.
    yield* turns.reply("old", "Go on", build)
    const moved = yield* strip
    expect(moved.map(({ id }) => id)).toEqual(started)
    expect(moved.filter(({ listed }) => !listed).map(({ id }) => id)).toEqual(["n0", "n1"])
    expect(moved[0]).toMatchObject({ title: "Renamed", listed: true })
    // Deleting a listed one brings another back, and deleting one that isn't takes its tab away.
    yield* turns.remove("old")
    yield* turns.remove("n0")
    const left = yield* strip
    expect(left.map(({ id }) => id)).toEqual(started.slice(2))
    expect(left.filter(({ listed }) => !listed)).toEqual([])
  }))
