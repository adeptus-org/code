import { basename, join } from "node:path"
import { Cache, Effect, Exit, FileSystem, Layer, Option, Stream } from "effect"
import { CurrentRequest } from "@adeptus/core/server"
import { Accounts, installed } from "./accounts.server"
import { makeGit } from "./git.server"
import { WorkingTree } from "./tree.server"
import { Turns } from "./turns.server"
import { branchOf, mergeRanges, openWorktrees, worktreesDir } from "./worktree.server"
import { Actions, layoutIn, Merged, Plans, Thread, Workspace, type DiffLine, type FileChange, type HelperChanges, type Place } from "./threads"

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

/** What differs from the commit `base` in the checkout at `cwd`, in files git tracks, or else what `to` has
 * that `base` doesn't. Without `lines` it only counts them, in one call of git. */
const tracked = Effect.fnUntraced(function* (cwd: string, base: string, { to, lines: full = true }: { readonly to?: string; readonly lines?: boolean } = {}) {
  const git = yield* gitIn(cwd)
  const ends = to === undefined ? [base] : [base, to]
  // A rename is a removal and an addition here; with -z git would report one in another format.
  const stats = (yield* git("diff", ...ends, "--no-renames", "--numstat", "-z")).split("\0").filter(Boolean)
  // Each status, and then its path.
  const states = full ? [] : (yield* git("diff", ...ends, "--no-renames", "--name-status", "-z")).split("\0")
  return yield* Effect.forEach(stats, (stat) =>
    Effect.gen(function* () {
      const [added, removed, path = ""] = stat.split("\t")
      // Binary files report "-" and have no lines to show.
      const binary = added === "-"
      const patch = full ? yield* git("diff", ...ends, "--no-renames", "--no-color", "-U2", "--", path) : ""
      const lines = binary || !full ? [] : diffLines(patch)
      const state = full ? undefined : states[states.findIndex((name, index) => index % 2 === 1 && name === path) - 1]
      return {
        path,
        added: binary ? 0 : Number(added),
        removed: binary ? 0 : Number(removed),
        lines: lines.slice(0, lineLimit),
        cut: lines.length > lineLimit,
        created: state === "A" || /^new file mode/m.test(patch.slice(0, 400)),
        deleted: state === "D" || /^deleted file mode/m.test(patch.slice(0, 400)),
      } satisfies FileChange
    }),
  )
})

/** What was changed over several merges. A file in more than one has the sum of its lines, and each
 * merge's part of its diff, oldest first. */
export const joined = (merges: ReadonlyArray<{ readonly commit: string; readonly files: ReadonlyArray<FileChange> }>): ReadonlyArray<FileChange> => {
  const all = new Map<string, FileChange>()
  for (const { commit, files } of merges) for (const file of files) {
    const last = all.get(file.path)
    const lines = merges.length > 1 && file.lines.length > 0 ? [{ sign: "@" as const, code: "Merged as " + commit }, ...file.lines] : file.lines
    all.set(file.path, last === undefined ? { ...file, lines } : {
      ...file, lines: [...last.lines, ...lines], cut: last.cut || file.cut, added: last.added + file.added, removed: last.removed + file.removed,
      created: last.created === true && !file.deleted,
    })
  }
  return byPath([...all.values()])
}

/** Reads what `ranges` changed, in the repository of the main checkout. */
const readRanges = (ranges: Effect.Success<ReturnType<typeof mergeRanges>>, lines: boolean) =>
  Effect.map(Effect.forEach(ranges, ({ commit, from }) => from === undefined ? Effect.succeed([])
    : Effect.map(tracked(process.cwd(), from, { to: commit, lines }), (files) => [{ commit, files }])), (read) => joined(read.flat()))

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
 * Only a builder whose own files or starting commit changed is read again. One that has none left can have
 * merged them, so `readMerges` first makes that known: its helper never seems to have changed nothing. */
const followBuilders = Effect.fnUntraced(function* (readMerges: Effect.Effect<void>) {
  const tree = yield* WorkingTree
  const known = new Map<string, { readonly from: string; readonly files: ReadonlyArray<FileChange> }>()
  let read = false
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
      if (files.length === 0 && known.get(id)?.files.length) yield* readMerges
      known.set(id, { from, files })
      yield* tree.touch
    }
    if (read) return
    read = true
    yield* tree.touch
  })
  // Changes that arrive during a read are covered by one more.
  yield* tree.builders.pipe(Stream.buffer({ capacity: 1, strategy: "sliding" }), Stream.runForEach(() => refresh), Effect.forkScoped)
  return { known, read: () => read }
})

/** Keeps what each helper merged, without its lines. It never changes, so each merge is read once. */
const followMerges = Effect.gen(function* () {
  const turns = yield* Turns
  const tree = yield* WorkingTree
  const known = new Map<string, HelperChanges & { readonly from: string }>()
  let read = false
  const refresh = Effect.gen(function* () {
    const all = yield* turns.merges
    for (const id of known.keys()) if (!all.some(({ thread }) => thread === id)) known.delete(id)
    const fresh = all.map((merges) => ({ ...merges, from: merges.made.map(({ commit }) => commit).join(" ") })).filter(({ thread, from }) => known.get(thread)?.from !== from)
    for (const { thread, target, made, from } of fresh) {
      const ranges = yield* mergeRanges(made, target)
      const files = yield* Effect.catchCause(readRanges(ranges, false), () => Effect.succeed([]))
      known.set(thread, { thread, files, from, merged: made.at(-1)!.commit, ...(ranges.some(({ from }) => from === undefined) && { lost: true }) })
    }
    if (fresh.length > 0 || !read) {
      read = true
      yield* tree.touch
    }
  })
  yield* turns.changes.pipe(Stream.buffer({ capacity: 1, strategy: "sliding" }), Stream.runForEach(() => refresh), Effect.forkScoped)
  return { known, read: () => read, refresh: Effect.provideContext(refresh, yield* Effect.context<Effect.Services<typeof refresh>>()) }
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
  const [changed, added, trackedPaths] = yield* Effect.all([
    tracked(process.cwd(), "HEAD"), untracked(process.cwd()), git("ls-files", "-z"),
  ], { concurrency: 3 })
  const paths = trackedPaths.split("\0").filter(Boolean).concat(added.map(file => file.path))
  return { files: byPath([...changed, ...added]), paths }
})

// Keep one Git snapshot per server, shared by concurrent readers. Thread-only changes
// reuse it; the TTL bounds reuse if the filesystem watcher misses an edit.
const workspace = Layer.unwrap(Effect.gen(function* () {
  const turns = yield* Turns
  const tree = yield* WorkingTree
  const accounts = yield* Accounts
  yield* followConversations
  const merges = yield* followMerges
  const builders = yield* followBuilders(merges.refresh)
  // What isn't merged yet comes first: that is what a helper does now.
  const helpers = () => [...new Set([...builders.known.keys(), ...merges.known.keys()])].map((thread): HelperChanges => {
    const files = builders.known.get(thread)?.files ?? []
    const { from: _, ...merged } = merges.known.get(thread) ?? { from: "", thread, files }
    return files.length > 0 ? { thread, files } : merged
  })
  const snapshots = yield* Cache.makeWith((_version: number) => snapshot, {
    capacity: 1,
    timeToLive: (exit) => Exit.isSuccess(exit) ? "1 minute" : 0,
  })
  return Workspace.toLayer(() => Effect.gen(function* () {
    // Read the counts first so changes during the read are replayed on connection.
    const versions = { threads: yield* turns.version, tree: yield* tree.version, accounts: yield* accounts.version, places: yield* tree.placed }
    const gitState = yield* Cache.get(snapshots, tree.edited(""))
    const picked = yield* layout
    const threads = yield* turns.list
    return { ...repository, layout: picked, versions, ...gitState, checkout: placeOf(tree, "", false), plans: yield* accounts.known, builders: helpers(), read: builders.read() && merges.read(), threads, ...(picked === "sides" && { older: yield* turns.older(threads) }) }
  }))
}))

/** Where thread `id` works, which is "" for the main checkout. `apart` is whether it has a worktree of its
 * own, on `branch`, which git may not have told of yet. */
const placeOf = (tree: WorkingTree["Service"], id: string, apart: boolean, branch = branchOf(id)): Place =>
  apart ? tree.place(id) ?? { path: join(process.cwd(), worktreesDir, id), branch, own: true } : tree.place("") ?? { path: process.cwd(), own: false }

export const threadServices = Layer.mergeAll(
  workspace,
  Plans.toLayer(() => Effect.flatMap(Accounts, ({ read }) => Effect.all({ claude: read("claude"), codex: read("codex") }, { concurrency: 2 }))),
  Actions.toLayer(({ id }) => Effect.flatMap(Turns, ({ acts }) => acts(id))),
  Layer.unwrap(Effect.gen(function* () {
    const turns = yield* Turns
    const git = yield* Effect.context<Effect.Services<ReturnType<typeof readRanges>>>()
    return Merged.toLayer(({ thread, commit }) => Effect.gen(function* () {
      const found = (yield* turns.merges).find((merges) => merges.thread === thread)
      if (found === undefined) return []
      const made = found.made.slice(0, found.made.findIndex((merge) => merge.commit === commit) + 1)
      return yield* Effect.flatMap(mergeRanges(made, found.target), (ranges) => readRanges(ranges, true))
    }).pipe(Effect.provideContext(git)))
  })),
  Thread.toLayer(({ id, with: other }) =>
    Effect.gen(function* () {
      const turns = yield* Turns
      const tree = yield* WorkingTree
      const read = (key: string) => Option.match(turns.open(key), { onNone: () => Effect.succeed(null),
        onSome: (open) => Effect.map(Effect.orDie(open), (thread) => ({ ...thread, place: placeOf(tree, thread.shares ?? key, thread.apart === true || thread.shares !== undefined, thread.conversation?.branch) })) })
      const thread = yield* read(id)
      const beside = other === undefined || other === id ? null : yield* read(other)
      return { ...repository, layout: yield* layout, ...(thread ?? { id: null }), beside, crew: Option.getOrNull(yield* turns.crew(id)) }
    }),
  ),
)
