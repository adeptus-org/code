import { execFile } from "node:child_process"
import { readFile } from "node:fs/promises"
import { basename, join } from "node:path"
import { Cache, Effect, Exit, Layer, Option, Stream } from "effect"
import { Accounts, installed } from "./accounts.server"
import { WorkingTree } from "./tree.server"
import { Turns } from "./turns.server"
import { openWorktrees } from "./worktree.server"
import { Plans, Thread, Workspace, type DiffLine, type FileChange } from "./threads"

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
    // A hunk that starts at the first line, as a new file's does, has nothing before it to name.
    .filter((line) => line !== "" && !line.startsWith("\\") && !/^@@ -[01][, ]/.test(line))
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

const repository = { project: basename(process.cwd()), providers: { claude: installed("claude"), codex: installed("codex") } }

const byPath = (files: ReadonlyArray<FileChange>) => [...files].sort((a, b) => a.path.localeCompare(b.path))

/** Keeps what each builder has changed since it left the main branch, committed or not. Pages
 * show what was read last and never wait for it: a machine busy with builders would time them out.
 * Only a builder whose own files or starting commit changed is read again. */
const followBuilders = Effect.gen(function* () {
  const tree = yield* WorkingTree
  const known = new Map<string, { readonly from: string; readonly files: ReadonlyArray<FileChange> }>()
  const refresh = Effect.gen(function* () {
    const open = yield* openWorktrees()
    for (const id of known.keys()) if (!open.some((worktree) => worktree.id === id)) known.delete(id)
    const stale = open.map((worktree) => ({ ...worktree, from: worktree.base + " " + tree.edited(worktree.id) }))
      .filter(({ id, from }) => known.get(id)?.from !== from)
    for (const { id, cwd, base, from } of stale) {
      const files = yield* Effect.all([tracked(cwd, base), untracked(cwd)]).pipe(
        Effect.map(([changed, added]) => byPath([...changed, ...added])),
        // Its worktree can be removed while it is read.
        Effect.catchCause(() => Effect.succeed([])),
      )
      known.set(id, { from, files })
      yield* tree.touch
    }
  })
  // Changes that arrive during a read are covered by one more.
  yield* tree.builders.pipe(Stream.buffer({ capacity: 1, strategy: "sliding" }), Stream.runForEach(() => refresh), Effect.forkScoped)
  return Effect.sync(() => [...known].map(([thread, { files }]) => ({ thread, files })))
})

const snapshot = Effect.gen(function* () {
  const [head, changed, added, trackedPaths] = yield* Effect.all([
    git("rev-parse", "--abbrev-ref", "HEAD"), tracked(process.cwd(), "HEAD"), untracked(process.cwd()), git("ls-files", "-z"),
  ], { concurrency: 4 })
  const paths = trackedPaths.split("\0").filter(Boolean).concat(added.map(file => file.path))
  return { branch: head.trim(), files: byPath([...changed, ...added]), paths }
})

// Keep one Git snapshot per server, shared by concurrent readers. Thread-only changes
// reuse it; the TTL bounds reuse if the filesystem watcher misses an edit.
const workspace = Layer.unwrap(Effect.gen(function* () {
  const turns = yield* Turns
  const tree = yield* WorkingTree
  const accounts = yield* Accounts
  const builders = yield* followBuilders
  const snapshots = yield* Cache.makeWith((_version: number) => snapshot, {
    capacity: 1,
    timeToLive: (exit) => Exit.isSuccess(exit) ? "1 minute" : 0,
  })
  return Workspace.toLayer(() => Effect.gen(function* () {
    // Read the counts first so changes during the read are replayed on connection.
    const versions = { threads: yield* turns.version, tree: yield* tree.version, accounts: yield* accounts.version }
    const gitState = yield* Cache.get(snapshots, tree.edited(""))
    return { ...repository, versions, ...gitState, builders: yield* builders, threads: yield* turns.list }
  }))
}))

export const threadServices = Layer.mergeAll(
  workspace,
  Plans.toLayer(() => Effect.flatMap(Accounts, ({ read }) => Effect.all({ claude: read("claude"), codex: read("codex") }, { concurrency: 2 }))),
  Thread.toLayer(({ id, with: other }) =>
    Effect.gen(function* () {
      const turns = yield* Turns
      const read = (key: string) => Option.match(turns.get(key), { onNone: () => Effect.succeed(null), onSome: Effect.orDie })
      const thread = yield* read(id)
      const beside = other === undefined || other === id ? null : yield* read(other)
      return { ...repository, ...(thread ?? { id: null }), beside }
    }),
  ),
)
