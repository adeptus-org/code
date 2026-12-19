import { execFileSync } from "node:child_process"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect, Stream } from "effect"
import { expect, it } from "@effect/vitest"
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

it.live("counts edits, new files and commits, but not ignored files", () =>
  Effect.gen(function* () {
    const { dir, git } = yield* repository
    const tree = yield* makeWorkingTree({ cwd: dir, settle: 50 })
    let latest = -1
    yield* Effect.forkScoped(Stream.runForEach(tree.changes, (n) => Effect.sync(() => (latest = n))))
    // Waits for the count to settle after `act`, and answers how much it grew.
    const after = (act: () => unknown) =>
      Effect.gen(function* () {
        yield* Effect.sleep("100 millis")
        const before = latest
        yield* Effect.promise(async () => act())
        yield* Effect.sleep("400 millis")
        return latest - before
      })
    expect(yield* after(() => writeFile(join(dir, "logs", "x.log"), "noise"))).toBe(0)
    // A burst of writes, like a save that touches several files, counts once.
    expect(yield* after(() => Promise.all([writeFile(join(dir, "a.txt"), "two\n"), writeFile(join(dir, "c.txt"), "c\n")]))).toBe(1)
    expect(yield* after(() => writeFile(join(dir, "b.txt"), "new\n"))).toBe(1)
    // A commit made elsewhere, such as in a terminal, changes what the panel shows too.
    expect(yield* after(() => git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "second"))).toBeGreaterThanOrEqual(1)
  }),
)
