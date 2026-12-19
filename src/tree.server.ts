import { spawn } from "node:child_process"
import { watch } from "node:fs"
import { Context, Effect, Layer, Stream, SubscriptionRef } from "effect"

/** The files under `.git` whose change also changes the Changes panel: staging, commits and
 * switching branches. Other files there, such as objects and logs, change along with them. */
const gitState = /^\.git\/(index|HEAD|refs\/heads\/.*)$/

/** The paths of `paths` that git ignores in `cwd`. */
const ignored = (cwd: string, paths: ReadonlyArray<string>) =>
  Effect.promise(
    () =>
      new Promise<ReadonlySet<string>>((resolve) => {
        // --stdin with -z reads and writes NUL-separated paths; it exits 1 when none is ignored.
        const child = spawn("git", ["check-ignore", "--stdin", "-z"], { cwd, stdio: ["pipe", "pipe", "ignore"] })
        let out = ""
        child.stdout.on("data", (chunk) => (out += chunk))
        child.on("error", () => resolve(new Set()))
        child.on("close", () => resolve(new Set(out.split("\0").filter(Boolean))))
        child.stdin.end(paths.join("\0") + "\0")
      }),
  )

/** Whether any of `paths`, relative to `cwd`, can change what `git diff HEAD` and the
 * untracked files show. */
const relevant = (cwd: string, paths: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    if (paths.some((path) => gitState.test(path))) return true
    const files = paths.filter((path) => path !== ".git" && !path.startsWith(".git/"))
    if (files.length === 0) return false
    const skip = yield* ignored(cwd, files)
    return files.some((path) => !skip.has(path))
  })

export interface WorkingTreeOptions {
  readonly cwd?: string
  /** How long to gather changes before reporting them once. */
  readonly settle?: number
}

/** Watches the repository and counts each change that can show in the Changes panel, such as
 * Claude Code's edits, the user's own, or a commit. Changes to ignored files, like the thread
 * logs or a build, are not counted. */
export const makeWorkingTree = ({ cwd = process.cwd(), settle = 200 }: WorkingTreeOptions = {}) =>
  Effect.gen(function* () {
    const version = yield* SubscriptionRef.make(0)
    const pending = new Set<string>()
    let timer: ReturnType<typeof setTimeout> | undefined
    // Gathers the paths of a burst of changes, such as a save that writes several files, and
    // checks them once it settles.
    const flush = Effect.gen(function* () {
      const paths = [...pending]
      pending.clear()
      if (yield* relevant(cwd, paths)) yield* SubscriptionRef.update(version, (n) => n + 1)
    })
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        watch(cwd, { recursive: true }, (_event, name) => {
          if (name === null) return
          pending.add(name.split("\\").join("/"))
          clearTimeout(timer)
          timer = setTimeout(() => Effect.runFork(flush), settle)
        }),
      ),
      (watcher) =>
        Effect.sync(() => {
          clearTimeout(timer)
          watcher.close()
        }),
    )
    /** The count now, then each time the working tree changes. */
    return { changes: SubscriptionRef.changes(version) satisfies Stream.Stream<number> }
  })

/** The repository's working tree, watched for as long as the server runs, in `appLayer`. */
export class WorkingTree extends Context.Service<WorkingTree, Effect.Success<ReturnType<typeof makeWorkingTree>>>()(
  "harness/WorkingTree",
) {
  static readonly layer = Layer.effect(WorkingTree, makeWorkingTree())
}
