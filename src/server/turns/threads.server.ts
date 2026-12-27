import { CallTexts, Log } from "../../model/turn"
import { basename, join } from "node:path"
import { Cache, Effect, Exit, FileSystem, Layer, Option, Stream } from "effect"
import { CurrentRequest } from "@adeptus/core/server"
import { Accounts, installed } from "../agents/accounts.server"
import { Git } from "../git/git.server"
import { knownCommits } from "../git/worktree.server"
import { WorkingTree } from "../git/tree.server"
import type { Made } from "./log/work.server"
import { CrewId } from "../../domain/Crew/Crew.id"
import { usualCrew } from "../../domain/Crew/UsualCrew.id"
import { PersonApi } from "../../domain/PersonApi.api"
import { builtInJobs, completeJobs, sameJobs } from "../../model/crew"
import { Turns } from "./turns.server"
import { branchOf, mergeRanges, openWorktrees, worktreesDir } from "../git/worktree.server"
import { Actions, layoutIn, Merged, Plans, Thread, Workspace, type Conversation, type ConversationMerge, type DiffLine, type FileChange, type HelperChanges, type MainBranch, type Piece, type Place, type ThreadSummary } from "../../model/threads"

// A git failure here is the server's fault, not the reader's, so it fails as a defect (a 500).
// Only looks, so it never locks the index, which would make an agent's commit fail.
const gitIn = (cwd: string) => Effect.map(Git, ({ run }) => (...args: ReadonlyArray<string>) =>
  Effect.flatMap(run(cwd, ["--no-optional-locks", ...args]), ({ ok, out, err }) => ok ? Effect.succeed(out) : Effect.die(new Error(`git ${args[0]} failed: ${err}`))))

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

/** Git's list of files and then each one's patch, from an answer that has both. */
const patchesIn = (out: string): readonly [listed: string, patches: ReadonlyArray<string>] => {
  const start = out.search(/(?<=^|\0)diff --/)
  return start < 0 ? [out, []] : [out.slice(0, start), out.slice(start).split(/\n(?=diff --)/)]
}

/** What differs from the commit `base` in the checkout at `cwd`, in files git tracks, or else what `to` has
 * that `base` doesn't. Without `lines` it only counts them. */
const tracked = Effect.fnUntraced(function* (cwd: string, base: string, { to, lines: full = true }: { readonly to?: string; readonly lines?: boolean } = {}) {
  const git = yield* gitIn(cwd)
  const ends = to === undefined ? [base] : [base, to]
  // A rename is a removal and an addition here; with -z git would report one in another format. The lines or, without
  // them, what became of each file come in the same answer.
  const out = yield* git("diff", ...ends, "--no-renames", "--no-color", "--numstat", "-z", ...(full ? ["--patch", "-U2"] : ["--raw"]))
  const [listed, patches] = full ? patchesIn(out) : [out, []]
  const fields = listed.split("\0").filter(Boolean)
  // Each status, and then its path.
  const states = new Map(fields.flatMap((field, index) => field.startsWith(":") ? [[fields[index + 1]!, field.at(-1)] as const] : []))
  const stats = fields.filter((field) => /^(\d+|-)\t/.test(field))
  return yield* Effect.forEach(stats, (stat, index) =>
    Effect.gen(function* () {
      const [added, removed, ...rest] = stat.split("\t")
      const path = rest.join("\t")
      // Binary files report "-" and have no lines to show.
      const binary = added === "-"
      // One that turned into a link has two parts, so then none can be told by its place.
      const patch = !full ? "" : patches.length === stats.length ? patches[index]! : yield* git("diff", ...ends, "--no-renames", "--no-color", "-U2", "--", path)
      const lines = binary || !full ? [] : diffLines(patch)
      const state = states.get(path)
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

/** Reads what each of `ranges` changed, in the repository of the main checkout. */
const readRanges = (ranges: Effect.Success<ReturnType<typeof mergeRanges>>, lines: boolean) =>
  Effect.map(Effect.forEach(ranges, ({ commit, from }) => from === undefined ? Effect.succeed([])
    : Effect.map(tracked(process.cwd(), from, { to: commit, lines }), (files) => [{ commit, files }])), (read) => read.flat())

/** A commit as short as the logs of helpers keep it. */
const short = (commit: string) => commit.slice(0, 7)
const commitsIn = (out: string) => new Set(out.split("\n").filter(Boolean).map(short))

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
  /** `commits` are those of a conversation's branch that its files are counted from. */
  const known = new Map<string, { readonly from: string; readonly files: ReadonlyArray<FileChange>; readonly commits?: ReadonlySet<string> }>()
  let read = false
  const refresh = Effect.gen(function* () {
    const open = yield* openWorktrees()
    for (const id of known.keys()) if (!open.some((worktree) => worktree.id === id)) known.delete(id)
    const stale = open.map((worktree) => ({ ...worktree, from: worktree.base + " " + tree.edited(worktree.id) }))
      .filter(({ id, from }) => known.get(id)?.from !== from)
    yield* Effect.forEach(stale, ({ id, cwd, base, head, from, leads }) => Effect.gen(function* () {
      const files = yield* Effect.all([tracked(cwd, base), untracked(cwd)]).pipe(
        Effect.map(([changed, added]) => byPath([...changed, ...added])),
        // Its worktree can be removed while it is read.
        Effect.catchCause(() => Effect.succeed([])),
      )
      if (files.length === 0 && known.get(id)?.files.length) yield* readMerges
      const commits = leads && head === base ? new Set<string>() : leads ? yield* Effect.catchCause(Effect.flatMap(gitIn(cwd), (git) => Effect.map(git("rev-list", base + "..HEAD"), commitsIn)), () => Effect.succeed(new Set<string>())) : undefined
      known.set(id, { from, files, ...(commits && { commits }) })
      yield* tree.touch
    }), { concurrency: 8, discard: true })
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
  const known = new Map<string, HelperChanges & { readonly from: string; readonly parts: Effect.Success<ReturnType<typeof readRanges>>; readonly made: ReadonlyArray<Made> }>()
  let read = false
  const refresh = Effect.gen(function* () {
    const all = yield* turns.merges
    for (const id of known.keys()) if (!all.some(({ thread }) => thread === id)) known.delete(id)
    const fresh = all.map((merges) => ({ ...merges, from: merges.made.map(({ commit }) => commit).join(" ") })).filter(({ thread, from }) => known.get(thread)?.from !== from)
    const there = yield* knownCommits(fresh.flatMap(({ made }) => made.flatMap(({ commit, base }) => base === undefined ? [] : [commit, base])))
    yield* Effect.forEach(fresh, ({ thread, target, made, from }) => Effect.gen(function* () {
      const ranges = yield* mergeRanges(made, target, undefined, there)
      const parts = yield* Effect.catchCause(readRanges(ranges, false), () => Effect.succeed([]))
      known.set(thread, { thread, files: joined(parts), parts, made, from, merged: made.at(-1)!.commit, ...(ranges.some(({ from }) => from === undefined) && { lost: true }) })
    }), { concurrency: 8, discard: true })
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
  let read = false
  yield* Stream.merge(tree.builders, turns.changes).pipe(
    Stream.buffer({ capacity: 1, strategy: "sliding" }), Stream.runForEach(() => Effect.flatMap(turns.refresh(tree.edited), (recounted) => {
      if (read && !recounted) return Effect.void
      read = true
      return tree.touch
    })), Effect.forkScoped)
  return { read: () => read }
})

/** Keeps which commits the main branch has, and which of them its remote doesn't. Git is asked for them only
 * once one of the two has moved. The app never fetches, so the remote's side is as old as the last fetch or push. */
const followMain = Effect.gen(function* () {
  const tree = yield* WorkingTree
  const { run: git } = yield* Git
  const ask = (...args: ReadonlyArray<string>) => Effect.map(git(process.cwd(), args), ({ ok, out }) => ok ? out.trim() : "")
  let known: { readonly key: string; readonly name: string; readonly commits: ReadonlySet<string>; readonly unpushed: ReadonlySet<string> | undefined } | undefined
  const refresh = Effect.gen(function* () {
    const config = (yield* ask("config", "--get-regexp", "^branch\\..*\\.(target|thread)$")).split("\n").flatMap((line) => {
      const [, branch, field, value] = /^branch\.(.*)\.(target|thread) (.*)$/.exec(line) ?? []
      return branch === undefined ? [] : [{ branch, field, value: value! }]
    })
    // A helper of a conversation goes to that one's branch, which isn't the main one.
    const led = new Set(config.filter(({ field }) => field === "thread").map(({ branch }) => branch))
    const targets = config.filter(({ field, value }) => field === "target" && !led.has(value)).map(({ value }) => value)
    const here = tree.place("")?.branch
    // The person can have the main folder on another branch for a while.
    const name = here !== undefined && (targets.length === 0 || targets.includes(here)) ? here : targets.at(-1) ?? "main"
    const ours = "refs/heads/" + name
    const refs = (yield* ask("for-each-ref", "--format=%(refname) %(objectname) %(upstream)", ours, "refs/remotes")).split("\n").map((line) => line.split(" "))
    const tipOf = (ref: string | undefined) => refs.find(([found]) => found === ref)?.[1]
    const remotes = (yield* ask("remote")).split("\n").filter(Boolean)
    // `git push origin main` alone doesn't record what the branch follows.
    const remote = remotes.includes("origin") ? "origin" : remotes[0]
    const head = tipOf(ours)
    const theirs = tipOf(refs.find(([found]) => found === ours)?.[2]) ?? (remote && tipOf(`refs/remotes/${remote}/${name}`))
    const key = [name, head, theirs, remote].join(" ")
    if (known?.key === key) return
    known = {
      key, name, commits: head === undefined ? new Set() : commitsIn(yield* ask("rev-list", head)),
      // One that was never pushed has nothing there.
      unpushed: head === undefined || remote === undefined ? undefined : commitsIn(yield* ask("rev-list", head, ...(theirs ? ["^" + theirs] : []))),
    }
    yield* tree.touch
  })
  yield* tree.moves.pipe(Stream.buffer({ capacity: 1, strategy: "sliding" }), Stream.runForEach(() => refresh), Effect.forkScoped)
  return { known: () => known }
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
const reads = Layer.unwrap(Effect.gen(function* () {
  const turns = yield* Turns
  const person = yield* PersonApi.Client
  const tree = yield* WorkingTree
  const accounts = yield* Accounts
  const conversations = yield* followConversations
  const main = yield* followMain
  const merges = yield* followMerges
  const builders = yield* followBuilders(merges.refresh)
  // What isn't merged yet comes first: that is what a helper does now.
  const helpers = () => [...new Set([...builders.known.keys(), ...merges.known.keys()])].map((thread): HelperChanges => {
    const { files = [], commits } = builders.known.get(thread) ?? {}
    const { from: _, parts: __, made, ...merged } = merges.known.get(thread) ?? { from: "", thread, files }
    const pieces = made && { pieces: piecesOf(thread) }
    return files.length > 0 ? { thread, files, ...pieces, ...(commits && { by: helpersOf(commits, files) }) } : { ...merged, ...pieces }
  })
  /** What helper `thread` merged. One merge can be too old for git to know what it changed. */
  const piecesOf = (thread: string) => {
    const { made = [], parts = [] } = merges.known.get(thread) ?? {}
    return made.map(({ commit, at }): Piece => {
      const files = parts.find((part) => part.commit === commit)?.files ?? []
      return { commit: short(commit), at, on: main.known()?.commits.has(short(commit)) === true, added: files.reduce((sum, { added }) => sum + added, 0), removed: files.reduce((sum, { removed }) => sum + removed, 0) }
    })
  }
  /** Which helpers changed each of `files`, by their merges among `commits`. */
  const helpersOf = (commits: ReadonlySet<string>, files: ReadonlyArray<FileChange>) => {
    const by: Record<string, Array<string>> = {}
    const shown = new Set(files.map(({ path }) => path))
    for (const { thread, parts } of merges.known.values()) for (const part of parts) if (commits.has(short(part.commit)))
      for (const { path } of part.files) if (shown.has(path) && !by[path]?.includes(thread)) (by[path] ??= []).push(thread)
    return by
  }
  /** A conversation with what only the followers know: which work isn't in its branch, and with `shows` what each
   * helper brought to each merge. `helpers` are those of its crew. */
  const wholeOf = (conversation: Conversation, helpers: ReadonlyArray<ThreadSummary>, shows = false): Conversation => ({
    ...conversation,
    ...(builders.read() && merges.read() && { loose: [...new Set([...conversation.left, ...helpers.filter(({ id, worktree }) => worktree !== undefined && builders.known.get(id)?.files.length).map(({ id }) => id)])] }),
    ...(shows && { merges: conversation.merges.map((merge, index, all) => ({ ...merge, crew: crewOf(all[index - 1]?.at ?? 0, merge.at, helpers) })) }),
  })
  /** The helpers that came or brought something after `from` and by `to`. */
  const crewOf = (from: number, to: number, helpers: ReadonlyArray<ThreadSummary>): NonNullable<ConversationMerge["crew"]> => helpers.flatMap(({ id, state, created = 0, updated = 0, worktree }) => {
    const within = (at = 0) => at > from && at <= to
    const made = piecesOf(id).filter(({ at }) => within(at))
    if (made.length === 0 && !within(created)) return []
    // What it did after the merge says nothing about this one.
    const end = made.length > 0 || updated > to ? "done" : state === "stopped" ? "stopped" : state === "failed" || worktree?.state === "held" ? "fault" : "done"
    const known = merges.read() && made.every(({ commit }) => merges.known.get(id)?.parts.some((part) => short(part.commit) === commit))
    return [{ thread: id, end, ...(known && { added: made.reduce((sum, { added }) => sum + added, 0), removed: made.reduce((sum, { removed }) => sum + removed, 0) }) }]
  })
  const mainOf = (threads: ReadonlyArray<ThreadSummary>): MainBranch | undefined => {
    const now = main.known()
    if (now === undefined) return undefined
    const { name, commits, unpushed } = now
    // The merges of a conversation's helpers go into its branch, and only that one's own merge counts.
    const helping = new Set(threads.flatMap(({ id, parent }) => threads.some((lead) => lead.id === parent && lead.conversation) ? [id] : []))
    const made = new Set([...threads.flatMap(({ conversation }) => conversation?.merges ?? []).map(({ commit }) => commit),
      ...[...merges.known.values()].flatMap(({ thread, made }) => helping.has(thread) ? [] : made.map(({ commit }) => commit))].map(short).filter((commit) => commits.has(commit)))
    return { name, read: builders.read() && merges.read() && conversations.read(), ...(unpushed && { unpushed: { commits: unpushed.size, merges: [...made].filter((commit) => unpushed.has(commit)).length } }) }
  }
  const snapshots = yield* Cache.makeWith((_version: number) => snapshot, {
    capacity: 1,
    timeToLive: (exit) => Exit.isSuccess(exit) ? "1 minute" : 0,
  })
  // A thread's page is only read again when threads change. So say that they did once other work of a crew is known.
  let told = ""
  yield* tree.changes.pipe(Stream.buffer({ capacity: 1, strategy: "sliding" }), Stream.runForEach(() => Effect.suspend(() => {
    const now = [builders.read() && merges.read(), ...[...builders.known].flatMap(([id, { files }]) => files.length ? [id] : []).sort(), ...[...merges.known].map(([id, { from }]) => id + from)].join(" ")
    if (now === told) return Effect.void
    told = now
    return turns.touch
  })), Effect.forkScoped)
  const usualJobs = Effect.map(Effect.orDie(person.UsualJobs.get(usualCrew)), (usual) => usual === null ? builtInJobs : completeJobs(usual.jobs))
  /** The jobs of the crew that thread `id` is in. One that the domain doesn't know yet has them in its log. */
  const jobsOf = (id: string) => Effect.gen(function* () {
    const { lead, jobs } = yield* turns.crewIn(id)
    const known = yield* person.CrewJobs.get(CrewId.make(lead))
    const list = known === null ? jobs : completeJobs(known.jobs)
    return { list, usual: sameJobs(list, yield* usualJobs) }
  })
  return Layer.mergeAll(Workspace.toLayer(() => Effect.gen(function* () {
    // Read the counts first so changes during the read are replayed on connection.
    const versions = { threads: yield* turns.version, tree: yield* tree.version, accounts: yield* accounts.version, places: yield* tree.placed }
    const gitState = yield* Cache.get(snapshots, tree.edited(""))
    const picked = yield* layout
    const listed = yield* turns.list
    const rest = picked === "sides" ? yield* turns.older(listed) : undefined
    const all = [...listed, ...rest ?? []]
    const whole = (thread: ThreadSummary) => thread.conversation ? { ...thread, conversation: wholeOf(thread.conversation, all.filter(({ parent }) => parent === thread.id)) } : thread
    const [threads, older] = [listed.map(whole), rest?.map(whole)]
    return { ...repository, layout: picked, versions, ...gitState, checkout: placeOf(tree, "", false), plans: yield* accounts.known, limits: yield* turns.limits, builders: helpers(), read: builders.read() && merges.read(), main: mainOf([...threads, ...older ?? []]), usualJobs: yield* usualJobs, threads, ...(older && { older }) }
  })),
  Thread.toLayer(({ id, with: other }) =>
    Effect.gen(function* () {
      const read = (key: string) => Option.match(turns.open(key), { onNone: () => Effect.succeed(null),
        onSome: (open) => Effect.gen(function* () {
          const thread = yield* Effect.orDie(open)
          const helpers = thread.conversation ? Option.getOrUndefined(yield* turns.crew(key))?.helpers ?? [] : []
          return { ...thread, jobs: yield* Effect.orDie(jobsOf(key)), ...(thread.conversation && { conversation: wholeOf(thread.conversation, helpers, true) }), place: placeOf(tree, thread.shares ?? key, thread.apart === true || thread.shares !== undefined, thread.conversation?.branch) }
        }) })
      const thread = yield* read(id)
      const beside = other === undefined || other === id ? null : yield* read(other)
      return { ...repository, plans: yield* accounts.known, limits: yield* turns.limits, layout: yield* layout, ...(thread ?? { id: null }), beside, crew: Option.getOrNull(yield* turns.crew(id)) }
    }),
  ))
}))

/** Where thread `id` works, which is "" for the main checkout. `apart` is whether it has a worktree of its
 * own, on `branch`, which git may not have told of yet. */
const placeOf = (tree: WorkingTree["Service"], id: string, apart: boolean, branch = branchOf(id)): Place =>
  apart ? tree.place(id) ?? { path: join(process.cwd(), worktreesDir, id), branch, own: true } : tree.place("") ?? { path: process.cwd(), own: false }

export const threadServices = Layer.mergeAll(
  reads,
  Plans.toLayer(() => Effect.flatMap(Accounts, ({ read }) => Effect.all({ claude: read("claude"), codex: read("codex") }, { concurrency: 2 }))),
  Log.toLayer(({ id }) => Effect.flatMap(Turns, ({ soFar }) => Option.getOrElse(soFar(id), () => Effect.succeed(null)))),
  CallTexts.toLayer(({ id, with: other, step }) => Effect.flatMap(Turns, ({ call }) => Effect.gen(function* () {
    return (yield* call(id, step)) ?? (other === undefined ? null : (yield* call(other, step)) ?? null)
  }))),
  Actions.toLayer(({ id }) => Effect.flatMap(Turns, ({ acts }) => acts(id))),
  Layer.unwrap(Effect.gen(function* () {
    const turns = yield* Turns
    const git = yield* Effect.context<Effect.Services<ReturnType<typeof readRanges>>>()
    return Merged.toLayer(({ thread, commit }) => Effect.gen(function* () {
      const found = (yield* turns.merges).find((merges) => merges.thread === thread)
      if (found === undefined) return []
      const made = found.made.slice(0, found.made.findIndex((merge) => merge.commit === commit) + 1)
      return yield* Effect.flatMap(mergeRanges(made, found.target), (ranges) => Effect.map(readRanges(ranges, true), joined))
    }).pipe(Effect.provideContext(git)))
  })),
)
