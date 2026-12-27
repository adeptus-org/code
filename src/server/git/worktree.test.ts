import { execFileSync, spawn, spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { appendFile, mkdir, readFile, rename, rm, utimes, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { Effect, Exit, Fiber, Layer, Option, Schedule, Scope } from "effect"
import { expect, it, vi } from "@effect/vitest"
import { Testing } from "@adeptus/core/testing"
import * as NodeServices from "@effect/platform-node/NodeServices"
import { Git } from "./git.server"
import { Accounts, makeAccounts } from "../agents/accounts.server"
import { app } from "../../app"
import { PersonApi } from "../../domain/PersonApi.api"
import { options } from "../../app.server"
import { builtInJobs } from "../../model/crew"
import { Held } from "../../model/turn"
import { live, ownScope } from "../../testing/live.fake"
import { threadServices } from "../turns/threads.server"
import { makeWorkingTree, WorkingTree } from "./tree.server"
import { makeTurns, ServerOrigin, Turns as TurnsService } from "../turns/turns.server"
import { build, commits, conversing, landed, older, press, reach, repository, rests, stands, text, type Turns } from "../../testing/worktree.fake"
import { branchName, branchOf, keptDir, makeWorktrees, mergeRanges, openWorktrees } from "./worktree.server"

const check = [process.execPath, "-e", `if (require("node:fs").existsSync("broken")) { console.log("a.test.ts broke"); process.exit(1) }`]
const land = (trees: Effect.Success<ReturnType<typeof makeWorktrees>>, id: string) =>
  Effect.uninterruptibleMask((restore) => trees.land(id, restore))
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
    const base = git(dir, "rev-parse", "HEAD")
    const landed = yield* land(trees, "11111111-one")
    expect(landed).toEqual({ ok: true, commit: git(dir, "rev-parse", "HEAD").slice(0, 7), base })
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

live("tells what a builder merged from what others did, also for logs from before merges kept their base", () =>
  Effect.gen(function* () {
    const { dir, git, write } = yield* repository
    const trees = yield* makeWorktrees({ root: dir, checks: [] })
    const [one, two] = ["11111111-one", "22222222-two"]
    const [mine, theirs] = [yield* trees.open(one), yield* trees.open(two)]
    yield* Effect.promise(() => write(theirs, "theirs.txt", "b\n"))
    yield* Effect.promise(() => write(mine, "mine.txt", "a\n"))
    yield* land(trees, two)
    // This one also brings in what the other merged, and that isn't its work.
    const landed = yield* land(trees, one)
    const [range] = yield* mergeRanges([{ commit: landed.commit!, base: landed.base }], "main", dir)
    expect(git(dir, "diff", "--name-only", range!.from!, range!.commit)).toBe("mine.txt")
    expect(yield* mergeRanges([{ commit: landed.commit! }], "main", dir)).toEqual([range])
    // What git has forgotten isn't guessed.
    git(dir, "reflog", "expire", "--expire=all", "--all")
    expect(yield* mergeRanges([{ commit: landed.commit! }, { commit: "abc1234", base: "def5678" }], "main", dir)).toEqual([{ commit: landed.commit }, { commit: "abc1234" }])
  }))

live("looks at a conversation without locking its index, so its agent can always commit", () =>
  Effect.gen(function* () {
    const { dir, git } = yield* repository
    const trees = yield* makeWorktrees({ root: dir, checks: [] })
    const id = "77777777-seven"
    const branch = yield* trees.conversations.begin(id, "Look at it")
    const cwd = trees.path(id)
    const index = git(cwd, "rev-parse", "--path-format=absolute", "--git-path", "index")
    // The same text with another time, which git would write into the index, under its lock.
    yield* Effect.promise(() => utimes(join(cwd, "a.txt"), 1, 1))
    const before = yield* Effect.promise(() => readFile(index))
    expect(yield* trees.conversations.facts(id, branch, [], [])).toMatchObject({ clean: true, ahead: 0 })
    expect((yield* Effect.promise(() => readFile(index))).equals(before)).toBe(true)
  }))

live("answers from a survey of all conversations as git would now, also when someone has committed since", () =>
  Effect.gen(function* () {
    const { dir, git, write } = yield* repository
    const trees = yield* makeWorktrees({ root: dir, checks: [] })
    const { begin, facts, survey } = trees.conversations
    const [one, two] = ["77777777-seven", "88888888-eight"]
    const all = [{ id: one, branch: yield* begin(one, "The first one") }, { id: two, branch: yield* begin(two, "The second one") }]
    yield* Effect.promise(() => write(trees.path(one), "one.txt", "1\n"))
    yield* Effect.promise(() => write(dir, "main.txt", "m\n"))
    const main = git(dir, "rev-parse", "main")
    const seen = yield* survey(all, [main])
    for (const { id, branch } of all) expect(yield* facts(id, branch, [main], [], seen)).toEqual(yield* facts(id, branch, [main], []))
    expect(yield* facts(one, all[0]!.branch, [main], [], seen)).toMatchObject({ target: "main", ahead: 1, behind: 1, added: 1, clean: true, landed: [main] })
    // To the survey it had changed nothing, which would show it as over.
    expect(yield* facts(two, all[1]!.branch, [], [], seen)).toMatchObject({ ahead: 0 })
    yield* Effect.promise(() => write(trees.path(two), "two.txt", "2\n"))
    expect(yield* facts(two, all[1]!.branch, [], [], seen)).toMatchObject({ ahead: 1, added: 1, clean: true })
    // Another branch of the name isn't its own, and its target is never guessed.
    git(dir, "config", "--unset", `adeptus-code.${two}.target`)
    git(dir, "config", `adeptus-code.${two}.branch`, "another")
    expect(yield* facts(two, all[1]!.branch, [], [], yield* survey(all, []))).toMatchObject({ target: "", main: undefined })
  }))

live("removes a worktree, and keeps the branch only when it has work that was not merged", () =>
  Effect.gen(function* () {
    const { dir, git, write } = yield* repository
    const trees = yield* makeWorktrees({ root: dir, checks: [] })
    const merged = "44444444-four"
    const unfinished = "55555555-five"
    const first = yield* trees.open(merged)
    yield* Effect.promise(() => write(first, "b.txt", "b\n"))
    yield* land(trees, merged)
    const cwd = yield* trees.open(unfinished)
    yield* Effect.promise(() => writeFile(join(cwd, "c.txt"), "c\n"))
    expect((yield* openWorktrees(dir)).map(({ id }) => id).sort()).toEqual([merged, unfinished])
    // Its agent was ended in the middle of a commit.
    yield* Effect.promise(() => writeFile(git(cwd, "rev-parse", "--path-format=absolute", "--git-path", "index.lock"), ""))

    yield* trees.remove(merged)
    yield* trees.remove(unfinished)
    expect(yield* openWorktrees(dir)).toEqual([])
    expect(git(dir, "branch", "--format=%(refname:short)").split("\n")).toEqual([branchOf(unfinished), "main"])
    expect(git(dir, "show", branchOf(unfinished) + ":c.txt")).toBe("c")
    // The link went, not what it points to.
    expect(existsSync(join(dir, "node_modules"))).toBe(true)
  }))

live("never overwrites a file that git ignores, in the main folder or in a worktree", () =>
  Effect.gen(function* () {
    const { dir, git, write } = yield* repository
    yield* Effect.promise(() => write(dir, ".gitignore", "node_modules\n.adeptus-code/\nsettings.local\nlogs/\ncache/\n"))
    const trees = yield* makeWorktrees({ root: dir, checks: [] })
    const [one, two, three] = ["11111111-one", "22222222-two", "33333333-three"]
    const [mine, theirs] = [yield* trees.open(one), yield* trees.open(two)]
    const branch = yield* trees.conversations.begin(three, "Ship it now")
    const ours = trees.path(three)
    const put = (cwd: string, text: string) => Effect.promise(async () => {
      await mkdir(join(cwd, "cache"), { recursive: true })
      await writeFile(join(cwd, "settings.local"), text)
      await writeFile(join(cwd, "cache/n"), text)
    })
    const kept = (cwd: string) => ["settings.local", "cache/n"].map((name) => readFileSync(join(cwd, name), "utf8"))
    for (const cwd of [dir, theirs, ours]) yield* put(cwd, "my own")

    // One adds the file by force, and takes the folder out of the ignored ones.
    yield* put(mine, "from one")
    yield* Effect.promise(async () => {
      await writeFile(join(mine, ".gitignore"), "node_modules\n.adeptus-code/\nsettings.local\nlogs/\n")
      for (const [cwd, name] of [[mine, "one"], [theirs, "two"]] as const) {
        await mkdir(join(cwd, "logs"))
        await writeFile(join(cwd, "logs", name), name)
      }
    })
    git(mine, "add", "-f", ".gitignore", "settings.local", "logs", "cache")
    git(mine, "commit", "-qm", "track them")
    const first = git(dir, "rev-parse", "main")
    expect(yield* land(trees, one)).toMatchObject({ ok: false, reason: expect.stringMatching(/in the way.*settings\.local/s) })
    expect(yield* trees.conversations.arrive("main", git(mine, "rev-parse", "HEAD"))).toMatchObject({ ok: false, reason: expect.stringContaining("settings.local") })
    expect(git(dir, "rev-parse", "main")).toBe(first)
    expect(kept(dir)).toEqual(["my own", "my own"])

    // Main has them now, and the two others have work of their own, so theirs is no mere move.
    yield* Effect.promise(() => rm(join(dir, "settings.local")))
    yield* Effect.promise(() => rm(join(dir, "cache"), { recursive: true }))
    expect(yield* land(trees, one)).toMatchObject({ ok: true, commit: expect.any(String) })
    yield* trees.conversations.reopen(three, branch, true)
    expect(kept(ours)).toEqual(["my own", "my own"])
    yield* Effect.promise(() => write(theirs, "b.txt", "b\n"))
    yield* Effect.promise(() => write(ours, "c.txt", "c\n"))
    yield* trees.open(two, true)
    expect(yield* land(trees, two)).toMatchObject({ ok: false, reason: expect.stringContaining("overwrite cache/, settings.local there") })
    const checked = yield* Effect.uninterruptibleMask((restore) => trees.conversations.check(three, branch, restore))
    expect(checked).toMatchObject({ ok: false, reason: expect.stringContaining("overwrite cache/, settings.local there") })
    for (const cwd of [theirs, ours]) {
      expect(kept(cwd)).toEqual(["my own", "my own"])
      expect(git(cwd, "status", "--porcelain")).toBe("")
    }
    // An ignored file beside what comes in is no obstacle.
    yield* Effect.promise(async () => {
      await rm(join(theirs, "settings.local"))
      await rm(join(theirs, "cache"), { recursive: true })
    })
    expect(yield* land(trees, two)).toMatchObject({ ok: true, commit: expect.any(String) })
    expect(yield* text(theirs, "logs/two")).toBe("two")
  }))

live("merges over an ignored file that is the same", () =>
  Effect.gen(function* () {
    const { dir, git, write } = yield* repository
    yield* Effect.promise(() => write(dir, ".gitignore", "node_modules\n.adeptus-code/\n.env*\nlogs/\n"))
    const trees = yield* makeWorktrees({ root: dir, checks: [] })
    const [moves, merges] = ["11111111-one", "22222222-two"]
    const names = [yield* trees.conversations.begin(moves, "Only looks on"), yield* trees.conversations.begin(merges, "Has its own")]
    const put = (cwd: string, text: string) => Effect.promise(async () => {
      await mkdir(join(cwd, "logs"), { recursive: true })
      for (const name of [".env.example", "logs/first"]) await writeFile(join(cwd, name), text)
    })
    for (const cwd of [dir, trees.path(moves), trees.path(merges)]) yield* put(cwd, "KEY=\n")
    git(dir, "add", "-f", ".env.example", "logs")
    git(dir, "commit", "-qm", "track them")
    yield* Effect.promise(() => write(trees.path(merges), "b.txt", "b\n"))
    yield* trees.conversations.reopen(moves, names[0]!, true)
    expect(git(trees.path(moves), "rev-parse", "HEAD")).toBe(git(dir, "rev-parse", "main"))
    const checked = yield* Effect.uninterruptibleMask((restore) => trees.conversations.check(merges, names[1]!, restore))
    expect(checked).toMatchObject({ ok: true })
    expect(git(trees.path(merges), "status", "--porcelain")).toBe("")
  }))

live("keeps the commits of a deleted helper that is on no branch", () =>
  Effect.gen(function* () {
    const { dir, git, write } = yield* repository
    const trees = yield* makeWorktrees({ root: dir, checks: [] })
    const [committed, edited, looked] = ["11111111-one", "22222222-two", "33333333-three"]
    for (const id of [committed, edited, looked]) git(yield* trees.open(id), "checkout", "-q", "--detach")
    yield* Effect.promise(() => write(trees.path(committed), "one.txt", "1\n"))
    yield* Effect.promise(() => writeFile(join(trees.path(edited), "two.txt"), "2\n"))
    for (const id of [committed, edited, looked]) yield* trees.remove(id)
    expect(yield* openWorktrees(dir)).toEqual([])
    // One that only looked at a commit leaves nothing behind.
    expect(git(dir, "branch", "--format=%(refname:short)").split("\n")).toEqual(["builder/11111111-detached", "builder/22222222-detached", "main"])
    expect(git(dir, "show", "builder/11111111-detached:one.txt")).toBe("1")
    expect(git(dir, "show", "builder/22222222-detached:two.txt")).toBe("2")
  }))

live("lets nothing that only a folder has vanish with it", () =>
  Effect.gen(function* () {
    const { dir, git, write } = yield* repository
    yield* Effect.promise(() => write(dir, ".gitignore", "node_modules\n.adeptus-code/\nscratch/\ndist/\n*.local\n"))
    // A person's own setting, with which git doesn't tell of new files.
    git(dir, "config", "status.showUntrackedFiles", "no")
    const trees = yield* makeWorktrees({ root: dir, checks: [] })
    const put = (cwd: string, name: string, text: string) => Effect.promise(async () => {
      await mkdir(dirname(join(cwd, name)), { recursive: true })
      await writeFile(join(cwd, name), text)
    })
    const [one, two, helper] = ["11111111-one", "22222222-two", "33333333-three"]
    const branch = yield* trees.conversations.begin(one, "Ship it now")
    const cwd = trees.path(one)
    const retire = trees.conversations.retire(one, branch, "main")
    for (const name of ["note.txt", "my.local", "scratch/notes.txt"]) {
      yield* put(cwd, name, "mine")
      yield* retire
      expect([name, existsSync(join(cwd, name))]).toEqual([name, true])
      yield* Effect.promise(() => rm(join(cwd, name)))
    }
    // What a tool makes again may go, and what the main folder has as it is here.
    yield* put(cwd, "dist/out.js", "made")
    for (const at of [dir, cwd]) yield* put(at, "same.local", "same")
    yield* retire
    expect(existsSync(cwd)).toBe(false)

    // Deleted by the person, it goes, and those files are kept elsewhere.
    yield* trees.conversations.begin(two, "Another one")
    yield* trees.open(helper)
    for (const id of [two, helper]) {
      const at = trees.path(id)
      yield* put(dir, "scratch/notes.txt", "of the main folder")
      for (const name of ["note.txt", "scratch/notes.txt", "deep/my.local", "dist/out.js", "inner/a.txt"]) yield* put(at, name, "mine")
      // Of a repository inside, a commit has only the number.
      git(join(at, "inner"), "init", "-q")
      git(join(at, "inner"), "add", ".")
      git(join(at, "inner"), "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "inner")
      yield* id === two ? trees.conversations.discard(two, "another-one") : trees.remove(helper)
      expect(existsSync(at)).toBe(false)
      expect(git(dir, "show", (id === two ? "another-one" : branchOf(helper)) + ":note.txt")).toBe("mine")
      for (const name of ["scratch/notes.txt", "deep/my.local", "inner/a.txt"]) expect(yield* text(join(dir, keptDir, id), name)).toBe("mine")
      expect(existsSync(join(dir, keptDir, id, "dist"))).toBe(false)
    }
  }))

live("undoes only the merge that a killed server began, wherever its git was", () =>
  Effect.gen(function* () {
    const { dir, git, write } = yield* repository
    const trees = yield* makeWorktrees({ root: dir, checks: [] })
    const id = "11111111-one"
    const branch = yield* trees.conversations.begin(id, "Ship it now")
    const cwd = trees.path(id)
    const file = (name: string) => git(cwd, "rev-parse", "--path-format=absolute", "--git-path", name)
    const ready = trees.conversations.unready(id, branch)
    for (const [nth, moment] of ["before it says that it merges", "before its commit", "after its commit"].entries()) {
      yield* Effect.promise(() => write(cwd, `mine${nth}.txt`, "mine\n"))
      yield* Effect.promise(() => write(dir, `main${nth}.txt`, "main\n"))
      const [head, main] = [git(cwd, "rev-parse", "HEAD"), git(dir, "rev-parse", "main")]
      git(cwd, "merge", "-q", "--no-commit", "main")
      if (nth === 0) yield* Effect.promise(() => rm(file("MERGE_HEAD")))
      if (nth === 2) {
        git(cwd, "commit", "-qm", "merged")
        yield* Effect.promise(() => writeFile(file("MERGE_HEAD"), main + "\n"))
      }
      yield* Effect.promise(() => writeFile(file("adeptus-code-merging"), `${head} ${main}`))
      expect([moment, yield* ready]).toEqual([moment, undefined])
      expect(existsSync(file("MERGE_HEAD"))).toBe(false)
      const checked = yield* Effect.uninterruptibleMask((restore) => trees.conversations.check(id, branch, restore))
      expect(checked).toMatchObject({ ok: true, main })
      expect(git(cwd, "ls-files")).toContain(`main${nth}.txt`)
    }
    // Somebody has added to it since, so it isn't the server's alone any more.
    yield* Effect.promise(() => write(cwd, "mine.txt", "mine\n"))
    yield* Effect.promise(() => write(dir, "main.txt", "main\n"))
    yield* Effect.promise(() => writeFile(file("adeptus-code-merging"), `${git(cwd, "rev-parse", "HEAD")} ${git(dir, "rev-parse", "main")}`))
    git(cwd, "merge", "-q", "--no-commit", "main")
    yield* Effect.promise(() => writeFile(join(cwd, "more.txt"), "more\n"))
    git(cwd, "add", "more.txt")
    expect(yield* ready).toContain("a merge that isn't finished")
    expect(yield* text(cwd, "more.txt")).toBe("more\n")
  }))

live("clears the lock of a git that was ended, and never one that is held", () =>
  Effect.gen(function* () {
    const { dir, git, write } = yield* repository
    const trees = yield* makeWorktrees({ root: dir, checks: [] })
    const id = "11111111-one"
    const cwd = yield* trees.open(id)
    const lock = git(cwd, "rev-parse", "--path-format=absolute", "--git-path", "index.lock")
    yield* Effect.promise(() => writeFile(lock, ""))
    yield* trees.open(id)
    expect(existsSync(lock)).toBe(false)
    yield* Effect.promise(() => write(cwd, "a.txt", "mine\n"))

    // A commit that waits for its hook holds the lock.
    const hooks = join(dir, ".adeptus-code", "hooks")
    yield* Effect.promise(() => mkdir(hooks, { recursive: true }))
    yield* Effect.promise(() => writeFile(join(hooks, "pre-commit"), `#!/bin/sh\nwhile [ ! -e '${hooks}/go' ]; do sleep 0.05; done\n`, { mode: 0o755 }))
    yield* Effect.promise(() => writeFile(join(cwd, "a.txt"), "again\n"))
    const commit = spawn("git", ["-c", "core.hooksPath=" + hooks, "commit", "-qam", "slow"], { cwd, stdio: "ignore" })
    const ended = new Promise((resolve) => commit.once("exit", resolve))
    yield* Effect.sync(() => existsSync(lock)).pipe(Effect.delay("20 millis"), Effect.repeat({ until: (there) => there }), Effect.timeout("20 seconds"))
    yield* trees.open(id)
    expect(existsSync(lock)).toBe(true)
    yield* Effect.promise(() => writeFile(join(hooks, "go"), ""))
    expect(yield* Effect.promise(() => ended)).toBe(0)
    expect(git(cwd, "log", "-1", "--format=%s")).toBe("slow")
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
    const { id } = yield* turns.create((yield* call("Lead the work")).token, { title: "Builder", job: "builder", brief: "WRITE first" })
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
    expect(yield* ended).toMatchObject({ state: "done", worktree: { state: "merged" } })
    expect(yield* Option.getOrThrow(turns.open(id))).toMatchObject({ latest: "WRITE both" })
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
      const scope = yield* ownScope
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
    const builder = yield* before.turns.create(leading.token, { title: "Builder", job: "builder", brief: "BUILD new.txt" })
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
    expect((yield* Effect.flip(after.turns.retry(builder.id, turn - 1, {}))).message).toContain("gone on since")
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
    const { id } = yield* turns.create(token, { title: "Tester", job: "tester", brief: "Test it" })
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
      const scope = yield* ownScope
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
    const form = yield* one.turns.create(leading.token, { title: "Form", job: "builder", brief: "BUILD form.txt" })
    const theme = yield* one.turns.create(leading.token, { title: "Theme", job: "builder", brief: "BUILD theme.txt" })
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

it("names a branch after a conversation's first line", () => {
  expect(branchName("Ship the settings page\nand more")).toBe("ship-the-settings-page")
  expect(branchName("  Añade un botón: “Café”, don't wait! ")).toBe("anade-un-boton-cafe-dont-wait")
  expect(branchName("Move every one of the settings to a page that people can find")).toBe("move-every-one-of-the-settings-to-a-page")
  expect(branchName("日本語")).toBe("")
})

live("gives a new conversation its own worktree before its first turn, and all of its helpers work in it", () =>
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
    const { turns, worktrees } = yield* start(true, undefined, builtInJobs)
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
    // Its DevTools are those of its own dev server. A plan has none, since they can change a page.
    const flag = (args: ReadonlyArray<string>, name: string) => args.filter((_, at) => args[at - 1] === name).join(",").split(",")
    expect(flag(leading.args, "--allowedTools")).toContain("mcp__adeptus-code__devtools")
    expect(flag(leading.args, "--disallowedTools")).toContain("mcp__adeptus")
    expect(flag(plan.args, "--disallowedTools")).toContain("mcp__adeptus-code__devtools")
    expect(plan.args.join(" ")).not.toContain("__adeptus/mcp")
    expect(plan.args.join(" ")).toContain("adeptus tools in your session belong to the main folder's server")
    // A new name for the thread leaves the branch as it is.
    yield* turns.rename(lead, "Something else")

    const builder = yield* turns.create(leading.token, { title: "Builder", job: "builder", brief: commits("b.txt") })
    const building = yield* call("b.txt")
    expect(building.cwd).toBe(leading.cwd)
    expect(building.prompt).toContain("You work in the worktree of this conversation, on its branch, fix-it-2")
    expect(yield* reach(turns, builder.id, rests)).toMatchObject({ worktree: { state: "merged", target: "fix-it-2", branch: "fix-it-2", shared: true } })
    expect(yield* text(leading.cwd, "b.txt")).toBe("b.txt\n")
    // All of the checks ran, and main is as it was.
    expect(yield* ran).toBe("types\ntests\n")
    expect(git(dir, "rev-parse", "main")).toBe(first)
    expect(existsSync(join(dir, "b.txt"))).toBe(false)

    // One that only reads or tests is there too.
    yield* turns.create(leading.token, { title: "Tester", job: "tester", brief: "Look at it" })
    const looking = yield* call("Look at it")
    expect(looking.cwd).toBe(leading.cwd)
    expect(looking.prompt).toContain("You work in the worktree of your commander")
    // It tests on Sonnet, though its commander and the builder run on Opus.
    expect(looking.args.join(" ")).toContain("--model claude-sonnet-5-6 --effort medium")
    expect(building.args.join(" ")).toContain("--model claude-opus-5-6 --effort medium")
    yield* turns.create(leading.token, { title: "Hard one", job: "tester", brief: "Look hard", model: "claude-opus-5-6", effort: "high" })
    // Naming another doesn't change that. A builder can edit files, and a tester can't.
    const hard = yield* call("Look hard")
    expect(hard.args.join(" ")).toContain("--model claude-sonnet-5-6 --effort medium")
    expect(hard.args.join(" ")).toContain("--permission-mode auto")
    expect(hard.args).toContain("Edit,Write,NotebookEdit")
    expect(building.args).not.toContain("Edit,Write,NotebookEdit")
    expect(leading.args).not.toContain("Edit,Write,NotebookEdit")
    const reader = yield* turns.create(leading.token, { title: "Reader", job: "builder", brief: "Read it", mode: "plan" })
    expect((yield* call("Read it")).cwd).toBe(leading.cwd)
    yield* reach(turns, reader.id, rests)
    expect(git(dir, "worktree", "list").split("\n")).toHaveLength(3)

    // Deleted, its work that isn't on main stays on its branch.
    yield* release(leading)
    yield* reach(turns, lead, rests)
    yield* turns.remove(lead)
    expect(existsSync(leading.cwd)).toBe(false)
    expect(git(dir, "show", "fix-it-2:b.txt")).toBe("b.txt")
    yield* turns.remove(planned)
    expect(git(dir, "branch", "--list", "fix-it")).toBe("")
  }))

live("merges a builder that has a worktree of its own from before, and never over the commander's edits", () =>
  Effect.gen(function* () {
    const { dir, git, start, call, release } = yield* conversing
    const before = yield* start()
    const lead = yield* before.turns.start("Lead it", build)
    yield* reach(before.turns, lead, stands("unchanged"))
    yield* before.shutdown
    const [other, same] = [yield* older(dir, lead, "lead-it", "Other"), yield* older(dir, lead, "lead-it", "Same")]
    const { turns, worktrees } = yield* start()
    yield* turns.reply(lead, "Go on\nSH echo mine > a.txt\nHOLD", build)
    const leading = yield* call("Go on")
    // An edit in another file is no obstacle.
    yield* turns.message(leading.token, other, commits("b.txt"))
    expect((yield* call("b.txt")).cwd).toBe(git(worktrees.path(other), "rev-parse", "--show-toplevel"))
    expect(yield* reach(turns, other, ({ turns, state }) => turns === 2 && state !== "running")).toMatchObject({ worktree: { state: "merged", branch: branchOf(other) } })
    yield* turns.message(leading.token, same, commits("a.txt", "theirs"))
    expect(yield* reach(turns, same, ({ turns, state }) => turns === 2 && state !== "running")).toMatchObject({ worktree: { state: "held", detail: expect.stringContaining("uncommitted changes in the way") } })
    expect(yield* text(leading.cwd, "a.txt")).toBe("mine\n")
    expect(git(leading.cwd, "show", branchOf(same) + ":a.txt")).toBe("theirs")
    // It gets in once the edits are gone. The line doesn't wait for it.
    git(leading.cwd, "checkout", "-q", "a.txt")
    const next = yield* turns.create(leading.token, { title: "Next", job: "builder", brief: commits("c.txt") })
    expect(yield* reach(turns, next.id, rests)).toMatchObject({ worktree: { state: "merged" } })
    yield* release(leading)
    yield* reach(turns, lead, stands("ready"))
    expect(yield* text(leading.cwd, "a.txt")).toBe("theirs\n")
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
    const builder = yield* on.turns.create(leading.token, { title: "Builder", job: "builder", brief: commits("old.txt") })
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
    expect((yield* Effect.flip(turns.guard(token, `cd ${dir} && git commit -am done`, cwd))).message).toContain("only the user merges")
    expect((yield* Effect.flip(turns.guard(token, "git merge lead-it", dir))).message).toContain("only the user merges")
    // The user can ask for a push, so that waits for their approval.
    expect((yield* Effect.flip(turns.guard(token, "git push origin main", cwd))).message).toContain("the request is now in their inbox")
    expect(yield* Option.getOrThrow(turns.get(lead))).toMatchObject({ ask: { command: "git push origin main" } })
  }))

// ---------------------------------------------------------------- The merge of a conversation as a whole

live("merges a conversation as one commit that is exactly what was checked, and goes on from there", () =>
  Effect.gen(function* () {
    const { dir, git, start, call, ran } = yield* conversing
    const { turns } = yield* start()
    const nothing = yield* turns.start("Only a question", build)
    expect((yield* reach(turns, nothing, stands("unchanged"))).conversation).toMatchObject({ ahead: 0, behind: 0, merges: [] })
    expect((yield* Effect.flip(press(turns, nothing))).message).toContain("already on main")

    const first = git(dir, "rev-parse", "main")
    const id = yield* turns.start(`Ship it now\n${commits("ship.txt")}\n${commits("package.json", "{}")}`, build)
    const { conversation: ready } = yield* reach(turns, id, stands("ready"))
    expect(ready).toMatchObject({ branch: "ship-it-now", target: "main", ahead: 2, behind: 0, added: 2, removed: 0, tries: 0, merges: [], left: [] })
    expect(yield* ran).toBe("types\ntests\n")
    expect(git(dir, "rev-parse", "main")).toBe(first)
    // A page that shows an older branch can't merge a newer one.
    expect((yield* Effect.flip(turns.merge(id, first))).message).toContain("has changed since")

    const commit = yield* press(turns, id)
    expect(git(dir, "rev-parse", "main")).toBe(commit)
    expect(git(dir, "rev-parse", "main^1", "main^2").split("\n")).toEqual([first, ready!.head])
    expect(git(dir, "rev-parse", "main^{tree}")).toBe(git(dir, "rev-parse", ready!.head + "^{tree}"))
    // Main's history can be public, so it has the work's own title and nothing of the person's message.
    expect(git(dir, "log", "--first-parent", "--format=%B", first + "..main")).toBe("ship.txt")
    expect(git(dir, "status", "--porcelain")).toBe("")
    expect(yield* text(dir, "ship.txt")).toBe("ship.txt\n")
    // Nothing had moved, so nothing ran again.
    expect(yield* ran).toBe("types\ntests\n")
    const { conversation: merged } = yield* reach(turns, id, stands("merged"))
    expect(merged).toMatchObject({ ahead: 0, merges: [{ commit, on: true, added: 2, removed: 0, packages: true }] })
    expect((yield* Effect.flip(press(turns, id))).message).toContain("already on main")

    // A new message starts from the newest main, and its agent hears of the merge.
    git(dir, "commit", "-q", "--allow-empty", "-m", "elsewhere")
    yield* turns.reply(id, commits("more.txt"), build)
    expect((yield* call("more.txt")).prompt).toContain("the user merged this conversation into the main branch, as " + commit.slice(0, 7))
    const { conversation: again } = yield* reach(turns, id, stands("ready"))
    expect(again).toMatchObject({ ahead: 1, behind: 0, added: 1, merges: [{ commit, on: true }] })
    const second = yield* press(turns, id)
    expect(git(dir, "log", "--first-parent", "--format=%H", commit + "..main").split("\n")[0]).toBe(second)

    // A reset takes the second away. Git says so, and it can be merged again.
    git(dir, "reset", "-q", "--hard", "main^")
    yield* turns.refresh(() => 1)
    expect((yield* reach(turns, id, stands("ready"))).conversation).toMatchObject({ ahead: expect.any(Number), merges: [{ commit, on: true }, { commit: second, on: false }] })
    yield* press(turns, id)
    expect(yield* text(dir, "more.txt")).toBe("more.txt\n")
  }))

live("brings in a main that moved, and checks again only then", () =>
  Effect.gen(function* () {
    const { dir, git, write, start, call, release, ran, gate } = yield* conversing
    const { turns } = yield* start()
    const id = yield* turns.start("Ship it now\nHOLD", build)
    const leading = yield* call("Ship it now")
    yield* turns.create(leading.token, { title: "Builder", job: "builder", brief: commits("b.txt") })
    yield* call("b.txt")
    // Main moves while the crew works.
    yield* Effect.promise(() => write(dir, "c.txt", "c\n"))
    yield* release(leading)
    const { conversation: ready } = yield* reach(turns, id, stands("ready"))
    expect(ready).toMatchObject({ behind: 0 })
    expect(git(dir, "show", ready!.head + ":c.txt")).toBe("c")
    expect(yield* ran).toBe("types\ntests\n".repeat(2))

    // And again once it is ready. The person's click then waits for the checks.
    yield* Effect.promise(() => write(dir, "d.txt", "d\n"))
    yield* Effect.promise(() => writeFile(gate, ""))
    expect(yield* press(turns, id)).toBe("")
    yield* reach(turns, id, stands("merging"))
    expect((yield* Effect.flip(press(turns, id))).message).toContain("already being merged")
    yield* Effect.promise(() => rm(gate))
    const { conversation: merged } = yield* reach(turns, id, stands("merged"))
    expect(yield* ran).toBe("types\ntests\n".repeat(3))
    expect(git(dir, "rev-parse", "main")).toBe(merged!.merges[0]!.commit)
    expect(git(dir, "log", "-1", "--format=%s", "main^1")).toBe("write d.txt")
    expect(git(dir, "ls-files")).toBe(".gitignore\na.txt\nb.txt\nc.txt\nd.txt")
  }))

live("gives a commander the address of its server also when a commit made by hand starts its turn", () =>
  Effect.gen(function* () {
    const { write, start, call } = yield* conversing
    // The first request says where the server is. What watches git has no request.
    const { turns } = yield* start().pipe(Effect.provideService(ServerOrigin, "http://localhost:5199"))
    const id = yield* turns.start(`Change it\n${commits("b.txt")}`, build)
    const { cwd } = yield* call("Change it")
    yield* reach(turns, id, stands("ready"))
    yield* Effect.promise(() => write(cwd, "broken", "x\n"))
    yield* turns.refresh(() => 1)
    const { args } = yield* call("can't be merged into the main branch yet")
    expect(/"url":"([^"]+)"/.exec(args.join(" "))?.[1]).toContain("http://localhost:5199/api/mcp")
  }))

live("tells the commander of a conflict or a failed check, and holds it back after three tries", () =>
  Effect.gen(function* () {
    const { dir, git, write, start, call, received } = yield* conversing
    const { turns, worktrees } = yield* start()
    const id = yield* turns.start(`Change it all\n${commits("a.txt", "mine")}\nHOLD`, build)
    const leading = yield* call("Change it all")
    yield* Effect.promise(() => write(dir, "a.txt", "theirs\n"))
    yield* Effect.promise(() => writeFile(join(dir, ".adeptus-code", "calls" + leading.token), ""))
    // The stand-in does nothing about it, so the same reason comes three times.
    const { conversation: held } = yield* reach(turns, id, ({ conversation }) => conversation?.state === "held" && conversation.tries === 3)
    expect(held!.why).toContain("It conflicts with main in a.txt. The conflict markers are in its worktree")
    // Its own line for the one that was there, without the markers and the other side.
    expect(held).toMatchObject({ added: 1, removed: 1 })
    expect(yield* text(leading.cwd, "a.txt")).toContain("<<<<<<<")
    yield* Effect.sleep("300 millis")
    expect((yield* received).filter(({ prompt }) => prompt.includes("can't be merged into the main branch yet")).map(({ prompt }) => /try (\d) of 3/.exec(prompt)?.[1])).toEqual(["1", "2"])
    expect((yield* Option.getOrThrow(turns.open(id))).asked).toMatchObject({ _tag: "Unready", tries: 2, reason: expect.stringContaining("a.txt") })
    expect(git(dir, "log", "-1", "--format=%s", "main")).toBe("write a.txt")
    expect((yield* Effect.flip(press(turns, id))).message).toContain("isn't ready")

    // The person's message starts the count again, and the agent hears why it was held back.
    yield* turns.reply(id, "Resolve it\nSH echo both > a.txt && git add -A && git commit -qm both && touch broken && git add -A && git commit -qm broken", build)
    expect((yield* call("Resolve it")).prompt).toContain("try 3 of 3")
    const failed = yield* reach(turns, id, ({ conversation }) => conversation?.state === "held" && conversation.tries === 3)
    expect(failed.conversation).toMatchObject({ state: "held", why: expect.stringContaining("a.test.ts broke"), checks: [{ ok: false }] })
    yield* turns.reply(id, "SH git rm -q broken && git commit -qm fixed\nMend it", build)
    yield* reach(turns, id, stands("ready"))
    yield* press(turns, id)
    expect(yield* text(dir, "a.txt")).toBe("both\n")
    expect(yield* turns.get(id).pipe(Option.getOrThrow)).toMatchObject({ conversation: { state: "merged", tries: 0 } })
    expect(git(worktrees.path(id), "status", "--porcelain")).toBe("")
  }))

live("refuses to merge over edits in the main folder, or while that is on another branch", () =>
  Effect.gen(function* () {
    const { dir, git, start } = yield* conversing
    const { turns } = yield* start()
    const id = yield* turns.start(`Ship it now\n${commits("a.txt", "mine")}`, build)
    yield* reach(turns, id, stands("ready"))
    const first = git(dir, "rev-parse", "main")
    yield* Effect.promise(() => writeFile(join(dir, "a.txt"), "my own edit\n"))
    expect((yield* Effect.flip(press(turns, id))).message).toContain("The main folder has edits in the way")
    expect(yield* text(dir, "a.txt")).toBe("my own edit\n")
    // It is still ready, and the page can say why nothing happened.
    expect((yield* reach(turns, id, stands("ready"))).conversation?.refused).toContain("edits in the way")
    git(dir, "checkout", "-q", "a.txt")
    git(dir, "switch", "-qc", "elsewhere")
    expect((yield* Effect.flip(press(turns, id))).message).toContain("isn't on main")
    expect(git(dir, "rev-parse", "main")).toBe(first)
    git(dir, "switch", "-q", "main")
    // An edit in another file is no obstacle, and stays.
    yield* Effect.promise(() => writeFile(join(dir, "notes.txt"), "mine\n"))
    yield* press(turns, id)
    expect(git(dir, "status", "--porcelain")).toBe("?? notes.txt")
    expect(yield* text(dir, "a.txt")).toBe("mine\n")
  }))

live("commits the person's own changes while conversations work and merge, but not beside a turn in the main folder", () =>
  Effect.gen(function* () {
    const { dir, git, start, call, release } = yield* conversing
    const older = yield* start(false)
    const old = yield* older.turns.start("Begun before", build)
    yield* reach(older.turns, old, rests)
    yield* older.shutdown
    const { turns } = yield* start()
    const tree = yield* makeWorkingTree({ cwd: dir })
    const ids = yield* Effect.forEach(["one", "two", "three"], (name) => turns.start(`Ship number ${name}\n${commits(name + ".txt")}`, build))
    for (const id of ids) yield* reach(turns, id, stands("ready"))
    yield* turns.start("Works on and on\nHOLD", build)
    const leading = yield* call("Works on and on")
    yield* turns.create(leading.token, { title: "Builder", job: "builder", brief: "Builds on and on\nHOLD" })
    yield* call("Builds on and on")
    const mine = (name: string) => Effect.gen(function* () {
      yield* Effect.promise(() => writeFile(join(dir, name), "mine\n"))
      return yield* turns.whileIdle(tree.commit(name))
    })
    expect(Option.isSome(yield* mine("own.txt"))).toBe(true)
    // A merge only moves main between two commits of the person, never during one.
    yield* Effect.promise(() => writeFile(join(dir, ".git/hooks/pre-commit"), "#!/bin/sh\ncase $PWD in */worktrees/*) ;; *) sleep 0.3;; esac\n", { mode: 0o755 }))
    for (const [nth, id] of ids.entries()) {
      yield* Effect.all([press(turns, id), mine(`own-${nth}.txt`)], { concurrency: 2, discard: true })
      yield* reach(turns, id, landed)
    }
    expect(git(dir, "status", "--porcelain")).toBe("")
    expect(git(dir, "ls-files").split("\n")).toEqual([".gitignore", "a.txt", "one.txt", "own-0.txt", "own-1.txt", "own-2.txt", "own.txt", "three.txt", "two.txt"])
    expect(git(dir, "log", "--no-merges", "--format=%s", "main").split("\n").filter((name) => name.startsWith("own"))).toHaveLength(4)

    // A thread from before the switch works in the main folder itself.
    yield* turns.reply(old, "Edits right here\nHOLD", build)
    const editing = yield* call("Edits right here")
    expect(Option.isNone(yield* mine("later.txt"))).toBe(true)
    yield* release(editing)
    yield* reach(turns, old, rests)
    expect(Option.isSome(yield* mine("later.txt"))).toBe(true)
  }))

live("says that a conversation is being merged from the press until it is on main, and nothing else", () =>
  Effect.gen(function* () {
    const { start } = yield* conversing
    const { turns } = yield* start()
    const ids = yield* Effect.forEach(["one", "two", "three"], (name) => turns.start(`Ship number ${name}\n${commits(name + ".txt")}`, build))
    for (const id of ids) yield* reach(turns, id, stands("ready"))
    // Everything a page could show meanwhile, read as often as possible.
    const seen = yield* Effect.forEach(ids, (id) => Effect.gen(function* () {
      const states: Array<string> = []
      yield* Effect.suspend(() => Option.getOrThrow(turns.get(id))).pipe(
        Effect.tap(({ conversation }) => Effect.sync(() => { if (states.at(-1) !== conversation!.state) states.push(conversation!.state) })),
        Effect.tap(() => Effect.yieldNow),
        Effect.repeat({ until: stands("merged") }), Effect.timeout("90 seconds"))
      return states
    }).pipe(Effect.forkChild({ startImmediately: true })))
    yield* Effect.forEach(ids, (id) => press(turns, id), { concurrency: "unbounded" })
    for (const each of seen) expect(yield* Fiber.join(each)).toEqual(["ready", "merging", "merged"])
  }), 180_000)

live("merges many conversations one after the other, each checked once against the main it goes into", () =>
  Effect.gen(function* () {
    const { dir, git, start, ran, gate } = yield* conversing
    const { turns } = yield* start()
    const names = ["one", "two", "three", "four", "five", "six"]
    const ids = yield* Effect.forEach(names, (name) => turns.start(`Ship number ${name}\n${commits(name + ".txt")}`, build))
    for (const id of ids) yield* reach(turns, id, stands("ready"))
    const first = git(dir, "rev-parse", "main")
    const before = (yield* ran).length
    // The checks of the second one hold the others up.
    yield* Effect.promise(() => writeFile(gate, ""))
    yield* Effect.forEach(ids, (id) => press(turns, id), { concurrency: "unbounded" })
    const states = Effect.map(Effect.forEach(ids, (id) => Option.getOrThrow(turns.get(id))), (all) => all.map(({ conversation }) => `${conversation!.state} ${conversation!.why ?? ""}`.trim()).sort())
    const waits = "merging It waits until another conversation is merged."
    yield* states.pipe(Effect.delay("20 millis"), Effect.repeat({ until: (now) => now[0] === "merged" }), Effect.timeout("30 seconds"))
    yield* Effect.sleep("300 millis")
    expect(yield* states).toEqual(["merged", "merging", waits, waits, waits, waits])
    // One that waits lets go for a new message.
    const all = yield* Effect.forEach(ids, (id) => Effect.map(Option.getOrThrow(turns.get(id)), ({ conversation }) => [id, conversation?.why] as const))
    const last = all.findLast(([, why]) => why !== undefined)![0]
    yield* turns.reply(last, "Wait a moment", build)
    yield* Effect.promise(() => rm(gate))
    for (const id of ids) if (id !== last) yield* reach(turns, id, landed)
    const { conversation: back } = yield* reach(turns, last, stands("ready"))
    expect(back?.merges).toEqual([])
    expect(git(dir, "log", "--first-parent", "--format=%s", first + "..main").split("\n")).toHaveLength(5)
    // The first went into the main it was checked with, and the last has nothing new.
    expect((yield* ran).slice(before)).toBe("types\ntests\n".repeat(4))
    yield* press(turns, last)
    yield* reach(turns, last, landed)
    expect(git(dir, "log", "--merges", "--first-parent", "--format=%P", first + "..main").split("\n")).toHaveLength(6)
  }), 180_000)

live("closes the tabs of what is over, and never one that has something to merge", () =>
  Effect.gen(function* () {
    const { dir, git, start, call, release } = yield* conversing
    const before = yield* start()
    const lead = yield* before.turns.start("Begun before", build)
    yield* reach(before.turns, lead, stands("unchanged"))
    yield* before.shutdown
    const helper = yield* older(dir, lead, "begun-before", "Builder")
    const { turns, worktrees } = yield* start()
    yield* turns.reply(lead, "Lead it all\nHOLD", build)
    const id = yield* turns.start(`Ship it now\n${commits("a.txt", "mine")}`, build)
    const talk = yield* turns.start("Only a question", build)
    const closed = Effect.forEach([id, talk], (thread) => Effect.map(Option.getOrThrow(turns.get(thread)), ({ closed }) => closed === true))
    const { conversation: ready } = yield* reach(turns, id, stands("ready"))
    yield* reach(turns, talk, stands("unchanged"))
    // The page can have been drawn before the first had work, so it asks for both.
    yield* turns.closeTabs([id, talk], "over")
    expect(yield* closed).toEqual([false, true])
    yield* press(turns, id)
    yield* reach(turns, id, landed)
    // Someone commits there by hand, and nothing has told the server yet.
    const cwd = worktrees.path(id)
    git(cwd, "commit", "-q", "--allow-empty", "-m", "by hand")
    yield* turns.closeTabs([id, talk], "over")
    expect(yield* closed).toEqual([false, true])
    git(cwd, "reset", "-q", "--hard", "HEAD~1")
    yield* turns.closeTabs([id, talk], "over")
    expect(yield* closed).toEqual([true, true])
    // It says no more than that: the merge is still there, and so is the conversation.
    expect((yield* Option.getOrThrow(turns.get(id))).conversation).toMatchObject({ state: "merged", merges: [{ on: true }] })
    // The files of a helper with a worktree of its own, from before, are nowhere else when they aren't committed.
    const leading = yield* call("Lead it all")
    yield* turns.message(leading.token, helper, "SH echo x > left.txt")
    yield* reach(turns, helper, ({ turns, state }) => turns === 2 && state !== "running")
    yield* release(leading)
    yield* reach(turns, lead, stands("unchanged"))
    const over = Effect.andThen(turns.closeTabs([lead], "over"), Effect.map(Option.getOrThrow(turns.get(lead)), ({ closed }) => closed === true))
    expect(yield* over).toBe(false)
    yield* Effect.promise(() => rm(join(worktrees.path(helper), "left.txt")))
    expect(yield* over).toBe(true)
    yield* turns.reply(id, commits("b.txt"), build)
    const { conversation: again } = yield* reach(turns, id, stands("ready"))
    expect(again?.head).not.toBe(ready?.head)
    expect(yield* closed).toEqual([false, true])
  }))

live("takes in the work that waited for the commander's edits once those are committed", () =>
  Effect.gen(function* () {
    const { dir, git, start, call, release } = yield* conversing
    const before = yield* start()
    const id = yield* before.turns.start("Begun before", build)
    yield* reach(before.turns, id, stands("unchanged"))
    yield* before.shutdown
    const builder = yield* older(dir, id, "begun-before", "Builder")
    const { turns } = yield* start()
    yield* turns.reply(id, "Lead it all\nSH echo mine > a.txt\nHOLD", build)
    const leading = yield* call("Lead it all")
    yield* turns.message(leading.token, builder, `SH echo theirs > b.txt && echo two >> a.txt && git add -A && git commit -qm both`)
    yield* reach(turns, builder, ({ turns, state }) => turns === 2 && state !== "running")
    yield* turns.refresh(() => 1)
    expect((yield* Option.getOrThrow(turns.get(id))).conversation).toMatchObject({ state: "working", left: [builder] })
    git(leading.cwd, "checkout", "-q", "a.txt")
    yield* release(leading)
    yield* reach(turns, id, stands("ready"))
    expect(yield* Option.getOrThrow(turns.get(builder))).toMatchObject({ worktree: { state: "merged" } })
    expect((yield* Option.getOrThrow(turns.get(id))).conversation?.left).toEqual([])
    yield* press(turns, id)
    expect(yield* text(dir, "a.txt")).toBe("one\ntwo\n")
  }))

live("ends the checks for a new message or a stop, and checks again after that", () =>
  Effect.gen(function* () {
    const { start, gate } = yield* conversing
    const { turns } = yield* start()
    yield* Effect.promise(() => writeFile(gate, ""))
    const id = yield* turns.start(`Ship it now\n${commits("a.txt", "mine")}`, build)
    yield* reach(turns, id, stands("checking"))
    yield* turns.reply(id, commits("b.txt"), build)
    yield* reach(turns, id, ({ turns, conversation }) => turns === 2 && conversation?.state === "checking")
    yield* turns.stop(id)
    expect((yield* reach(turns, id, stands("held"))).conversation?.why).toBe("It was stopped.")
    yield* Effect.promise(() => rm(gate))
    yield* Effect.sleep("200 millis")
    expect((yield* Option.getOrThrow(turns.get(id))).conversation?.state).toBe("held")
    yield* turns.reply(id, "Go on", build)
    yield* reach(turns, id, stands("ready"))
    // Put away, it stays as it is until the person takes it back or writes to it.
    yield* turns.putAway(id, true)
    expect((yield* Option.getOrThrow(turns.get(id))).conversation).toMatchObject({ state: "ready", away: true })
    yield* turns.putAway(id, false)
    expect((yield* Option.getOrThrow(turns.get(id))).conversation?.away).toBeUndefined()
  }))

live("ends a merge in one state, wherever a restart cut it", () =>
  Effect.gen(function* () {
    const { dir, git, write, start, gate } = yield* conversing
    const log = (id: string, event: object) => Effect.promise(() => appendFile(join(dir, ".adeptus-code/threads", id + ".jsonl"), JSON.stringify({ at: 1, event }) + "\n"))
    // During the checks of a crew that is done.
    yield* Effect.promise(() => writeFile(gate, ""))
    const one = yield* start()
    const id = yield* one.turns.start(`Ship it now\n${commits("a.txt", "mine")}`, build)
    yield* reach(one.turns, id, stands("checking"))
    yield* one.shutdown
    yield* Effect.promise(() => rm(gate))
    const two = yield* start()
    const { conversation: ready } = yield* reach(two.turns, id, stands("ready"))

    // During the checks after the person's click.
    yield* Effect.promise(() => write(dir, "c.txt", "c\n"))
    yield* Effect.promise(() => writeFile(gate, ""))
    yield* two.turns.merge(id, ready!.head!)
    yield* reach(two.turns, id, stands("merging"))
    yield* two.shutdown
    yield* Effect.promise(() => rm(gate))
    const three = yield* start()
    const { conversation: merged } = yield* reach(three.turns, id, stands("merged"))
    expect(git(dir, "rev-parse", "main")).toBe(merged!.merges[0]!.commit)

    // Between its two last steps: the log says that it started, and main has moved or hasn't.
    const next = Effect.fnUntraced(function* (turns: Turns, file: string) {
      yield* turns.reply(id, commits(file), build)
      return (yield* reach(turns, id, stands("ready"))).conversation!
    })
    const prepared = Effect.fnUntraced(function* (head: string) {
      const main = git(dir, "rev-parse", "main")
      const { commit } = yield* three.worktrees.conversations.prepare("Ship it", { head, main })
      yield* log(id, { _tag: "merge", state: "started", head, main, commit })
      return commit
    })
    const { head: second } = yield* next(three.turns, "d.txt")
    yield* three.shutdown
    const moved = yield* prepared(second!)
    git(dir, "merge", "-q", "--ff-only", moved)
    const four = yield* start()
    expect((yield* reach(four.turns, id, landed)).conversation?.merges.at(-1)).toMatchObject({ commit: moved, on: true })
    const { head: third } = yield* next(four.turns, "e.txt")
    yield* four.shutdown
    const waiting = yield* prepared(third!)
    // Git was cut short too, after it wrote the files.
    git(dir, "read-tree", "-m", "-u", "HEAD", waiting)
    const five = yield* start()
    expect((yield* reach(five.turns, id, landed)).conversation?.merges.at(-1)).toMatchObject({ commit: waiting, on: true })
    expect(git(dir, "rev-parse", "main")).toBe(waiting)
    expect(git(dir, "status", "--porcelain")).toBe("")

    // Main has gone elsewhere since, so what was prepared isn't merged, and the person can press again.
    const { head: fourth } = yield* next(five.turns, "f.txt")
    yield* five.shutdown
    yield* prepared(fourth!)
    yield* Effect.promise(() => write(dir, "g.txt", "g\n"))
    const six = yield* start()
    yield* six.turns.refresh(() => 0)
    expect((yield* reach(six.turns, id, stands("ready"))).conversation?.refused).toContain("restarted before it was merged")
    yield* press(six.turns, id)
    yield* reach(six.turns, id, stands("merged"))
    expect(yield* text(dir, "f.txt")).toBe("f.txt\n")
    yield* six.shutdown
    // A restart after it changes nothing.
    const last = git(dir, "rev-parse", "main")
    const seven = yield* start()
    yield* seven.turns.refresh(() => 0)
    expect((yield* reach(seven.turns, id, landed)).conversation?.merges.at(-1)).toMatchObject({ commit: last, on: true })
    yield* seven.shutdown
  }))

live("merges a conversation once when new services start while the old ones are about to", () =>
  Effect.gen(function* () {
    const { dir, git, write, start, gate } = yield* conversing
    const one = yield* start()
    const id = yield* one.turns.start(`Ship it now\n${commits("a.txt", "mine")}`, build)
    yield* reach(one.turns, id, stands("ready"))
    // The name that the person gives it is the title on main.
    yield* one.turns.rename(id, "Ship the first file")
    yield* Effect.promise(() => write(dir, "c.txt", "c\n"))
    const main = git(dir, "rev-parse", "main")
    yield* Effect.promise(() => writeFile(gate, ""))
    yield* press(one.turns, id)
    yield* reach(one.turns, id, stands("merging"))
    yield* Effect.sync(() => git(dir, "merge-base", main, "ship-it-now")).pipe(Effect.delay("20 millis"), Effect.repeat({ until: (base) => base === main }), Effect.timeout("30 seconds"))
    yield* Effect.sleep("500 millis")
    // Git takes its time once the checks have passed, when the merge can't be interrupted any more.
    const [slow, asked] = [join(dir, ".adeptus-code", "slow"), join(dir, ".adeptus-code", "asked")]
    yield* Effect.promise(() => writeFile(slow, `#!/bin/sh\ntouch '${asked}'\nsleep 0.5\nexit 1\n`, { mode: 0o755 }))
    git(dir, "config", "core.fsmonitor", slow)
    yield* Effect.promise(() => rm(gate))
    yield* Effect.sync(() => existsSync(asked)).pipe(Effect.delay("5 millis"), Effect.repeat({ until: (there) => there }), Effect.timeout("30 seconds"))
    // As a dev server does after an edit of a server file.
    const log = text(join(dir, ".adeptus-code/threads"), id + ".jsonl")
    const [, [two, before]] = yield* Effect.all([one.shutdown, Effect.zipWith(start(), log, (two, before) => [two, before] as const)], { concurrency: 2 })
    git(dir, "config", "--unset", "core.fsmonitor")
    // They begin with all that the old ones wrote.
    expect(before).toContain('"state":"done"')
    yield* reach(two.turns, id, landed)
    yield* Effect.sleep("1 second")
    expect(git(dir, "log", "--first-parent", "--format=%s", main + "..main")).toBe("Ship the first file")
    yield* two.shutdown
    const last = yield* start()
    expect((yield* reach(last.turns, id, landed)).conversation?.merges).toHaveLength(1)
    yield* last.shutdown
  }))

live("merges only into the branch that a conversation began from, whatever its agent renames", () =>
  Effect.gen(function* () {
    const { dir, git, start } = yield* conversing
    const { turns } = yield* start()
    const first = git(dir, "rev-parse", "main")
    const id = yield* turns.start(`Ship it now\n${commits("a.txt", "mine")}\nSH git branch -m another`, build)
    git(dir, "switch", "-qc", "elsewhere")
    // Its commander is told, and its next turn puts it back on its branch.
    const { conversation: ready } = yield* reach(turns, id, stands("ready"))
    expect(ready).toMatchObject({ branch: "ship-it-now", target: "main" })
    expect((yield* Effect.flip(press(turns, id))).message).toContain("isn't on main")
    expect(git(dir, "rev-parse", "main", "elsewhere").split("\n")).toEqual([first, first])
    git(dir, "switch", "-q", "main")
    yield* press(turns, id)
    expect(git(dir, "show", "main:a.txt")).toBe("mine")
    expect(git(dir, "rev-parse", "elsewhere")).toBe(first)
  }))

live("goes on after it was killed while it brought main into a conversation, and leaves an agent's merge alone", () =>
  Effect.gen(function* () {
    const { dir, git, write, start } = yield* conversing
    const one = yield* start()
    const [id, own] = [yield* one.turns.start(`Ship it now\n${commits("b.txt")}`, build), yield* one.turns.start(`Its own merge\n${commits("c.txt")}`, build)]
    const { conversation: ready } = yield* reach(one.turns, id, stands("ready"))
    const { conversation: other } = yield* reach(one.turns, own, stands("ready"))
    const [cwd, theirs] = [one.worktrees.path(id), one.worktrees.path(own)]
    yield* one.shutdown
    yield* Effect.promise(() => write(dir, "d.txt", "d\n"))
    const main = git(dir, "rev-parse", "main")
    // The person had pressed Merge. Git was ended before its commit, and the server with it.
    for (const [thread, head] of [[id, ready!.head], [own, other!.head]])
      yield* Effect.promise(() => appendFile(join(dir, ".adeptus-code/threads", thread + ".jsonl"), JSON.stringify({ at: 1, event: { _tag: "merge", state: "asked", head, main } }) + "\n"))
    for (const at of [cwd, theirs]) git(at, "merge", "-q", "--no-commit", "main")
    yield* Effect.promise(() => writeFile(git(cwd, "rev-parse", "--path-format=absolute", "--git-path", "adeptus-code-merging"), `${ready!.head} ${main}`))
    const two = yield* start()
    const { conversation: merged } = yield* reach(two.turns, id, landed)
    expect(git(dir, "rev-parse", "main")).toBe(merged!.merges[0]!.commit)
    expect(git(dir, "ls-files")).toBe(".gitignore\na.txt\nb.txt\nd.txt")
    yield* reach(two.turns, own, ({ conversation }) => conversation?.state === "held" && conversation.why?.includes("a merge that isn't finished") === true)
    expect(git(theirs, "rev-parse", "MERGE_HEAD")).toBe(main)
    yield* two.shutdown
  }))

live("never says that a conversation is over while that isn't sure", () =>
  Effect.gen(function* () {
    const { dir, git, start, call, release } = yield* conversing
    const before = yield* start()
    const id = yield* before.turns.start("Begun before", build)
    yield* reach(before.turns, id, stands("unchanged"))
    yield* before.shutdown
    const builder = { id: yield* older(dir, id, "begun-before", "Builder") }
    const { turns } = yield* start()
    yield* turns.reply(id, "Lead it all\nHOLD", build)
    const leading = yield* call("Lead it all")
    yield* turns.message(leading.token, builder.id, commits("broken"))
    expect(yield* reach(turns, builder.id, ({ turns, state }) => turns === 2 && state !== "running")).toMatchObject({ worktree: { state: "held" } })
    yield* release(leading)
    // The commander itself has no commits.
    const { conversation: held } = yield* reach(turns, id, stands("held"))
    expect(held).toMatchObject({ ahead: 0, left: [builder.id], why: expect.stringContaining(branchOf(builder.id)) })
    yield* turns.remove(builder.id)
    yield* turns.refresh(() => 1)
    expect((yield* reach(turns, id, ({ conversation }) => conversation?.state !== "working")).conversation).toMatchObject({ state: "held", left: [builder.id] })
    git(dir, "branch", "-qD", branchOf(builder.id))
    yield* turns.refresh(() => 2)
    yield* reach(turns, id, stands("unchanged"))

    // Right after a turn, git hasn't been asked again yet.
    const { turns: asked } = yield* Option.getOrThrow(turns.get(id))
    yield* turns.reply(id, commits("a.txt", "mine"), build)
    const seen = new Set<string>()
    yield* Effect.suspend(() => Option.getOrThrow(turns.get(id))).pipe(
      Effect.tap((thread) => Effect.sync(() => { if (thread.turns > asked && rests(thread)) seen.add(thread.conversation!.state) })),
      Effect.delay("1 millis"), Effect.repeat({ until: stands("ready") }), Effect.timeout("90 seconds"))
    expect([...seen]).not.toContain("unchanged")

    yield* press(turns, id)
    yield* reach(turns, id, landed)
    git(dir, "branch", "-m", "main", "trunk")
    yield* turns.refresh(() => 3)
    const { conversation: lost } = yield* reach(turns, id, stands("held"))
    expect(lost?.why).toContain("main, isn't there any more")
    expect((yield* Effect.flip(press(turns, id))).message).toContain("main, isn't there any more")
  }))

live("tells pages of an edit in a conversation's worktree only when it changes what they show", () =>
  Effect.gen(function* () {
    const { git, start } = yield* conversing
    const { turns, worktrees } = yield* start()
    const id = yield* turns.start(commits("a.txt", "mine"), build)
    yield* reach(turns, id, stands("ready"))
    // Put away, a commit by hand is not checked, so it stays held.
    yield* turns.putAway(id, true)
    const cwd = worktrees.path(id)
    let edits = 100
    const edited = Effect.suspend(() => turns.refresh(() => ++edits))
    git(cwd, "commit", "-q", "--allow-empty", "-m", "By hand")
    yield* edited
    yield* reach(turns, id, stands("held"))
    yield* Effect.sleep("300 millis")

    const quiet = yield* turns.version
    for (let i = 0; i < 5; i++) yield* edited
    expect(yield* turns.version).toBe(quiet)

    // A page that reads while git is asked is told that it works, so it has to hear that this is over.
    const asking = yield* Effect.forkChild(edited)
    yield* Effect.suspend(() => Option.getOrThrow(turns.get(id))).pipe(Effect.delay("1 millis"), Effect.repeat({ until: stands("working") }), Effect.timeout("10 seconds"))
    const told = yield* turns.version
    yield* Fiber.join(asking)
    expect(yield* turns.version).toBeGreaterThan(told)
    expect((yield* Option.getOrThrow(turns.get(id))).conversation?.state).toBe("held")

    // The first edit makes it unclean, which shows.
    yield* Effect.promise(() => writeFile(join(cwd, "b.txt"), "new\n"))
    const clean = yield* turns.version
    yield* edited
    expect(yield* turns.version).toBeGreaterThan(clean)
    expect((yield* Option.getOrThrow(turns.get(id))).conversation).toMatchObject({ clean: false, added: 2 })
    // More lines only change the counts, which the caller hears instead of every page.
    yield* Effect.promise(() => writeFile(join(cwd, "b.txt"), "new\nnewer\n"))
    const counted = yield* turns.version
    expect(yield* edited).toBe(true)
    expect(yield* turns.version).toBe(counted)
    expect((yield* Option.getOrThrow(turns.get(id))).conversation?.added).toBe(3)
    expect(yield* edited).toBe(false)
  }))

live("goes straight from working to checking, and back to working while its commander is told", () =>
  Effect.gen(function* () {
    const { start, git, write, dir, call } = yield* conversing
    const { turns, worktrees } = yield* start()
    /** All that the page could show until then, each time that anything changed. */
    const follow = (id: string) => Effect.gen(function* () {
      const seen: Array<string> = []
      yield* Effect.gen(function* () {
        const { conversation } = yield* Option.getOrThrow(turns.get(id))
        const now = `${conversation!.state} ${conversation!.state === "held" ? conversation!.why : ""}`.trim()
        if (seen.at(-1) !== now) seen.push(now)
        yield* Effect.yieldNow
      }).pipe(Effect.forever, Effect.forkScoped)
      return seen
    })
    /** Waits until `follow` has seen it too: `reach` looks by itself, and can be first. */
    const noted = (seen: ReadonlyArray<string>, state: string) => Effect.sync(() => seen.at(-1)?.startsWith(state) === true).pipe(
      Effect.delay("5 millis"), Effect.repeat({ until: (there) => there }), Effect.timeout("30 seconds"))
    const id = yield* turns.start(`Ship it now\n${commits("a.txt", "mine")}`, build)
    const seen = yield* follow(id)
    yield* reach(turns, id, stands("ready"))
    yield* noted(seen, "ready")
    expect(seen).toEqual(["working", "checking", "ready"])
    // Also after its first, when git last said something else.
    seen.length = 0
    yield* turns.reply(id, commits("b.txt"), build)
    yield* reach(turns, id, ({ conversation }) => conversation?.state === "ready" && conversation.ahead === 2)
    expect(seen.filter((state) => state !== "ready")).toEqual(["working", "checking"])
    // And after a commit by hand.
    seen.length = 0
    git(worktrees.path(id), "commit", "-q", "--allow-empty", "-m", "by hand")
    yield* turns.refresh(() => 1)
    yield* reach(turns, id, ({ conversation }) => conversation?.state === "ready" && conversation.ahead === 3)
    expect(seen.filter((state) => state.startsWith("held"))).toEqual([])

    // A conflict that the commander doesn't mend is held back only after the third try.
    const other = yield* turns.start(`Change it all\n${commits("c.txt", "mine")}\nHOLD`, build)
    const leading = yield* call("Change it all")
    yield* Effect.promise(() => write(dir, "c.txt", "theirs\n"))
    const tries = yield* follow(other)
    yield* Effect.promise(() => writeFile(join(dir, ".adeptus-code", "calls" + leading.token), ""))
    yield* reach(turns, other, ({ conversation }) => conversation?.state === "held" && conversation.tries === 3)
    yield* Effect.sleep("300 millis")
    expect(tries.map((state) => state.split(" ")[0])).toEqual(["working", "checking", "working", "checking", "working", "checking", "held"])
    // One that leaves edits says so once, when that is certain.
    const left = yield* turns.start("Leave it\nSH echo x > d.txt", build)
    const edits = yield* follow(left)
    yield* reach(turns, left, ({ conversation }) => conversation?.state === "held" && conversation.tries === 3)
    yield* noted(edits, "held")
    expect(edits.filter((state) => state.startsWith("held")).every((state) => state.includes("aren't committed"))).toBe(true)
    expect(edits.findIndex((state) => state.startsWith("held"))).toBe(edits.length - 1)
  }))

/** Puts a git before the real one that fails while the file it answers with has a pattern for its arguments. */
const failingGit = Effect.gen(function* () {
  const { dir } = yield* repository
  const [bin, fails] = [join(dir, "logs-bin"), join(dir, "logs-fails")]
  const real = join(execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim(), "git")
  yield* Effect.promise(async () => {
    await mkdir(bin)
    await writeFile(join(bin, "git"), `#!/bin/sh
if [ "$1" = --exec-path ] && [ $# = 1 ]; then echo '${bin}'; exit; fi
if [ -s '${fails}' ] && echo "$*" | grep -Eq "$(cat '${fails}')"; then echo "fatal: out of order" >&2; exit 128; fi
exec '${real}' "$@"
`, { mode: 0o755 })
  })
  const before = process.env.PATH
  yield* Effect.addFinalizer(() => Effect.sync(() => { process.env.PATH = before }))
  process.env.PATH = bin + ":" + before
  return (pattern: string) => Effect.promise(() => writeFile(fails, pattern))
})

live("tells pages of line counts that changed while git gave no answer", () =>
  Effect.gen(function* () {
    const fail = yield* failingGit
    const { start } = yield* conversing
    const { turns, worktrees } = yield* start()
    const id = yield* turns.start(commits("a.txt", "mine"), build)
    yield* reach(turns, id, stands("ready"))
    yield* turns.putAway(id, true)
    const write = (text: string) => Effect.promise(() => writeFile(join(worktrees.path(id), "b.txt"), text))
    yield* write("new\n")
    yield* turns.refresh(() => 101)
    yield* fail("for-each-ref")
    yield* write("new\nnewer\n")
    yield* turns.refresh(() => 102)
    const told = yield* turns.version
    yield* fail("")
    // The server asks again by itself, and nothing else changes.
    yield* Effect.suspend(() => turns.version).pipe(Effect.delay("20 millis"), Effect.repeat({ until: (now) => now > told }), Effect.timeout("10 seconds"))
    expect((yield* Option.getOrThrow(turns.get(id))).conversation?.added).toBe(3)
  }))

live("keeps nothing that a failed git says, and asks it again", () =>
  Effect.gen(function* () {
    const fail = yield* failingGit
    const { start, call, release, received } = yield* conversing
    const { turns } = yield* start()
    const ids: Array<string> = []
    for (const [nth, pattern] of ["for-each-ref", "config --get-regexp", "status --porcelain=v2", "worktree list"].entries()) {
      const id = yield* turns.start(`Ship number ${nth}\n${commits(`f${nth}.txt`)}\nHOLD`, build)
      const leading = yield* call(`Ship number ${nth}`)
      const seen = new Set<string>()
      yield* Effect.gen(function* () {
        const { conversation } = yield* Option.getOrThrow(turns.get(id))
        seen.add(conversation!.state + " " + (conversation!.why ?? ""))
      }).pipe(Effect.andThen(Effect.sleep("5 millis")), Effect.forever, Effect.forkScoped)
      yield* fail(pattern)
      yield* release(leading)
      yield* Effect.sleep("2 seconds")
      expect((yield* Option.getOrThrow(turns.get(id))).conversation?.state).toBe("working")
      yield* fail("")
      // Nothing changes there that would have it asked again.
      yield* reach(turns, id, stands("ready")).pipe(Effect.timeout("20 seconds"))
      expect([...seen].filter((state) => state.startsWith("held"))).toEqual([])
      ids.push(id)
    }
    // It fails when only files changed, too, and while the person merges or closes.
    yield* fail("for-each-ref|config --get-regexp")
    yield* turns.refresh(() => 1)
    expect((yield* Effect.flip(press(turns, ids[0]!))).message).toContain("Git gives no answer now")
    yield* turns.closeTabs([ids[0]!], "over")
    expect((yield* Option.getOrThrow(turns.get(ids[0]!))).closed).not.toBe(true)
    // After a while it says so, and still asks.
    const { conversation: held } = yield* reach(turns, ids[0]!, stands("held")).pipe(Effect.timeout("40 seconds"))
    expect(held?.why).toBe("Git gives no answer. The server asks it again by itself. It said: fatal: out of order")
    yield* fail("")
    yield* reach(turns, ids[0]!, stands("ready")).pipe(Effect.timeout("40 seconds"))
    yield* press(turns, ids[0]!)
    yield* reach(turns, ids[0]!, landed)
    // A commander that left edits as git failed still hears of them.
    const left = yield* turns.start("Leave it\nSH echo x > d.txt\nHOLD", build)
    const leading = yield* call("Leave it")
    yield* fail("for-each-ref")
    yield* release(leading)
    yield* Effect.sleep("1500 millis")
    yield* fail("")
    yield* reach(turns, left, ({ conversation }) => conversation?.state === "held" && conversation.tries === 3)
    expect((yield* received).filter(({ prompt }) => prompt.includes("aren't committed. Commit them")).length).toBeGreaterThan(0)
  }), 180_000)

live("says whose work a conversation leaves out, also after its merge, until that is settled", () =>
  Effect.gen(function* () {
    const { dir, git, start, call, release } = yield* conversing
    const before = yield* start()
    const begun = yield* Effect.forEach(["Ship one", "Ship two", "Ship three"], (name) => Effect.map(before.turns.start(name, build), (id) => ({ name, id })))
    for (const { id } of begun) yield* reach(before.turns, id, stands("unchanged"))
    yield* before.shutdown
    const helpers = yield* Effect.forEach(begun, ({ name, id }) => older(dir, id, branchName(name), "Builder of " + name))
    const { turns } = yield* start()
    const lead = Effect.fnUntraced(function* (name: string, own: string, brief: string) {
      const nth = begun.findIndex((one) => one.name === name)
      const [id, helper] = [begun[nth]!.id, helpers[nth]!]
      yield* turns.reply(id, `Go on with ${name}\n${own}\nHOLD`, build)
      const leading = yield* call("Go on with " + name)
      yield* turns.message(leading.token, helper, brief)
      yield* reach(turns, helper, ({ turns, state }) => turns === 2 && state !== "running")
      yield* release(leading)
      return { id, helper }
    })
    const strays = `${commits("h.txt")}\nSH git switch -q --detach\n${commits("h2.txt")}`
    const waits = (name: string, on: string) => `The work of ${name} isn't in this conversation. It is on ${on}.`
    let edits = 0
    const again = Effect.suspend(() => turns.refresh(() => ++edits))

    const one = yield* lead("Ship one", commits("k.txt"), strays)
    expect((yield* reach(turns, one.id, stands("ready"))).conversation?.left).toEqual([one.helper])
    const commit = yield* press(turns, one.id)
    const why = waits(`"Builder of Ship one"`, branchOf(one.helper))
    const { conversation: held } = yield* reach(turns, one.id, stands("held"))
    expect(held).toMatchObject({ ahead: 0, left: [one.helper], why: expect.stringContaining(why), merges: [{ commit, on: true }] })
    expect((yield* Effect.flip(press(turns, one.id))).message).toContain(why)
    expect(git(dir, "rev-parse", "main")).toBe(commit)
    // Deleted, it left two branches.
    yield* turns.remove(one.helper)
    yield* reach(turns, one.id, ({ conversation }) => conversation?.state === "held" && conversation.why?.includes("a deleted helper") === true)
    yield* turns.putAway(one.id, true)
    expect((yield* Option.getOrThrow(turns.get(one.id))).conversation).toMatchObject({ away: true, state: "held" })
    yield* turns.putAway(one.id, false)
    // By hand, with nothing else changed that the server is told of.
    for (const name of git(dir, "branch", "--list", branchOf(one.helper) + "*", "--format=%(refname:short)").split("\n")) git(dir, "branch", "-qD", name)
    yield* Effect.suspend(() => turns.refresh(() => edits))
    yield* reach(turns, one.id, stands("merged"))

    // A helper that gave its branch another name. After the merge its work is still named, also once it is deleted.
    const three = yield* lead("Ship three", commits("t.txt"), `${commits("n.txt")}\nSH git branch -m other-name\n${commits("n2.txt")}`)
    yield* reach(turns, three.id, ({ conversation }) => conversation?.state === "ready" && conversation.left.length === 1)
    yield* press(turns, three.id)
    expect((yield* reach(turns, three.id, stands("held"))).conversation?.why).toContain(waits(`"Builder of Ship three"`, "other-name"))
    yield* turns.remove(three.helper)
    expect((yield* reach(turns, three.id, ({ conversation }) => conversation?.state === "held" && conversation.why?.includes("a deleted helper") === true)).conversation?.why)
      .toContain(waits("a deleted helper", branchOf(three.helper)))
    expect(git(dir, "show", branchOf(three.helper) + ":n2.txt")).toBe("n2.txt")
    // Once its work is in, it is over.
    yield* turns.reply(three.id, `SH git merge -q ${branchOf(three.helper)}\nTake it in`, build)
    yield* reach(turns, three.id, stands("ready"))
    yield* press(turns, three.id)
    yield* reach(turns, three.id, landed)

    // One that never merged, whose helper committed only after it had left its branch.
    const two = yield* lead("Ship two", "", `SH git switch -q --detach\n${commits("only.txt")}`)
    const { conversation: never } = yield* reach(turns, two.id, stands("held"))
    expect(never).toMatchObject({ ahead: 0, left: [two.helper], merges: [], why: expect.stringContaining(waits(`"Builder of Ship two"`, branchOf(two.helper))) })
    // Its work gets in.
    yield* turns.reply(two.id, `SH git merge -q ${git(join(dir, ".adeptus-code/worktrees", two.helper), "rev-parse", "HEAD")}\nTake it`, build)
    expect((yield* reach(turns, two.id, stands("ready"))).conversation?.left).toEqual([])
    yield* press(turns, two.id)
    yield* reach(turns, two.id, stands("merged"))
    yield* again
    expect((yield* Option.getOrThrow(turns.get(two.id))).conversation?.state).toBe("merged")
  }))

live("records an older conversation by its thread when the server starts, before its branch is renamed", () =>
  Effect.gen(function* () {
    const { dir, git, start } = yield* conversing
    const one = yield* start()
    const id = yield* one.turns.start(`Ship it now\n${commits("a.txt", "mine")}`, build)
    yield* reach(one.turns, id, stands("ready"))
    yield* one.turns.putAway(id, true)
    yield* one.shutdown
    git(dir, "config", "--remove-section", "adeptus-code." + id)
    const two = yield* start()
    yield* Effect.sync(() => git(dir, "config", "--get-regexp", "^(adeptus-code|core\\.bare)")).pipe(Effect.delay("20 millis"), Effect.repeat({ until: (all) => all.includes(`adeptus-code.${id}.branch ship-it-now`) }), Effect.timeout("30 seconds"))
    git(one.worktrees.path(id), "branch", "-m", "another")
    expect(yield* two.worktrees.conversations.home(id, { lead: id, branch: "ship-it-now" })).toMatchObject({ target: "main" })
    yield* two.shutdown
  }))

live("starts and merges also when a tag has the name of a branch", () =>
  Effect.gen(function* () {
    const { dir, git, write, start, call, release } = yield* conversing
    git(dir, "tag", "main")
    git(dir, "tag", "ship-it-now")
    yield* Effect.promise(() => write(dir, "newer.txt", "newer\n"))
    const { turns, worktrees } = yield* start()
    const id = yield* turns.start(`Ship it now\n${commits("k.txt")}\nHOLD`, build)
    const leading = yield* call("Ship it now")
    const { branch } = (yield* Option.getOrThrow(turns.get(id))).conversation!
    git(dir, "tag", branch, "main")
    const helper = yield* turns.create(leading.token, { title: "Builder", job: "builder", brief: commits("h.txt") })
    expect(yield* reach(turns, helper.id, rests)).toMatchObject({ worktree: { state: "merged" } })
    yield* release(leading)
    yield* reach(turns, id, stands("ready"))
    yield* press(turns, id)
    expect(git(dir, "ls-tree", "--name-only", "refs/heads/main").split("\n")).toEqual([".gitignore", "a.txt", "h.txt", "k.txt", "newer.txt"])

    // The same for a builder of an old thread.
    const old = "99999999-old"
    const cwd = yield* worktrees.open(old)
    yield* Effect.promise(() => write(dir, "main2.txt", "2\n"))
    yield* Effect.promise(() => write(cwd, "old.txt", "old\n"))
    expect(yield* land(worktrees, old)).toMatchObject({ ok: true, commit: expect.any(String) })
    expect(git(cwd, "log", "-1", "--format=%s")).toBe(`Merge branch 'main' into ${branchOf(old)}`)
    yield* worktrees.remove(old)
    expect(git(dir, "branch", "--list", branchOf(old))).toBe("")
  }))

live("never merges a leftover helper into another conversation with the same name", () =>
  Effect.gen(function* () {
    const { dir, git, start, call, release } = yield* conversing
    const before = yield* start()
    const old = yield* before.turns.start("Fix it", build)
    yield* reach(before.turns, old, stands("unchanged"))
    yield* before.shutdown
    const builder = { id: yield* older(dir, old, "fix-it", "Builder") }
    const { turns } = yield* start()
    yield* turns.reply(old, "Lead it all\nHOLD", build)
    const leading = yield* call("Lead it all")
    yield* turns.message(leading.token, builder.id, commits("broken"))
    yield* reach(turns, builder.id, ({ turns, state }) => turns === 2 && state !== "running")
    yield* release(leading)
    yield* reach(turns, old, rests)
    yield* turns.remove(old)
    const fresh = yield* turns.start("Fix it", build)
    expect((yield* reach(turns, fresh, stands("unchanged"))).conversation?.branch).toBe("fix-it")
    const first = git(dir, "rev-parse", "fix-it")
    yield* turns.reply(builder.id, "SH git rm -q broken && echo b > b.txt && git add -A && git commit -qm mended", build)
    expect(yield* reach(turns, builder.id, (thread) => thread.turns === 3 && rests(thread))).toMatchObject({ worktree: { state: "held", detail: expect.stringContaining("was deleted") } })
    expect(git(dir, "rev-parse", "fix-it")).toBe(first)
    expect(git(dir, "show", branchOf(builder.id) + ":b.txt")).toBe("b")
  }))

live("checks again when the person merges what they mended by hand", () =>
  Effect.gen(function* () {
    const { dir, git, start, received } = yield* conversing
    const { turns, worktrees } = yield* start()
    const id = yield* turns.start(`Ship it now\n${commits("broken")}`, build)
    yield* reach(turns, id, ({ conversation }) => conversation?.state === "held" && conversation.tries === 3)
    const count = (yield* received).length
    // Not mended, it fails again, and costs no turn.
    expect(yield* press(turns, id)).toBe("")
    yield* reach(turns, id, ({ conversation }) => conversation?.state === "held")
    const cwd = worktrees.path(id)
    git(cwd, "mv", "broken", "whole")
    git(cwd, "commit", "-qm", "mended")
    yield* turns.refresh(() => 1)
    expect(yield* press(turns, id)).toBe("")
    yield* reach(turns, id, landed)
    expect(git(dir, "ls-files")).toBe(".gitignore\na.txt\nwhole")
    expect(yield* received).toHaveLength(count)
  }))

live("clears what an ended commit left before the next turn, and lists a merge once", () =>
  Effect.gen(function* () {
    const { dir, git, start } = yield* conversing
    const one = yield* start()
    const id = yield* one.turns.start(`Ship it now\n${commits("a.txt", "mine")}`, build)
    yield* reach(one.turns, id, stands("ready"))
    yield* press(one.turns, id)
    yield* reach(one.turns, id, landed)
    yield* one.shutdown
    const file = join(dir, ".adeptus-code/threads", id + ".jsonl")
    const done = (yield* text(dir, `.adeptus-code/threads/${id}.jsonl`)).split("\n").findLast((line) => line.includes(`"state":"done"`))
    yield* Effect.promise(() => appendFile(file, done + "\n"))
    const two = yield* start()
    expect((yield* reach(two.turns, id, landed)).conversation?.merges).toHaveLength(1)
    yield* Effect.promise(() => writeFile(git(two.worktrees.path(id), "rev-parse", "--path-format=absolute", "--git-path", "index.lock"), ""))
    yield* two.turns.reply(id, commits("b.txt"), build)
    yield* reach(two.turns, id, stands("ready"))
    yield* two.shutdown
  }))

live("says where each thread of a conversation works, and what its helpers merged into it", () =>
  Effect.gen(function* () {
    const { git, start, call } = yield* conversing
    const { turns } = yield* start(true, undefined, builtInJobs)
    const lead = yield* turns.start("Lead it\nHOLD", build)
    const { token, cwd } = yield* call("Lead it")
    const base = git(cwd, "rev-parse", "HEAD")
    const builder = yield* turns.create(token, { title: "Builder", job: "builder", brief: commits("a.txt") })
    const tester = yield* turns.create(token, { title: "Tester", job: "tester", brief: "Look" })
    const built = yield* reach(turns, builder.id, rests)
    expect(built.apart).toBeUndefined()
    expect(built.shares).toBe(lead)
    const looked = yield* reach(turns, tester.id, rests)
    expect(looked.apart).toBeUndefined()
    expect(looked.shares).toBe(lead)
    const leading = yield* Option.getOrThrow(turns.get(lead))
    expect(leading.apart).toBe(true)
    expect(leading.shares).toBeUndefined()
    expect(yield* turns.merges).toEqual([{ thread: builder.id, target: "lead-it", made: [{ commit: git(cwd, "rev-parse", "--short=7", "HEAD"), base, at: expect.any(Number) }] }])
  }))

live("removes the folder of a conversation long after its merge, and makes it again for a new message", () =>
  Effect.gen(function* () {
    const { git, dir, start } = yield* conversing
    const one = yield* start()
    const id = yield* one.turns.start(`Ship it now\n${commits("a.txt")}`, build)
    yield* reach(one.turns, id, stands("ready"))
    yield* press(one.turns, id)
    const cwd = one.worktrees.path(id)
    yield* one.shutdown
    // Within the time it keeps it.
    const two = yield* start()
    yield* reach(two.turns, id, landed)
    expect(git(cwd, "rev-parse", "--abbrev-ref", "HEAD")).toBe("ship-it-now")
    yield* two.shutdown
    const three = yield* start(true, "0 millis")
    yield* Effect.sync(() => existsSync(join(dir, ".git/worktrees", id))).pipe(Effect.delay("50 millis"), Effect.repeat({ until: (there) => !there }), Effect.timeout("90 seconds"))
    expect(git(dir, "branch", "--list", "ship-it-now")).toContain("ship-it-now")
    yield* three.turns.reply(id, commits("b.txt"), build)
    yield* reach(three.turns, id, stands("ready"))
    expect(git(cwd, "ls-files")).toContain("b.txt")
    yield* three.shutdown
  }))

live("leaves main to whoever merged first when two copies of the app merge at once", () =>
  Effect.gen(function* () {
    const { dir, git, write } = yield* repository
    const [one, two] = [yield* makeWorktrees({ root: dir, checks: [check] }), yield* makeWorktrees({ root: dir, checks: [check] })]
    const [mine, theirs] = ["11111111-one", "22222222-two"]
    const [first, second] = [yield* one.conversations.begin(mine, "The same name"), yield* two.conversations.begin(theirs, "The same name")]
    expect([first, second]).toEqual(["the-same-name", "the-same-name-2"])
    yield* Effect.promise(() => write(one.path(mine), "one.txt", "1\n"))
    yield* Effect.promise(() => write(two.path(theirs), "two.txt", "2\n"))
    const checked = [yield* Effect.uninterruptibleMask((restore) => one.conversations.check(mine, first, restore)), yield* Effect.uninterruptibleMask((restore) => two.conversations.check(theirs, second, restore))]
    const [a, b] = [yield* one.conversations.prepare("One", checked[0]!), yield* two.conversations.prepare("Two", checked[1]!)]
    // A copy that was killed while it merged leaves its lock behind.
    const gone = spawnSync(process.execPath, ["-e", ""]).pid
    yield* Effect.promise(() => writeFile(join(dir, ".git/adeptus-code-merge.lock"), String(gone)))
    // Git alone lets the one it refuses write its files first, about once in four times.
    const base = git(dir, "rev-parse", "main")
    for (let round = 0; round < 8; round++) {
      git(dir, "reset", "-q", "--hard", base)
      const arrived = yield* Effect.all([one.conversations.arrive("main", a.commit), two.conversations.arrive("main", b.commit)], { concurrency: 2 })
      expect(arrived.filter(({ ok }) => ok)).toHaveLength(1)
      expect(arrived.filter(({ moved }) => moved)).toHaveLength(1)
      expect([a.commit, b.commit]).toContain(git(dir, "rev-parse", "main"))
      expect(git(dir, "status", "--porcelain")).toBe("")
    }
    expect(existsSync(join(dir, ".git/adeptus-code-merge.lock"))).toBe(false)

    // Two copies that merge the same conversation make one commit of it.
    git(dir, "reset", "-q", "--hard", base)
    let begun = 0
    const both = yield* Effect.forEach([one, two], ({ conversations }) =>
      conversations.deliver("main", "One", checked[0]!, () => Effect.sync(() => { begun++ })), { concurrency: 2 })
    expect(both.map(({ ok, made }) => [ok, made?.commit])).toEqual([[true, git(dir, "rev-parse", "main")], [true, git(dir, "rev-parse", "main")]])
    expect(begun).toBe(1)
    expect(git(dir, "log", "--first-parent", "--format=%s", base + "..main")).toBe("One")
    // One that was checked with an older main isn't merged, and leaves nothing behind.
    expect(yield* two.conversations.deliver("main", "Two", checked[1]!, () => Effect.die("begun"))).toEqual({ ok: false, moved: true })
    // What is on main by another way has no merge to show.
    git(dir, "reset", "-q", "--hard", checked[0]!.head)
    expect(yield* one.conversations.deliver("main", "One", checked[0]!, () => Effect.die("begun"))).toMatchObject({ ok: false, reason: expect.stringContaining("already on main") })
  }))

live("keeps the folder of a merged conversation while anything in it is nowhere else", () =>
  Effect.gen(function* () {
    const { dir, git, start, call } = yield* conversing
    yield* Effect.promise(() => appendFile(join(dir, ".gitignore"), ".env*\n"))
    git(dir, "commit", "-qam", "ignore")
    const { turns, worktrees } = yield* start()
    const id = yield* turns.start(`Ship it now\n${commits("a.txt", "mine")}`, build)
    yield* reach(turns, id, stands("ready"))
    yield* press(turns, id)
    const cwd = worktrees.path(id)
    const retire = worktrees.conversations.retire(id, "ship-it-now", "main")
    // Not with anything in it that isn't somewhere else, also when git doesn't know of that.
    yield* Effect.promise(() => writeFile(join(cwd, "note.txt"), "x"))
    yield* retire
    expect(existsSync(cwd)).toBe(true)
    yield* Effect.promise(() => rename(join(cwd, "note.txt"), join(cwd, ".env")))
    yield* retire
    expect(existsSync(cwd)).toBe(true)
    yield* Effect.promise(() => rm(join(cwd, ".env")))
    yield* retire
    expect(existsSync(cwd)).toBe(false)
    expect(git(dir, "branch", "--list", "ship-it-now")).toContain("ship-it-now")
    git(dir, "commit", "-q", "--allow-empty", "-m", "newest")
    yield* turns.reply(id, "Where are you?", build)
    const again = yield* call("Where are you?")
    expect(again.cwd).toContain(id)
    expect(git(cwd, "log", "-1", "--format=%s")).toBe("newest")
    expect(existsSync(join(dir, "node_modules"))).toBe(true)
  }))

live("shows what a conversation changed and whether git has it on the main branch, while the server runs", () =>
  Effect.gen(function* () {
    const { dir, git, start, call, release } = yield* conversing
    yield* Effect.acquireRelease(Effect.sync(() => vi.spyOn(process, "cwd").mockReturnValue(dir)), (spy) => Effect.sync(() => spy.mockRestore()))
    const remote = join(dir, ".adeptus-code", "remote.git")
    git(dir, "init", "-q", "--bare", remote)
    git(dir, "remote", "add", "origin", remote)
    git(dir, "push", "-q", "origin", "main")
    const { turns, person } = yield* start()
    const server = yield* Testing.server(app, {
      ...options,
      services: threadServices.pipe(
        Layer.provide(Layer.mergeAll(Layer.succeed(TurnsService, turns), Layer.succeed(PersonApi.Client, person), Layer.effect(WorkingTree, makeWorkingTree({ cwd: dir })),
          Layer.effect(Accounts, makeAccounts({ commands: { claude: ["false"], codex: ["false"] } })))),
        Layer.provide(Git.layer), Layer.provide(NodeServices.layer), Layer.merge(Held.layer)),
    })
    const page = (path: string, wanted: (html: string) => boolean) => Effect.flatMap(server.fetch(path), (response) => Effect.promise(() => response.text())).pipe(
      Effect.delay("50 millis"), Effect.repeat({ until: wanted }), Effect.timeout("60 seconds"))
    const says = (path: string, words: string) => page(path, (html) => html.includes(words))
    const lead = yield* turns.start("Lead it\n" + commits("mine.txt") + "\nHOLD", build)
    const leading = yield* call("Lead it")
    const builder = yield* turns.create(leading.token, { title: "Builder", job: "builder", brief: commits("theirs.txt") })
    yield* reach(turns, builder.id, rests)
    // The commander still works, so only the merge into its branch brings the file here, with its helper's name.
    const by = (html: string, file: string) => new RegExp(`class="path"[^>]*>${file}</span>(?:<small class="by"[^>]*>([^<]*))?`).exec(html)
    const changed = yield* page(`/t/${lead}?panel=changes`, (html) => by(html, "theirs.txt")?.[1] === "Builder")
    expect(by(changed, "mine.txt")).toMatchObject({ 0: expect.any(String), 1: undefined })
    yield* says("/main", "1 conversation isn't on main.")
    yield* release(leading)
    yield* reach(turns, lead, stands("ready"))
    expect(yield* says("/main", "Ready to merge")).not.toContain("not pushed")
    yield* press(turns, lead)
    yield* reach(turns, lead, stands("merged"))
    const merged = yield* says("/main", "1 merge not pushed")
    expect(merged).toContain("Everything is on main.")
    expect(merged).toMatch(/On main today.*1 piece of work/s)
    // Someone commits by hand there all the time, which hides nothing.
    const own = join(dir, ".adeptus-code/worktrees", lead)
    const committing = yield* Effect.sync(() => git(own, "commit", "-q", "--allow-empty", "-m", "by hand")).pipe(Effect.delay("100 millis"), Effect.forever, Effect.forkScoped)
    yield* page("/main", (html) => !html.includes("Everything is on main.")).pipe(Effect.timeout("8 seconds"))
    yield* Fiber.interrupt(committing)
    git(own, "reset", "-q", "--hard", "main")
    yield* says("/main", "Everything is on main.")
    // The app isn't told of any of these. It sees git's files change.
    git(dir, "push", "-q", "origin", "main")
    yield* page("/main", (html) => !html.includes("not pushed"))
    git(dir, "reset", "-q", "--hard", "HEAD~1")
    const reset = yield* says("/main", "Its merge isn't on main any more")
    expect(reset).toContain("1 conversation isn't on main, and it waits for you.")
    expect(reset).not.toContain("On main today")
    git(dir, "commit", "-q", "--allow-empty", "-m", "mine")
    yield* says("/main", "1 commit not pushed")
    git(dir, "remote", "remove", "origin")
    yield* page("/main", (html) => !html.includes("not pushed"))
  }), 180_000)
