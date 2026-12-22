import { execFile, spawn } from "node:child_process"
import { watch } from "node:fs"
import { join } from "node:path"
import { Context, Duration, Effect, FiberHandle, Layer, Queue, Stream, SubscriptionRef } from "effect"
import { CommitRefused, NothingToCommit } from "./threads"
import { worktreesDir } from "./worktree.server"

/** The files under `.git` whose change also changes the Changes panel: staging, commits and
 * switching branches. Other files there, such as objects and logs, change along with them. */
const gitState = /^\.git\/((worktrees\/[^/]+\/)?(index|HEAD)|refs\/heads\/.*)$/
/** A path in a builder's worktree: its folder, and the path inside it. */
const inWorktree = new RegExp(`^(${worktreesDir}/[^/]+)/(.+)$`)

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
    // The main checkout ignores the worktrees, so each is asked about its own files.
    const folders = new Map<string, Array<string>>()
    for (const path of paths) {
      const [, folder = "", file = path] = inWorktree.exec(path) ?? []
      if (file !== ".git" && !file.startsWith(".git/")) folders.set(folder, [...(folders.get(folder) ?? []), file])
    }
    for (const [folder, files] of folders) {
      const skip = yield* ignored(join(cwd, folder), files)
      if (files.some((path) => !skip.has(path))) return true
    }
    return false
  })

export interface WorkingTreeOptions {
  readonly cwd?: string
  /** How long to gather changes before reporting them once. */
  readonly settle?: Duration.Input
}

/** Watches the repository and counts each change that can show in the Changes panel, such as
 * Claude Code's edits, the user's own, or a commit. Changes to ignored files, like the thread
 * logs or a build, are not counted. */
export const makeWorkingTree = ({ cwd = process.cwd(), settle = "200 millis" }: WorkingTreeOptions = {}) =>
  Effect.gen(function* () {
    const version = yield* SubscriptionRef.make(0)
    const pending = new Set<string>()
    // Gathers the paths of a burst of changes, such as a save that writes several files, and
    // checks them once it settles. It runs whole once begun, so a path it took is never lost.
    const flush = Effect.uninterruptible(
      Effect.gen(function* () {
        const paths = [...pending]
        pending.clear()
        if (yield* relevant(cwd, paths)) yield* SubscriptionRef.update(version, (n) => n + 1)
      }),
    )
    const changed = Stream.callback<string>(
      Effect.fnUntraced(function* (queue) {
        yield* Effect.acquireRelease(
          Effect.sync(() =>
            watch(cwd, { recursive: true }, (_event, name) => {
              if (name !== null) Queue.offerUnsafe(queue, name.split("\\").join("/"))
            }),
          ),
          (watcher) => Effect.sync(() => watcher.close()),
        )
      }),
    )
    // Each change restarts the wait on Effect's clock: running a new fiber in the handle
    // interrupts the one still waiting. The layer's scope ends both the watcher and the wait.
    const settling = yield* FiberHandle.make()
    yield* Stream.runForEach(changed, (path) =>
      Effect.andThen(
        Effect.sync(() => pending.add(path)),
        FiberHandle.run(settling, Effect.andThen(Effect.sleep(settle), flush)),
      ),
    ).pipe(Effect.forkScoped)
    // Git's own answer, kept for the reader when it refuses. No shell runs, so a message is
    // only ever an argument.
    const git = (...args: ReadonlyArray<string>) =>
      Effect.promise(
        () =>
          new Promise<{ readonly ok: boolean; readonly out: string; readonly err: string }>((resolve) =>
            execFile("git", args, { cwd }, (error, out, err) => resolve({ ok: error === null, out, err })),
          ),
      )
    const refuse = (answer: { readonly out: string; readonly err: string }) =>
      new CommitRefused({ reason: (answer.err.trim() || answer.out.trim() || "git refused the commit.").slice(-600) })

    /** Commits every change the Changes panel shows, untracked files included, and answers
     * with the new commit's short hash. */
    const commit = Effect.fn("WorkingTree.commit")(function* (message: string) {
      const status = yield* git("status", "--porcelain")
      if (!status.ok) return yield* refuse(status)
      if (status.out.trim() === "") return yield* new NothingToCommit()
      // What was staged before, put back if the commit fails, so a careful partial staging survives.
      const staged = yield* git("write-tree")
      const restore = staged.ok ? git("read-tree", staged.out.trim()) : Effect.void
      const added = yield* git("add", "-A")
      if (!added.ok) return yield* Effect.andThen(restore, Effect.fail(refuse(added)))
      const made = yield* git("commit", "--quiet", "-m", message)
      if (!made.ok) return yield* Effect.andThen(restore, Effect.fail(refuse(made)))
      // The action's immediate reread can beat the debounced filesystem notification.
      yield* SubscriptionRef.update(version, (n) => n + 1)
      return (yield* git("rev-parse", "--short", "HEAD")).out.trim()
    })

    /** The count now, then each time the working tree changes. */
    return { version: SubscriptionRef.get(version), changes: SubscriptionRef.changes(version) satisfies Stream.Stream<number>, commit }
  })

/** The repository's working tree, watched for as long as the server runs, in `appLayer`. */
export class WorkingTree extends Context.Service<WorkingTree, Effect.Success<ReturnType<typeof makeWorkingTree>>>()(
  "harness/WorkingTree",
) {
  static readonly layer = Layer.effect(WorkingTree, makeWorkingTree())
}
