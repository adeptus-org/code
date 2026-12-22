import { execFile } from "node:child_process"
import { readFile } from "node:fs/promises"
import { accessSync, constants } from "node:fs"
import { basename, delimiter, join } from "node:path"
import { Cache, Effect, Exit, Layer, Option } from "effect"
import { WorkingTree } from "./tree.server"
import { Turns } from "./turns.server"
import { openWorktrees } from "./worktree.server"
import { Thread, ThreadNotFound, Workspace, type DiffLine, type FileChange } from "./threads"

// A git failure here is the server's fault, not the reader's, so it fails as a defect (a 500).
const gitIn = (cwd: string) => (...args: ReadonlyArray<string>) =>
  Effect.promise(
    () =>
      new Promise<string>((resolve, reject) =>
        execFile("git", args, { cwd, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) =>
          error ? reject(error) : resolve(stdout),
        ),
      ),
  )
const git = gitIn(process.cwd())

/** How many lines of one file's diff the panel shows. */
const lineLimit = 400

const diffLines = (patch: string): ReadonlyArray<DiffLine> =>
  patch
    .split("\n")
    // Skip the header: "diff --git", "index", "---" and "+++" lines come before the first hunk.
    .slice(Math.max(0, patch.split("\n").findIndex((line) => line.startsWith("@@"))))
    .filter((line) => line !== "" && !line.startsWith("\\"))
    .map((line): DiffLine => {
      const sign = line[0]
      if (sign === "@") return { sign: "@", code: line.replace(/^@@[^@]*@@ ?/, "") }
      return { sign: sign === "+" || sign === "-" ? sign : " ", code: line.slice(1) }
    })

/** What differs from the commit `base` in the checkout at `cwd`, in files git tracks. */
const tracked = Effect.fnUntraced(function* (cwd: string, base: string) {
  const git = gitIn(cwd)
  // A rename is a removal and an addition here; with -z git would report one in another format.
  const stats = (yield* git("diff", base, "--no-renames", "--numstat", "-z")).split("\0").filter(Boolean)
  return yield* Effect.forEach(stats, (stat) =>
    Effect.gen(function* () {
      const [added, removed, path = ""] = stat.split("\t")
      // Binary files report "-" and have no lines to show.
      const binary = added === "-"
      const lines = binary ? [] : diffLines(yield* git("diff", base, "--no-renames", "--no-color", "-U2", "--", path))
      return {
        path,
        added: binary ? 0 : Number(added),
        removed: binary ? 0 : Number(removed),
        lines: lines.slice(0, lineLimit),
        cut: lines.length > lineLimit,
      } satisfies FileChange
    }),
  )
})

const untracked = Effect.fnUntraced(function* (cwd: string) {
  const paths = (yield* gitIn(cwd)("ls-files", "--others", "--exclude-standard", "-z")).split("\0").filter(Boolean)
  return yield* Effect.forEach(paths, (path) =>
    Effect.map(
      Effect.promise(() => readFile(join(cwd, path), "utf8").catch(() => "")),
      (text): FileChange => {
        const lines = text.split("\n")
        if (lines.at(-1) === "") lines.pop()
        return {
          path,
          added: lines.length,
          removed: 0,
          lines: lines.slice(0, lineLimit).map((code) => ({ sign: "+" as const, code })),
          cut: lines.length > lineLimit,
        }
      },
    ),
  )
})

const installed = (name: string) => process.env.PATH?.split(delimiter).some(dir => {
  try {
    accessSync(join(dir, name), constants.X_OK)
    return true
  } catch {
    return false
  }
}) ?? false
const repository = { project: basename(process.cwd()), providers: { claude: installed("claude"), codex: installed("codex") } }

const byPath = (files: ReadonlyArray<FileChange>) => [...files].sort((a, b) => a.path.localeCompare(b.path))

/** What each builder has changed since it left the main branch, committed or not. */
const builders = Effect.gen(function* () {
  const all = yield* Effect.forEach(yield* openWorktrees(), ({ id, cwd, base }) =>
    Effect.all([tracked(cwd, base), untracked(cwd)]).pipe(
      Effect.map(([changed, added]) => ({ thread: id, files: byPath([...changed, ...added]) })),
      // Its worktree can be removed while it is read, which must not take the whole page down.
      Effect.catchCause(() => Effect.succeed({ thread: id, files: [] })),
    ), { concurrency: 4 })
  return all.filter(({ files }) => files.length > 0)
})

const snapshot = Effect.gen(function* () {
  const [head, changed, added, trackedPaths, theirs] = yield* Effect.all([
    git("rev-parse", "--abbrev-ref", "HEAD"), tracked(process.cwd(), "HEAD"), untracked(process.cwd()), git("ls-files", "-z"), builders,
  ], { concurrency: 5 })
  const paths = trackedPaths.split("\0").filter(Boolean).concat(added.map(file => file.path))
  return { branch: head.trim(), files: byPath([...changed, ...added]), paths, builders: theirs }
})

// Keep one Git snapshot per server, shared by concurrent readers. Thread-only changes
// reuse it; the TTL bounds reuse if the filesystem watcher misses an edit.
const workspace = Layer.unwrap(Effect.gen(function* () {
  const turns = yield* Turns
  const tree = yield* WorkingTree
  const snapshots = yield* Cache.makeWith((_version: number) => snapshot, {
    capacity: 1,
    timeToLive: (exit) => Exit.isSuccess(exit) ? "1 minute" : 0,
  })
  return Workspace.toLayer(() => Effect.gen(function* () {
    // Read the counts first so changes during the read are replayed on connection.
    const versions = { threads: yield* turns.version, tree: yield* tree.version }
    const gitState = yield* Cache.get(snapshots, versions.tree)
    return { ...repository, versions, ...gitState, threads: yield* turns.list }
  }))
}))

export const threadServices = Layer.mergeAll(
  workspace,
  Thread.toLayer(({ id, with: other }) =>
    Effect.flatMap(Turns, (turns) =>
      Option.match(turns.get(id), {
        onNone: () => Effect.fail(new ThreadNotFound({ id })),
        onSome: (summary) =>
          Effect.all({
            thread: summary,
            // A thread beside that is gone shows as such in its pane; the page's own still loads.
            beside: other === undefined || other === id ? Effect.succeed(null) : Option.match(turns.get(other), { onNone: () => Effect.succeed(null), onSome: (beside) => beside }),
          }).pipe(Effect.map(({ thread, beside }) => ({ ...repository, ...thread, beside }))),
      }),
    ),
  ),
)
