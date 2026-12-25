import { execFileSync } from "node:child_process"
import { access, appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect, Fiber, Stream } from "effect"
import { expect } from "@effect/vitest"
import { live } from "../../testing/live.fake"
import { makeGit } from "./git.server"
import { makeWorkingTree } from "./tree.server"

// A real repository in a temporary directory, with one commit and an ignored folder.
const repository = Effect.acquireRelease(
  Effect.promise(async () => {
    const dir = await mkdtemp(join(tmpdir(), "tree-"))
    const git = (...args: Array<string>) => execFileSync("git", args, { cwd: dir })
    git("init", "-q")
    await writeFile(join(dir, ".gitignore"), "logs/\n")
    await mkdir(join(dir, "logs"))
    await writeFile(join(dir, "a.txt"), "one\n")
    git("add", ".")
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first")
    return { dir, git }
  }),
  ({ dir }) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
)

live("counts edits, new files and commits, but not ignored files", () =>
  Effect.gen(function* () {
    const { dir, git } = yield* repository
    const tree = yield* makeWorkingTree({ cwd: dir, settle: 150 })
    let latest = -1
    yield* Effect.forkScoped(Stream.runForEach(tree.changes, (n) => Effect.sync(() => (latest = n))))
    // Answers how much the count grew after `act`. On a busy machine the `git check-ignore`
    // behind each count can take seconds to start, so this waits for the count to grow, then
    // until it has been quiet for a second, which would show a change counted twice.
    const after = (act: () => unknown, grows = true) =>
      Effect.gen(function* () {
        yield* Effect.sleep("100 millis")
        const before = latest
        yield* Effect.promise(async () => act())
        for (let waited = 0; grows && latest === before && waited < 15_000; waited += 50) yield* Effect.sleep("50 millis")
        let seen: number
        do {
          seen = latest
          yield* Effect.sleep("1 second")
        } while (latest !== seen)
        return latest - before
      })
    // No count is expected, so there is nothing to wait for but the quiet second.
    expect(yield* after(() => writeFile(join(dir, "logs", "x.log"), "noise"), false)).toBe(0)
    // A burst of writes, like a save that touches several files, counts once.
    expect(yield* after(() => Promise.all([writeFile(join(dir, "a.txt"), "two\n"), writeFile(join(dir, "c.txt"), "c\n")]))).toBe(1)
    expect(yield* after(() => writeFile(join(dir, "b.txt"), "new\n"))).toBe(1)
    // A commit made elsewhere, such as in a terminal, changes what the panel shows too.
    expect(yield* after(() => git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "second"))).toBeGreaterThanOrEqual(1)
  }),
)

live("counts a builder's edits apart, so they don't have the main checkout read again", () =>
  Effect.gen(function* () {
    const { dir, git } = yield* repository
    yield* Effect.promise(() => writeFile(join(dir, ".gitignore"), "logs/\n.adeptus-code/\n"))
    git("worktree", "add", "-q", "-b", "builder/one", ".adeptus-code/worktrees/one")
    const tree = yield* makeWorkingTree({ cwd: dir, settle: 50 })
    let heard = 0
    yield* Effect.forkScoped(Stream.runForEach(tree.builders, () => Effect.sync(() => heard++)))
    yield* Effect.sleep("1 second")
    const before = { main: tree.edited(""), version: yield* tree.version, heard }
    yield* Effect.promise(() => writeFile(join(dir, ".adeptus-code/worktrees/one", "a.txt"), "theirs\n"))
    yield* Effect.sync(() => tree.edited("one")).pipe(Effect.delay("20 millis"), Effect.repeat({ until: (n) => n > 0 }), Effect.timeout("10 seconds"))
    expect(heard).toBeGreaterThan(before.heard)
    expect({ main: tree.edited(""), version: yield* tree.version }).toEqual({ main: before.main, version: before.version })
  }),
  20_000,
)

live("tells of a commit, an edit, a reset and a push in time, also while files change all the time", () =>
  Effect.gen(function* () {
    const { dir, git } = yield* repository
    yield* Effect.promise(() => writeFile(join(dir, ".gitignore"), "logs/\n.adeptus-code/\n"))
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "ignore")
    git("worktree", "add", "-q", "-b", "builder/one", ".adeptus-code/worktrees/one")
    yield* Effect.promise(() => mkdir(join(dir, ".adeptus-code/threads")))
    const own = join(dir, ".adeptus-code/worktrees/one")
    const tree = yield* makeWorkingTree({ cwd: dir, settle: 200 })
    yield* Effect.sleep("1 second")
    const missed: Array<string> = []
    const soon = (what: string, count: Effect.Effect<number>, act: () => unknown) => Effect.gen(function* () {
      const before = yield* count
      yield* Effect.promise(async () => act())
      yield* count.pipe(Effect.delay("20 millis"), Effect.repeat({ until: (now) => now > before }), Effect.timeout("6 seconds"),
        Effect.catch(() => Effect.sync(() => missed.push(what))))
    })
    const theirs = Effect.sync(() => tree.edited("one"))
    const mine = Effect.sync(() => tree.edited(""))
    // The log of an answer that streams, and then a build that writes files that git ignores.
    for (const file of [".adeptus-code/threads/other.jsonl", "logs/build.js"]) {
      const writing = yield* Effect.promise(() => appendFile(join(dir, file), "x\n")).pipe(Effect.delay("20 millis"), Effect.forever, Effect.forkScoped)
      yield* Effect.sleep("500 millis")
      yield* soon("a commit in a worktree", theirs, () => git("-C", own, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "by hand"))
      yield* soon("an edit in the main folder", mine, () => writeFile(join(dir, "a.txt"), file))
      yield* soon("a push", tree.placed, () => git("update-ref", "refs/remotes/origin/" + file.length, "HEAD"))
      yield* soon("a reset", tree.placed, () => git("reset", "-q", "--hard", file.startsWith("logs") ? "ORIG_HEAD" : "HEAD^"))
      yield* Fiber.interrupt(writing)
    }
    expect(missed).toEqual([])
  }), 90_000)

live("knows the branch of each checkout, and follows a switch and a detached HEAD", () =>
  Effect.gen(function* () {
    const { dir, git } = yield* repository
    git("switch", "-qc", "trunk")
    git("worktree", "add", "-q", "-b", "builder/one", ".adeptus-code/worktrees/one")
    git("worktree", "add", "-q", "-b", "elsewhere", ".adeptus-code/other")
    const tree = yield* makeWorkingTree({ cwd: dir, settle: 50 })
    expect(tree.place("")).toMatchObject({ branch: "trunk", own: false })
    expect(tree.place("one")).toMatchObject({ branch: "builder/one", own: true, path: expect.stringMatching(/worktrees\/one$/) })
    expect(tree.place("other")).toBeUndefined()
    const becomes = (checkout: string, place: object) => Effect.sync(() => tree.place(checkout)).pipe(
      Effect.delay("20 millis"), Effect.repeat({ until: (now) => JSON.stringify({ ...now, path: "" }) === JSON.stringify({ path: "", ...place }) }), Effect.timeout("15 seconds"))
    yield* Effect.sleep("500 millis")
    git("switch", "-qc", "next")
    yield* becomes("", { own: false, branch: "next" })
    expect(yield* tree.placed).toBeGreaterThan(0)
    const commit = git("rev-parse", "HEAD").toString().slice(0, 7)
    git("switch", "-q", "--detach")
    yield* becomes("", { own: false, commit })
    git("-C", ".adeptus-code/worktrees/one", "switch", "-q", "--detach")
    yield* becomes("one", { own: true, commit })
    // A push or a fetch moves a branch too, but only the remote's.
    yield* Effect.sleep("500 millis")
    const before = yield* tree.placed
    git("update-ref", "refs/remotes/origin/main", "HEAD")
    yield* tree.placed.pipe(Effect.delay("20 millis"), Effect.repeat({ until: (now) => now > before }), Effect.timeout("15 seconds"))
  }), 60_000)

live("commits every change, untracked files included, and refuses a clean tree or a failing hook", () =>
  Effect.gen(function* () {
    const { dir, git } = yield* repository
    git("config", "user.name", "t")
    git("config", "user.email", "t@t")
    const tree = yield* makeWorkingTree({ cwd: dir, settle: 50 })
    expect((yield* Effect.flip(tree.commit("Nothing"))).message).toBe("There is nothing to commit.")

    yield* Effect.promise(() => Promise.all([writeFile(join(dir, "a.txt"), "two\n"), writeFile(join(dir, "new.txt"), "new\n")]))
    // What a hook starts in the background goes on after git has exited.
    yield* Effect.promise(() => writeFile(join(dir, ".git/hooks/post-commit"), "#!/bin/sh\n(sleep 1; touch logs/after) >/dev/null 2>&1 &\n", { mode: 0o755 }))
    // A message that looks like a flag stays a message.
    const before = yield* tree.version
    const sha = yield* tree.commit("--amend the docs")
    expect(yield* tree.version).toBeGreaterThan(before)
    expect(git("rev-parse", "--short", "HEAD").toString().trim()).toBe(sha)
    expect(git("log", "-1", "--format=%s").toString().trim()).toBe("--amend the docs")
    expect(git("status", "--porcelain").toString()).toBe("")
    yield* Effect.tryPromise(() => access(join(dir, "logs/after"))).pipe(Effect.eventually, Effect.timeout("10 seconds"))

    // git's own reason reaches the reader.
    yield* Effect.promise(async () => {
      await writeFile(join(dir, ".git", "hooks", "pre-commit"), "#!/bin/sh\necho 'lint failed: a.txt' >&2\nexit 1\n", { mode: 0o755 })
      await writeFile(join(dir, "a.txt"), "three\n")
      await writeFile(join(dir, "staged.txt"), "s\n")
      await writeFile(join(dir, "loose.txt"), "l\n")
    })
    git("add", "staged.txt")
    const refused = yield* Effect.flip(tree.commit("Blocked"))
    expect(refused._tag).toBe("CommitRefused")
    expect(refused.message).toContain("lint failed: a.txt")
    // The refused commit leaves the staging as it was: only what the user staged.
    expect(git("status", "--porcelain").toString()).toBe(" M a.txt\nA  staged.txt\n?? loose.txt\n")
  }),
)

live("stops git when a read is cancelled, but finishes a commit that has begun", () =>
  Effect.gen(function* () {
    const { dir, git } = yield* repository
    git("config", "user.name", "t")
    git("config", "user.email", "t@t")
    const appears = (name: string) =>
      Effect.tryPromise(() => access(join(dir, "logs", name))).pipe(Effect.eventually, Effect.timeout("10 seconds"))
    const run = yield* makeGit
    const reading = yield* Effect.forkScoped(run(dir, ["-c", "alias.wait=!echo $$ > logs/pid; touch logs/reading; exec sleep 60", "wait"]))
    yield* appears("reading")
    const pid = Number(yield* Effect.promise(() => readFile(join(dir, "logs/pid"), "utf8")))
    yield* Fiber.interrupt(reading)
    expect(() => process.kill(pid, 0)).toThrow()

    const tree = yield* makeWorkingTree({ cwd: dir, settle: 50 })
    yield* Effect.promise(async () => {
      await writeFile(join(dir, ".git/hooks/pre-commit"), "#!/bin/sh\ntouch logs/committing\nsleep 0.5\n", { mode: 0o755 })
      await writeFile(join(dir, "a.txt"), "two\n")
    })
    const committing = yield* Effect.forkScoped(tree.commit("second"))
    yield* appears("committing")
    yield* Fiber.interrupt(committing)
    expect(git("log", "-1", "--format=%s").toString().trim()).toBe("second")
    expect(git("status", "--porcelain").toString()).toBe("")
  }),
)

live("starts the git that a wrapper would start, and the wrapper itself when that one isn't there", () =>
  Effect.gen(function* () {
    const { dir } = yield* repository
    const [bin, core] = [join(dir, "logs/bin"), join(dir, "logs/core")]
    const script = (words: string) => ({ text: `#!/bin/sh\nif [ "$1" = --exec-path ]; then echo '${core}'; else echo ${words}; fi\n`, mode: { mode: 0o755 } })
    const put = (folder: string, words: string) => Effect.promise(async () => {
      await mkdir(folder, { recursive: true })
      await writeFile(join(folder, "git"), script(words).text, script(words).mode)
    })
    const before = process.env.PATH
    yield* Effect.addFinalizer(() => Effect.sync(() => { process.env.PATH = before }))
    const run = yield* makeGit
    const answer = Effect.map(run(dir, ["status"]), ({ out }) => out.trim())
    yield* put(bin, "wrapper")
    process.env.PATH = bin + ":" + before
    expect(yield* answer).toBe("wrapper")
    // It is looked for once, so another PATH stands for another start of the app.
    yield* put(core, "real")
    process.env.PATH = bin + "::" + before
    expect(yield* answer).toBe(process.platform === "darwin" ? "real" : "wrapper")
    // An update can take it away while the app runs.
    yield* Effect.promise(() => rm(core, { recursive: true }))
    expect(yield* answer).toBe("wrapper")
    expect(yield* run(join(dir, "gone"), ["status"])).toMatchObject({ ok: false })
  }))
