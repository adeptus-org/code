import { basename, join } from "node:path"
import { Cache, Effect, Exit, FileSystem, Layer, Option, Stream } from "effect"
import { CurrentRequest } from "@adeptus/core/server"
import { Accounts, installed } from "./accounts.server"
import { makeGit } from "./git.server"
import { WorkingTree } from "./tree.server"
import { Turns } from "./turns.server"
import { openWorktrees } from "./worktree.server"
import { Actions, layoutIn, Plans, Thread, Workspace, type DiffLine, type FileChange } from "./threads"

// A git failure here is the server's fault, not the reader's, so it fails as a defect (a 500).
const gitIn = (cwd: string) => Effect.map(makeGit, (git) => (...args: ReadonlyArray<string>) =>
  Effect.flatMap(git(cwd, args), ({ ok, out, err }) => ok ? Effect.succeed(out) : Effect.die(new Error(`git ${args[0]} failed: ${err}`))))

/** How many lines of one file's diff the panel shows. */
const lineLimit = 400

const diffLines = (patch: string): ReadonlyArray<DiffLine> => {
  const all = patch.split("\n")
  let before = 0
  let now = 0
  // Skip the header: "diff --git", "index", "---" and "+++" lines come before the first hunk.
  return all.slice(Math.max(0, all.findIndex((line) => line.startsWith("@@")))).flatMap((line): ReadonlyArray<DiffLine> => {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line)
    if (hunk) {
      before = Number(hunk[1])
      now = Number(hunk[2])
      // A hunk that starts at the first line, as a new file's does, has nothing before it to name.
      return before <= 1 ? [] : [{ sign: "@", code: line.replace(/^@@[^@]*@@ ?/, "") }]
    }
    if (line === "" || line.startsWith("\\")) return []
    const code = line.slice(1)
    if (line[0] === "-") return [{ sign: "-", code, line: before++ }]
    if (line[0] === "+") return [{ sign: "+", code, line: now++ }]
    before++
    return [{ sign: " ", code, line: now++ }]
  })
}

/** What differs from the commit `base` in the checkout at `cwd`, in files git tracks. */
const tracked = Effect.fnUntraced(function* (cwd: string, base: string) {
  const git = yield* gitIn(cwd)
  // A rename is a removal and an addition here; with -z git would report one in another format.
  const stats = (yield* git("diff", base, "--no-renames", "--numstat", "-z")).split("\0").filter(Boolean)
  return yield* Effect.forEach(stats, (stat) =>
    Effect.gen(function* () {
      const [added, removed, path = ""] = stat.split("\t")
      // Binary files report "-" and have no lines to show.
      const binary = added === "-"
      const patch = yield* git("diff", base, "--no-renames", "--no-color", "-U2", "--", path)
      const lines = binary ? [] : diffLines(patch)
      return {
        path,
        added: binary ? 0 : Number(added),
        removed: binary ? 0 : Number(removed),
        lines: lines.slice(0, lineLimit),
        cut: lines.length > lineLimit,
        created: /^new file mode/m.test(patch.slice(0, 400)),
        deleted: /^deleted file mode/m.test(patch.slice(0, 400)),
      } satisfies FileChange
    }),
  )
})

const untracked = Effect.fnUntraced(function* (cwd: string) {
  const git = yield* gitIn(cwd)
  const files = yield* FileSystem.FileSystem
  const paths = (yield* git("ls-files", "--others", "--exclude-standard", "-z")).split("\0").filter(Boolean)
  return yield* Effect.forEach(paths, (path) =>
    Effect.map(
      Effect.orElseSucceed(files.readFileString(join(cwd, path)), () => ""),
      (text): FileChange => {
        const lines = text.split("\n")
        if (lines.at(-1) === "") lines.pop()
        return {
          path,
          added: lines.length,
          removed: 0,
          lines: lines.slice(0, lineLimit).map((code, i) => ({ sign: "+" as const, code, line: i + 1 })),
          cut: lines.length > lineLimit,
          created: true,
        }
      },
    ),
  )
})

const repository = { project: basename(process.cwd()), providers: { claude: installed("claude"), codex: installed("codex") } }
/** The layout that the browser asking has picked. */
const layout = Effect.map(CurrentRequest, Option.match({ onNone: () => layoutIn(null), onSome: ({ headers }) => layoutIn(headers.get("cookie")) }))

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

/** Has the server ask git again about each conversation with a branch of its own when commits or its files
 * changed. Pages show what was read last. */
const followConversations = Effect.gen(function* () {
  const turns = yield* Turns
  const tree = yield* WorkingTree
  yield* Stream.merge(tree.builders, turns.changes).pipe(
    Stream.buffer({ capacity: 1, strategy: "sliding" }), Stream.runForEach(() => turns.refresh(tree.edited)), Effect.forkScoped)
})

const snapshot = Effect.gen(function* () {
  const git = yield* gitIn(process.cwd())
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
  yield* followConversations
  const snapshots = yield* Cache.makeWith((_version: number) => snapshot, {
    capacity: 1,
    timeToLive: (exit) => Exit.isSuccess(exit) ? "1 minute" : 0,
  })
  return Workspace.toLayer(() => Effect.gen(function* () {
    // Read the counts first so changes during the read are replayed on connection.
    const versions = { threads: yield* turns.version, tree: yield* tree.version, accounts: yield* accounts.version }
    const gitState = yield* Cache.get(snapshots, tree.edited(""))
    const picked = yield* layout
    const threads = yield* turns.list
    return { ...repository, layout: picked, versions, ...gitState, builders: yield* builders, threads, ...(picked === "sides" && { older: yield* turns.older(threads) }) }
  }))
}))

export const threadServices = Layer.mergeAll(
  workspace,
  Plans.toLayer(() => Effect.flatMap(Accounts, ({ read }) => Effect.all({ claude: read("claude"), codex: read("codex") }, { concurrency: 2 }))),
  Actions.toLayer(({ id }) => Effect.flatMap(Turns, ({ acts }) => acts(id))),
  Thread.toLayer(({ id, with: other }) =>
    Effect.gen(function* () {
      const turns = yield* Turns
      const read = (key: string) => Option.match(turns.open(key), { onNone: () => Effect.succeed(null), onSome: Effect.orDie })
      const thread = yield* read(id)
      const beside = other === undefined || other === id ? null : yield* read(other)
      return { ...repository, layout: yield* layout, ...(thread ?? { id: null }), beside, crew: Option.getOrNull(yield* turns.crew(id)) }
    }),
  ),
)
