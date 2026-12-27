import { watch } from "node:fs"
import { basename, dirname, join } from "node:path"
import { Clock, Context, Duration, Effect, Layer, Option, Queue, Stream, SubscriptionRef } from "effect"
import { Git, type RunGit } from "./git.server"
import { CommitRefused, NothingToCommit, type Place } from "../../model/threads"
import { worktreesDir } from "./worktree.server"

/** The files under `.git` whose change also changes the Changes panel: staging, commits and
 * switching branches. Other files there, such as objects and logs, change along with them. */
const gitState = /^\.git\/(index|HEAD|refs\/heads\/.*)$/
/** The same for a builder's worktree, which git names after its folder. */
const worktreeState = /^\.git\/worktrees\/([^/]+)\/(index|HEAD)$/
/** A path in a builder's worktree: the builder, and the path inside it. */
const inWorktree = new RegExp(`^${worktreesDir}/([^/]+)/(.+)$`)

/** What the app writes for itself, such as the log of a thread that answers. */
const ownFiles = new RegExp(`^${dirname(worktreesDir)}/(?!${basename(worktreesDir)}(/|$))`)

/** What changes when a branch moves here or, after a fetch or a push, on a remote. */
const refState = /^\.git\/(config|packed-refs|refs\/(heads|remotes)\/.*)$/

/** What changes when a checkout is made, removed, or goes to another branch or commit. */
const headState = /^\.git\/(HEAD|refs\/heads\/.*|worktrees\/[^/]+(\/HEAD)?)$/

/** Where each checkout of the repository at `cwd` is: "" for that one, and each builder's by its ID.
 * One call of git tells of all. */
const readPlaces = Effect.fnUntraced(function* (git: RunGit, cwd: string) {
  const [listed, top] = yield* Effect.all([git(cwd, ["worktree", "list", "--porcelain", "-z"]), git(cwd, ["rev-parse", "--show-toplevel"])], { concurrency: 2 })
  const root = top.ok ? top.out.trim() : cwd
  const places = new Map<string, Place>([["", { path: root, own: false }]])
  for (const block of listed.out.split("\0\0")) {
    const field = (name: string) => block.split("\0").find((line) => line.startsWith(name + " "))?.slice(name.length + 1)
    const path = field("worktree")?.split("\\").join("/")
    const id = path === root ? "" : path?.startsWith(`${root}/${worktreesDir}/`) ? path.slice(root.length + worktreesDir.length + 2) : undefined
    if (path === undefined || id === undefined || id.includes("/")) continue
    const branch = field("branch")?.replace("refs/heads/", "")
    // The commit counts only without a branch, so that each new one isn't a change.
    places.set(id, { path, own: id !== "", ...(branch === undefined ? { commit: field("HEAD")?.slice(0, 7) } : { branch }) })
  }
  return places
})

/** The paths of `paths` that git ignores in `cwd`. */
const ignored = (git: RunGit, cwd: string, paths: ReadonlyArray<string>) =>
  // --stdin with -z reads and writes NUL-separated paths; it exits 1 when none is ignored.
  Effect.map(git(cwd, ["check-ignore", "--stdin", "-z"], paths.join("\0") + "\0"), ({ out }) => new Set(out.split("\0").filter(Boolean)))

/** The checkouts where one of `paths`, relative to `cwd`, can change what a diff or the untracked
 * files show: "" for the main one, and each builder's by its ID. */
const checkoutsOf = (git: RunGit, cwd: string, paths: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const found = new Set(paths.flatMap((path) => (gitState.test(path) ? [""] : worktreeState.exec(path)?.slice(1, 2) ?? [])))
    // The main checkout ignores the worktrees, so each is asked about its own files.
    const edited = new Map<string, Array<string>>()
    for (const path of paths) {
      const [, builder = "", file = path] = inWorktree.exec(path) ?? []
      if (!found.has(builder) && file !== ".git" && !file.startsWith(".git/")) edited.set(builder, [...(edited.get(builder) ?? []), file])
    }
    for (const [builder, files] of edited) {
      const skip = yield* ignored(git, builder ? join(cwd, worktreesDir, builder) : cwd, files)
      if (files.some((path) => !skip.has(path))) found.add(builder)
    }
    return found
  })

export interface WorkingTreeOptions {
  readonly cwd?: string
  /** How long to gather changes before reporting them once. */
  readonly settle?: Duration.Input
}
/** How long changes that keep coming, such as a build's, can put a report off. */
const longest = 1000

/** Watches the repository and counts each change that can show in the Changes panel, such as
 * Claude Code's edits, the user's own, or a commit. Changes to ignored files, like the thread
 * logs or a build, are not counted. */
export const makeWorkingTree = ({ cwd = process.cwd(), settle = "200 millis" }: WorkingTreeOptions = {}) =>
  Effect.gen(function* () {
    const { run } = yield* Git
    const version = yield* SubscriptionRef.make(0)
    // Counts per checkout, so an edit in one never makes the others be read again.
    const edits = new Map<string, number>()
    const edited = (checkout: string) => edits.get(checkout) ?? 0
    // Builders' files are read apart from the page, so only their reader hears of these.
    const builders = yield* SubscriptionRef.make(0)
    const touch = SubscriptionRef.update(version, (n) => n + 1)
    // Checks the paths of a burst of changes. It runs whole once begun, so a path it took is never lost.
    let places = yield* readPlaces(run, cwd)
    const placed = yield* SubscriptionRef.make(0)
    const flush = (paths: ReadonlyArray<string>) => Effect.uninterruptible(
      Effect.gen(function* () {
        let moved = paths.some((path) => refState.test(path))
        if (paths.some((path) => headState.test(path))) {
          const now = yield* readPlaces(run, cwd)
          if (JSON.stringify([...now]) !== JSON.stringify([...places])) moved = true
          places = now
        }
        if (moved) yield* SubscriptionRef.update(placed, (n) => n + 1)
        const found = yield* checkoutsOf(run, cwd, paths)
        // A commit can move only the branch, without a change to the index or HEAD of the worktree that has it.
        for (const [checkout, { branch }] of places) if (branch !== undefined && paths.includes(".git/refs/heads/" + branch)) found.add(checkout)
        for (const checkout of found) edits.set(checkout, edited(checkout) + 1)
        if (found.has("")) yield* touch
        // A branch that moved can also change what a builder's work is compared with.
        if ([...found].some(Boolean) || paths.some((path) => path.startsWith(".git/refs/heads/") || path === ".git/packed-refs"))
          yield* SubscriptionRef.update(builders, (n) => n + 1)
      }),
    )
    const changed = yield* Queue.unbounded<string>()
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        watch(cwd, { recursive: true }, (_event, name) => {
          const path = name?.split("\\").join("/")
          if (path !== undefined && !ownFiles.test(path)) Queue.offerUnsafe(changed, path)
        }),
      ),
      (watcher) => Effect.sync(() => watcher.close()),
    )
    // Gathers a burst, such as a save that writes several files, until it settles or has gone on for long enough.
    // One after the other, so an older answer of git never takes the place of a newer one.
    const wait = Duration.toMillis(settle)
    yield* Effect.gen(function* () {
      const paths = new Set(yield* Queue.takeAll(changed))
      const until = (yield* Clock.currentTimeMillis) + Math.max(longest, wait)
      while (true) {
        const left = until - (yield* Clock.currentTimeMillis)
        const more = left <= 0 ? Option.none() : yield* Effect.timeoutOption(Queue.takeAll(changed), Math.min(wait, left))
        if (Option.isNone(more)) break
        for (const path of more.value) paths.add(path)
      }
      yield* flush([...paths])
    }).pipe(Effect.forever, Effect.forkScoped)
    const git = (...args: ReadonlyArray<string>) => run(cwd, args)
    // Git's own answer, kept for the reader when it refuses.
    const refuse = (answer: { readonly out: string; readonly err: string }) =>
      new CommitRefused({ reason: (answer.err.trim() || answer.out.trim() || "git refused the commit.").slice(-600) })

    /** Commits every change the Changes panel shows, untracked files included, and answers
     * with the new commit's short hash. A reader who leaves doesn't stop it halfway. */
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
      edits.set("", edited("") + 1)
      yield* touch
      return (yield* git("rev-parse", "--short", "HEAD")).out.trim()
    }, Effect.uninterruptible)

    return {
      version: SubscriptionRef.get(version),
      /** The count now, then each time the working tree changes. */
      changes: SubscriptionRef.changes(version) satisfies Stream.Stream<number>,
      /** Where a checkout is: "" for the main one, or a builder's by its ID, if it has one. */
      place: (checkout: string) => places.get(checkout),
      /** How often a checkout came, went, or changed its branch, or a branch moved here or on a remote. */
      placed: SubscriptionRef.get(placed),
      /** The count now, then each time that happens. */
      moves: SubscriptionRef.changes(placed) satisfies Stream.Stream<number>,
      /** How often a checkout changed: "" for the main one, or a builder's by its ID. */
      edited,
      /** Now, then each time a builder's checkout may have changed. */
      builders: SubscriptionRef.changes(builders) satisfies Stream.Stream<number>,
      /** Counts a change that was read apart from the main checkout, such as a builder's files. */
      touch,
      commit,
    }
  })

/** The repository's working tree, watched for as long as the server runs, in `appLayer`. */
export class WorkingTree extends Context.Service<WorkingTree, Effect.Success<ReturnType<typeof makeWorkingTree>>>()(
  "harness/WorkingTree",
) {
  static readonly layer = Layer.effect(WorkingTree, makeWorkingTree())
}
