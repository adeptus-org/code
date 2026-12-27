import { execFile } from "node:child_process"
import { lstat, readFile, readdir, readlink, realpath } from "node:fs/promises"
import { connect } from "node:net"
import { basename, dirname, join, resolve, sep } from "node:path"
import { Clock, DateTime, Effect, Fiber, FileSystem, Option, Result, Schedule, Schema, Semaphore } from "effect"
import { agentProcess } from "../agents/agent.server"
import { devtoolsOf } from "../agents/devtools.server"
import { Git, type Answer } from "./git.server"
import { namesError } from "../../model/health"
import type { Check } from "../../model/threads"
import { Refused } from "../refused.server"

// Each builder that another thread creates works in a git worktree of its own, on its own branch,
// so builders never touch the same files. Its finished work reaches the main checkout only as a
// commit that already contains the target branch and passed the checks.
//
// A conversation is a thread that a person started, with its helpers. One that began while the switch
// was on has a worktree and a branch too, made from the main branch. Its builders then start from that
// branch and merge into it, and only the person merges the conversation into the main branch.
//
// That was so until helpers began to share the conversation's worktree. Now its builders work there one after
// another, and commit on its branch themselves. A builder that has a worktree of its own from before keeps it.

/** Where the worktrees are, from the repository's root. Inside it, so `.gitignore` leaves them out
 * and the watcher of the main checkout sees them too. */
export const worktreesDir = ".adeptus-code/worktrees"
export const branchOf = (id: string) => "builder/" + id.slice(0, 8)
/** Where files go that only the folder of a deleted thread had. */
export const keptDir = ".adeptus-code/kept"
const pathOf = (root: string, id: string) => join(root, worktreesDir, id)

/** What these functions use: git, with its answers trimmed, the merge bases it told before, and the files. */
const makeTools = Effect.gen(function* () {
  const { run, bases } = yield* Git
  const files = yield* FileSystem.FileSystem
  return {
    // Without the flag a mere look, such as `status`, locks the index for a moment, and an agent's commit then fails.
    // A person's own settings can have `status` leave out new files, which would then be deleted as if nothing were there.
    git: (cwd: string, ...args: ReadonlyArray<string>) =>
      Effect.map(run(cwd, ["--no-optional-locks", "-c", "status.showUntrackedFiles=normal", ...args]), ({ ok, out, err }): Answer => ({ ok, out: out.trim(), err: err.trim() })),
    bases,
    files,
    exists: (path: string) => Effect.orElseSucceed(files.exists(path), () => false),
  }
})
type Tools = Effect.Success<typeof makeTools>
const said = ({ out, err }: Answer) => (err || out || "git gave no reason.").slice(-1000)

/** Where the work on a builder's or a conversation's `branch` goes: the branch that the main checkout was on
 * when it began, or for a builder of a conversation, that one's branch. */
const targetOf = ({ git }: Pick<Tools, "git">, root: string, branch: string) => Effect.map(git(root, "config", `branch.${branch}.target`), ({ out }) => out)

/** Where git's config keeps what is recorded of the conversation that thread `lead` leads: its `branch`, and the
 * `target` that goes into. The branch's own settings say the same, for whoever only has the branch. But an agent can
 * rename that, and git then takes those along, so they don't count here. */
const recordOf = (lead: string, key: "branch" | "target") => `adeptus-code.${lead}.${key}`
/** What git's config says of the branches of builders and conversations, in one call. */
type Records = ReadonlyMap<string, string>
const recordsIn = ({ out }: Answer): Records => new Map(out.split("\n").filter(Boolean).map((line) => {
  const at = line.indexOf(" ")
  return at < 0 ? [line, ""] as const : [line.slice(0, at), line.slice(at + 1)] as const
}))
/** Git says "none" and "I can't" the same way here. Every repository has something in `core`, so without that it
 * didn't answer. */
const askRecords = ({ git }: Pick<Tools, "git">, root: string) => git(root, "config", "--get-regexp", "^(core\\..*|branch\\..*\\.(target|thread)|adeptus-code\\..*\\.(target|branch))$")
/** Asks again for a few seconds while git doesn't answer. */
const insist = { while: ({ ok }: Answer) => !ok, times: 10, schedule: Schedule.spaced("300 millis") }
const readRecords = (tools: Pick<Tools, "git">, root: string): Effect.Effect<Records> => Effect.map(Effect.repeat(askRecords(tools, root), insist), recordsIn)
const targetIn = (records: Records, branch: string) => records.get(`branch.${branch}.target`) ?? ""
/** The branch that the conversation of thread `lead` goes into, as it was when that began, or "" when nothing says
 * so any more. It is never guessed: a merge into another branch is worse than none. */
const goalIn = (records: Records, lead: string, branch: string) =>
  records.get(recordOf(lead, "target")) ?? (belongsIn(records, lead, branch) ? targetIn(records, branch) : "")
/** Whether `branch` is still the one of the conversation that thread `lead` leads. Once that is deleted, another
 * one can get the same name. The first conversations were only recorded with their branch. */
const belongsIn = (records: Records, lead: string, branch: string) => {
  const own = records.get(recordOf(lead, "branch"))
  return own !== undefined ? own === branch : records.get(`branch.${branch}.thread`) === lead
}
const belongs = (tools: Pick<Tools, "git">, root: string, lead: string, branch: string) => Effect.map(readRecords(tools, root), (records) => belongsIn(records, lead, branch))

/** The conversations' branches, by the thread that leads each. */
const leadsIn = (records: Records) => {
  const found = [...records].flatMap(([key, value]) => {
    const [, branch] = /^branch\.(.*)\.thread$/.exec(key) ?? []
    const [, lead] = /^adeptus-code\.(.*)\.branch$/.exec(key) ?? []
    return branch !== undefined ? [{ own: false, entry: [value, branch] as const }] : lead !== undefined ? [{ own: true, entry: [lead, value] as const }] : []
  })
  return new Map([...found.filter(({ own }) => !own), ...found.filter(({ own }) => own)].map(({ entry }) => entry))
}

/** The commit that the worktree `cwd` is in the middle of merging, if it is. Its file says so without a call of git. */
const mergeHead = Effect.fnUntraced(function* ({ git, files }: Tools, cwd: string) {
  const link = yield* Effect.orElseSucceed(files.readFileString(join(cwd, ".git")), () => "")
  const dir = /^gitdir: (.+)$/m.exec(link)?.[1]
  if (dir !== undefined) return (yield* Effect.orElseSucceed(files.readFileString(join(resolve(cwd, dir), "MERGE_HEAD")), () => "")).split("\n")[0] || undefined
  const { ok, out } = yield* git(cwd, "rev-parse", "--verify", "--quiet", "MERGE_HEAD")
  return ok ? out : undefined
})

/** The commit that `one` and `other`, both whole hashes, have in common, or "". Two commits always have the same one. */
const mergeBase = Effect.fnUntraced(function* ({ git, bases }: Pick<Tools, "git" | "bases">, root: string, one: string, other: string) {
  if (one === other) return one
  const key = one + " " + other
  const known = bases.get(key)
  if (known !== undefined) return known
  const { ok, out } = yield* git(root, "merge-base", one, other)
  if (!ok) return ""
  // Each commit on the main branch adds one for every worktree.
  if (bases.size >= 5000) bases.clear()
  bases.set(key, out)
  return out
})

/** A branch's name for a conversation called `title`, such as "ship-the-settings-page", or "" when its first
 * line has no letters that a branch can have. */
export const branchName = (title: string) => {
  const words = title.trim().split("\n")[0]!.normalize("NFKD").replace(/[\u0300-\u036f'’]/g, "").toLowerCase().match(/[a-z0-9]+/g) ?? []
  let name = words[0]?.slice(0, 40) ?? ""
  for (const word of words.slice(1)) {
    if (name.length + 1 + word.length > 40) break
    name += "-" + word
  }
  return name
}

/** Whether the process `pid` still runs. */
const runs = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // A sandbox can hide one that does.
    return (error as NodeJS.ErrnoException).code !== "ESRCH"
  }
}

/** Whether a git runs in the folder `cwd` now, also one that nobody waits for any more. Where that can't be told,
 * it does. */
const gitRuns = Effect.fnUntraced(function* (cwd: string) {
  const folder = yield* Effect.promise(() => realpath(cwd).catch(() => cwd))
  return yield* Effect.callback<boolean>((resume) => {
    execFile("lsof", ["-w", "-a", "-c", "git", "-d", "cwd", "-Fn"], { env: { ...process.env, PATH: `${process.env.PATH}:/usr/sbin` } }, (error, out) =>
      // It also ends with 1 when it finds none.
      resume(Effect.succeed((error !== null && error.code !== 1) || out.split("\n").some((line) => line === "n" + folder || line.startsWith("n" + folder + sep)))))
  })
})

/** Folders that a tool fills, and can fill again, and files that nobody wrote. */
const madeAgain = /^(node_modules|dist|build|coverage|\.cache|\.vite|\.vp|\.turbo|\.next|\.cloudflare|\.adeptus|__pycache__|\.DS_Store|Thumbs\.db|.*\.tsbuildinfo)$/

/** A file or folder can't be read. */
class Unreadable extends Schema.TaggedError<Unreadable, { readonly brand: unique symbol }>()("Unreadable", { cause: Schema.Defect() }) {}
const reading = <A>(read: () => Promise<A>) => Effect.tryPromise({ try: read, catch: (cause) => new Unreadable({ cause }) })

/** What is at `path` in the folder `cwd` and isn't the same in the folder `root`: the file, or in a folder, whatever
 * differs there. */
const onlyIn = Effect.fnUntraced(function* (cwd: string, root: string, path: string): Effect.fn.Return<ReadonlyArray<string>, Unreadable> {
  if (madeAgain.test(basename(path))) return []
  const [here, there] = [join(cwd, path), join(root, path)]
  const [mine, theirs] = [yield* reading(() => lstat(here)), yield* Effect.promise(() => lstat(there).catch(() => undefined))]
  if (mine.isDirectory()) {
    const inside = (yield* Effect.forEach(yield* reading(() => readdir(here)), (name) => onlyIn(cwd, root, join(path, name)), { concurrency: "unbounded" })).flat()
    return theirs === undefined && inside.length > 0 ? [path] : inside
  }
  const same = mine.isSymbolicLink()
    ? theirs?.isSymbolicLink() === true && (yield* reading(() => readlink(here))) === (yield* reading(() => readlink(there)))
    : mine.isFile() && theirs?.isFile() === true && mine.size === theirs.size && (yield* Effect.promise(() => Promise.all([readFile(here), readFile(there)]).then(([a, b]) => a.equals(b), () => false)))
  return same ? [] : [path]
})

/** Whether something listens on `port` of this machine. */
const listens = (port: number) => Effect.callback<boolean>((resume) => {
  const socket = connect(port, "localhost")
  const answer = (used: boolean) => {
    socket.destroy()
    resume(Effect.succeed(used))
  }
  socket.once("connect", () => answer(true))
  socket.once("error", () => answer(false))
})

interface Merge { readonly commit: string; readonly base?: string | undefined }
/** Which of `commits` git still has, in one call. */
export const knownCommits = Effect.fnUntraced(function* (commits: ReadonlyArray<string>, root = process.cwd()): Effect.fn.Return<ReadonlySet<string>, never, Git> {
  if (commits.length === 0) return new Set()
  const { run: git } = yield* Git
  // One line for each, in the same order.
  const lines = (yield* git(root, ["cat-file", "--batch-check=%(objecttype)"], commits.map((commit) => commit + "^{commit}\n").join(""))).out.split("\n")
  return new Set(commits.filter((_, index) => lines[index] === "commit"))
})

/** What each of a builder's merges into `target` added, as the commits before and after, oldest first.
 * A log from before merges kept their base doesn't have it, but git remembers for a while where a branch
 * was. Without both commits, what was merged can't be told any more. `there` are
 * the commits of `made` that git has, if that was asked. */
export const mergeRanges = Effect.fnUntraced(function* (made: ReadonlyArray<Merge>, target: string, root = process.cwd(), there?: ReadonlySet<string>) {
  const { run: git } = yield* Git
  const old = made.some(({ base }) => base === undefined) && target !== ""
  // Newest first.
  const moves = old ? (yield* git(root, ["log", "-g", "--format=%H", "refs/heads/" + target, "--"])).out.split("\n").filter(Boolean) : []
  const ranges = made.map(({ commit, base }) => {
    const at = moves.findIndex((move) => move.startsWith(commit))
    return { commit, from: base ?? (at < 0 ? undefined : moves[at + 1]) }
  })
  const known = there !== undefined && !old ? there : yield* knownCommits(ranges.flatMap(({ commit, from }) => from === undefined ? [] : [commit, from]), root)
  return ranges.map(({ commit, from }) => from !== undefined && known.has(from) && known.has(commit) ? { commit, from } : { commit })
})

/** What each worktree is on, by the name of its folder. Git fails while another one removes the last of them, so it
 * is asked again. */
const askPlaces = ({ git }: Pick<Tools, "git">, root: string) => git(root, "worktree", "list", "--porcelain", "-z").pipe(
  Effect.repeat({ while: ({ ok }) => !ok, times: 3, schedule: Schedule.spaced("50 millis") }))
const placesOf = (tools: Pick<Tools, "git">, root: string) => Effect.map(askPlaces(tools, root), placesIn)
const placesIn = ({ out }: Answer) => new Map(out.split("\0\0").flatMap((block) => {
  const field = (name: string) => block.split("\0").find((line) => line.startsWith(name + " "))?.slice(name.length + 1)
  const [folder, commit] = [field("worktree"), field("HEAD")]
  return folder === undefined || commit === undefined ? [] : [[basename(folder), { commit, branch: field("branch")?.replace(/^refs\/heads\//, "") }] as const]
}))

/** The worktrees on disk, each with the commit its changes are counted from, the one it is at, and whether it is a
 * conversation's. */
export const openWorktrees = (root = process.cwd()) =>
  Effect.gen(function* () {
    const tools = yield* makeTools
    const { git, files, exists } = tools
    const ids = yield* Effect.orElseSucceed(files.readDirectory(join(root, worktreesDir)), (): Array<string> => [])
    if (ids.length === 0) return []
    // Git tells these of all worktrees at once. Only the commit that two branches have in common is asked one by one.
    const [records, places, refs] = yield* Effect.all([
      readRecords(tools, root), placesOf(tools, root),
      git(root, "for-each-ref", "--format=%(refname:lstrip=2) %(objectname)", "refs/heads"),
    ], { concurrency: 3 })
    const branches = leadsIn(records)
    const tips = new Map(refs.out.split("\n").map((line) => line.split(" ") as [string, string]))
    const found = yield* Effect.forEach(ids, (id) =>
      Effect.gen(function* () {
        const cwd = pathOf(root, id)
        const head = places.get(id)?.commit
        if (head === undefined || !(yield* exists(join(cwd, ".git")))) return []
        const target = tips.get(branches.has(id) ? goalIn(records, id, branches.get(id)!) : targetIn(records, branchOf(id)))
        // While it resolves a conflict, its files also hold the target's changes, which aren't its own.
        const base = (yield* mergeHead(tools, cwd)) ?? (target === undefined ? "" : yield* mergeBase(tools, root, head, target))
        return base ? [{ id, cwd, base, head, leads: branches.has(id) }] : []
      }), { concurrency: 8 })
    return found.flat()
  })

/** The files in `cwd` with a conflict that isn't resolved: git still lists it, or a merge that isn't
 * in `target` yet conflicted there and its markers remain, even if they were committed. Markers in any
 * other file, such as a guide that shows some, are its own text. */
const conflictsIn = Effect.fnUntraced(function* ({ git, files }: Tools, cwd: string, target: string) {
  const names = ({ out }: Answer) => out.split("\0").filter(Boolean)
  const unmerged = names(yield* git(cwd, "diff", "--name-only", "--diff-filter=U", "-z"))
  const made = (yield* git(cwd, "rev-list", "--merges", "--parents", `refs/heads/${target}..HEAD`)).out.split("\n").filter(Boolean)
  const merges = made.map((line) => line.split(" ").slice(1, 3))
  if ((yield* git(cwd, "rev-parse", "--verify", "--quiet", "MERGE_HEAD")).ok) merges.push(["HEAD", "MERGE_HEAD"])
  // Merging the same commits again, without touching any file, names what conflicted. A tree comes first.
  const conflicted = yield* Effect.forEach(merges, (sides) =>
    Effect.map(git(cwd, "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", ...sides), (answer) => names(answer).slice(1)))
  const marked = yield* Effect.filter([...new Set(conflicted.flat())], (path) =>
    files.readFileString(join(cwd, path)).pipe(
      Effect.map((text) => /^<{7} [^]*^={7}$[^]*^>{7} /m.test(text.replaceAll("\r", ""))),
      Effect.orElseSucceed(() => false),
    ))
  return [...new Set([...unmerged, ...marked])]
})

/** How the reason ends when work is held back by a conflict, and only then. */
export const resolveMarkers = " The conflict markers are in its worktree: resolve them, then git add and git commit."

/** How the reason starts when only edits in the conversation's worktree were in the way. The server tries
 * again by itself once they are gone. */
export const inTheWay = "Its commander has uncommitted changes in the way"

/** The conversation that a builder belongs to: the thread that leads it, and its branch. */
export interface Into {
  readonly lead: string
  readonly branch: string
}

/** Why a conversation can't be merged when the branch that it goes into, `target`, is gone. */
export const noTarget = (target: string | undefined) => target ? `The branch that it goes into, ${target}, isn't there any more. Was it renamed? Give it that name back to merge this.` : "Nothing says any more which branch it goes into."

/** Where a conversation's worktree is, and what its agents must know of it. */
export interface Home {
  readonly cwd: string
  readonly root: string
  readonly branch: string
  readonly target: string
  /** The port that is this worktree's own. */
  readonly port?: number | undefined
  /** Where the project's DevTools answer on that port, if it has them. */
  readonly devtools?: string | undefined
}

/** What git says of a conversation. */
export interface Facts {
  /** Why nothing here may be believed: git failed, and said this. */
  readonly doubt?: string
  readonly target: string
  /** The newest commits of its branch and of the target. */
  readonly head: string | undefined
  readonly main: string | undefined
  readonly ahead: number
  readonly behind: number
  /** Whether its worktree is on the branch with nothing uncommitted. One that was removed is. */
  readonly clean: boolean
  /** Lines against the target, committed or not. */
  readonly added: number
  readonly removed: number
  /** Which of its merges are on the target. */
  readonly landed: ReadonlyArray<string>
  /** Its builders with commits that it doesn't have, and the branches that those are on. */
  readonly left: ReadonlyArray<string>
  readonly leftOn?: ReadonlyArray<string>
}

/** What git says of all branches at once. */
export interface Survey {
  /** As in `Facts`. */
  readonly doubt?: string | undefined
  /** The newest commit of each branch. */
  readonly heads: ReadonlyMap<string, string>
  /** What the worktree of each thread is on. */
  readonly places: ReadonlyMap<string, { readonly commit: string; readonly branch: string | undefined }>
  readonly targetFor: (lead: string, branch: string) => string
  /** How many commits each conversation's branch and its target have that the other doesn't, by the newest commits
   * of the two. */
  readonly apart: ReadonlyMap<string, readonly [ahead: number, behind: number]>
  /** Which of the conversations' merges each target has. */
  readonly landed: ReadonlyMap<string, ReadonlyArray<string>>
}

/** What the checks said of a conversation as a whole. */
export interface Checked {
  readonly ok: boolean
  readonly head: string
  readonly main: string
  readonly reason?: string
  readonly checks?: ReadonlyArray<Check>
}

/** The files that say which packages a project needs. */
const packageFiles = /(^|\/)(package(-lock)?\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/

/** What became of a builder's finished work. */
export interface Landed {
  readonly ok: boolean
  /** The commit the target branch moved to. Without one, there was nothing to merge. */
  readonly commit?: string
  /** Where the target branch was before, so what is between the two is the builder's work and no other. */
  readonly base?: string
  readonly reason?: string
  /** The checks that ran, when one of them failed. */
  readonly checks?: ReadonlyArray<Check>
}

export interface WorktreesOptions {
  readonly root?: string
  /** The commands that must pass before work is merged, or before a conversation's next builder starts. */
  readonly checks?: ReadonlyArray<ReadonlyArray<string>>
}

/** The merge commit of a conversation, and what it changes. */
interface Merged { readonly commit: string; readonly added: number; readonly removed: number; readonly packages: boolean }
/** Whether the target has it now, or else why not: `moved` when the target went on meanwhile. */
interface Arrived { readonly ok: boolean; readonly moved?: boolean; readonly reason?: string }
interface Delivered extends Arrived { readonly made?: Merged }

export const makeWorktrees = ({ root = process.cwd(), checks = [["npm", "run", "typecheck"], ["npm", "test"]] }: WorktreesOptions = {}) =>
  Effect.gen(function* () {
    const tools = yield* makeTools
    const { git, files, exists } = tools
    // One merge at a time: each is checked against the work merged before it.
    const merging = yield* Semaphore.make(1)
    // The same for each conversation, by the thread that leads it, so that one never waits for another's checks.
    const joining = new Map<string, Semaphore.Semaphore>()
    const path = (id: string) => pathOf(root, id)
    /** Builder `id`'s link to the dependencies, and the folder it leads to. Claude Code allows a
     * read through a link only when its rules match both. */
    const modules = (id: string, lead?: string) => [path(id), ...(lead === undefined || lead === id ? [] : [path(lead)]), root].map((dir) => join(dir, "node_modules"))
    const clean = (cwd: string) => Effect.map(git(cwd, "status", "--porcelain"), ({ ok, out }) => ok && out === "")

    // Asked of git, since a merge resolved to the builder's own side leaves a clean status.
    const midMerge = (cwd: string) => Effect.map(git(cwd, "rev-parse", "--verify", "--quiet", "MERGE_HEAD"), ({ ok }) => ok)

    /** The branch that is checked out at `cwd`, or "" for none. Git's own short name isn't one once a tag has it too. */
    const branchAt = (cwd: string) => Effect.map(git(cwd, "symbolic-ref", "HEAD"), ({ out }) => out.replace(/^refs\/heads\//, ""))
    const currentBranch = Effect.filterOrFail(branchAt(root), (out) => out !== "", () => new Refused({ message: "The main checkout isn't on a branch, so a builder has nowhere to merge its work." }))

    // Every read of the thread list names each builder's target, so git is asked once, also when it
    // has none. Only `aim` changes it.
    const targets = new Map<string, string>()
    // The first time, the page wants to know them all.
    const recorded = yield* Effect.cached(readRecords(tools, root))

    /** Git refuses while someone else writes its config, as when several builders start at once, so it
     * tries again. */
    const configure = (key: string, value: string) => git(root, "config", key, value).pipe(
      Effect.flatMap((set) => (set.ok ? Effect.void : Effect.fail(new Refused({ message: "Could not record where its work goes: " + said(set) })))),
      Effect.retry({ schedule: Schedule.spaced("50 millis"), times: 60 }),
    )
    /** Records the conversation that thread `lead` leads. */
    const enter = Effect.fnUntraced(function* (lead: string, branch: string, target: string) {
      yield* configure(recordOf(lead, "target"), target)
      yield* configure(recordOf(lead, "branch"), branch)
      yield* configure(`branch.${branch}.target`, target)
      yield* configure(`branch.${branch}.thread`, lead)
    })
    /** Records that builder `id`'s work goes to `branch`, or else to the one the main checkout is on. */
    const aim = Effect.fnUntraced(function* (id: string, branch?: string) {
      const name = branch ?? (yield* currentBranch)
      yield* configure(`branch.${branchOf(id)}.target`, name)
      targets.set(id, name)
      return name
    })
    /** Where builder `id`'s work goes. A builder from before `aim` tried again can have no record. One of a
     * conversation always goes to the `branch` of that. */
    const aimed = (id: string, branch?: string) => Effect.filterOrElse(targetOf(tools, root, branchOf(id)), (name) => name !== "" && (branch === undefined || name === branch), () => aim(id, branch))

    // Two worktrees made at once may not get the same port.
    const numbering = yield* Semaphore.make(1)
    /** Gives `branch`'s worktree a port that nothing uses, and keeps it for as long as the folder is there. */
    const number = (branch: string) => Effect.gen(function* () {
      if ((yield* git(root, "config", `branch.${branch}.port`)).ok) return
      const taken = new Set((yield* git(root, "config", "--get-regexp", "^branch\\..*\\.port$")).out.split("\n").map((line) => Number(line.split(" ")[1])))
      for (let port = 5400; port < 6000; port++) {
        if (taken.has(port) || (yield* listens(port))) continue
        return yield* configure(`branch.${branch}.port`, String(port))
      }
    }).pipe(Semaphore.withPermit(numbering), Effect.ignore)

    /** The `.env` files of a checkout that git ignores, beside any file that it tracks. */
    const settingsIn = Effect.fnUntraced(function* (cwd: string) {
      const tracked = (yield* git(cwd, "ls-files", "-z")).out.split("\0").filter(Boolean)
      const found = yield* Effect.forEach(new Set([".", ...tracked.map((path) => dirname(path))]), (dir) =>
        Effect.map(Effect.orElseSucceed(files.readDirectory(join(cwd, dir)), (): Array<string> => []), (names) => names.filter((name) => name.startsWith(".env")).map((name) => join(dir, name))), { concurrency: 16 })
      return yield* Effect.filter(found.flat(), (name) => Effect.map(git(cwd, "check-ignore", "-q", "--", name), ({ ok }) => ok))
    })
    /** Gives the new worktree `cwd` what git doesn't copy from the checkout `source`: a link to its packages, and
     * its settings. */
    const furnish = Effect.fnUntraced(function* (cwd: string, source: string, branch: string) {
      const packages = join(source, "node_modules")
      if (yield* exists(packages)) yield* Effect.ignore(files.symlink(packages, join(cwd, "node_modules")))
      for (const name of yield* settingsIn(source)) {
        const to = join(cwd, name)
        if (yield* exists(to)) continue
        yield* files.copy(join(source, name), to).pipe(Effect.catch((error) => Effect.logWarning(`Could not copy ${name} to a worktree`, error.message)))
      }
      yield* number(branch)
    })

    /** The full path of a file that git keeps for the worktree `cwd` alone. */
    const gitFile = (cwd: string, name: string) => Effect.map(git(cwd, "rev-parse", "--path-format=absolute", "--git-path", name), ({ out }) => out)
    /** Removes the lock that a git left in `cwd` when it was ended in the middle of a commit, or every later commit
     * there fails. A lock that a git still holds, or that was made just now, stays. */
    const unlock = Effect.fnUntraced(function* (cwd: string) {
      const lock = yield* gitFile(cwd, "index.lock")
      const look = Effect.promise(() => lstat(lock).catch(() => undefined))
      const first = yield* look
      if (first === undefined) return
      yield* Effect.sleep(`${Math.max(0, Math.min(1000, first.mtimeMs + 1000 - (yield* Clock.currentTimeMillis)))} millis`)
      if (yield* gitRuns(cwd)) return
      const last = yield* look
      if (last?.ino === first.ino && last.mtimeMs === first.mtimeMs) yield* Effect.ignore(files.remove(lock, { force: true }))
    })
    /** Undoes a merge that the server itself began in `cwd` and didn't finish, because it was killed. Whoever needs
     * the merge then makes it again. One that an agent began, one with a conflict, and one that somebody has added
     * something to stay as they are. */
    const mend = Effect.fnUntraced(function* (cwd: string) {
      yield* unlock(cwd)
      const note = yield* gitFile(cwd, "adeptus-code-merging")
      const [head, theirs] = (yield* Effect.orElseSucceed(files.readFileString(note), () => "")).split(" ")
      if (!head || !theirs) return
      // The git that made it can still be at work.
      yield* gitRuns(cwd).pipe(Effect.repeat({ while: (runs) => runs, times: 40, schedule: Schedule.spaced("250 millis") }))
      const [now, merging] = [yield* git(cwd, "log", "-1", "--format=%H %P"), yield* git(cwd, "rev-parse", "--verify", "--quiet", "MERGE_HEAD")]
      const [commit = "", ...parents] = now.out.split(" ")
      // Git says only near the end that it merges. Before that, the index alone shows it. And without a server to
      // tell, it ends right after its commit, and still says that it merges.
      if ((commit === head || parents.join(" ") === `${head} ${theirs}`) && (!merging.ok || merging.out === theirs)) {
        const [whole, index] = [yield* git(cwd, "merge-tree", "--write-tree", "--no-messages", head, theirs), yield* git(cwd, "write-tree")]
        // What an abort does. Git keeps edits that aren't added, or refuses.
        if (whole.ok && index.ok && whole.out === index.out) yield* git(cwd, "reset", "--merge", "HEAD")
      }
      yield* Effect.ignore(files.remove(note, { force: true }))
    })

    /** The files in `cwd` that git ignores and that would be lost if what is checked out became `tree`. One that is
     * the same there isn't. A merge that only moves the branch on can be told to leave ignored files alone, but git
     * takes no notice of that for any other merge. */
    const covered = Effect.fnUntraced(function* (cwd: string, tree: string) {
      const names = ({ out }: Answer) => out.split("\0").filter(Boolean)
      const added = names(yield* git(cwd, "diff", "--no-renames", "--name-only", "--diff-filter=A", "-z", "HEAD", tree))
      if (added.length === 0) return []
      // A folder that is ignored as a whole is one name, with a slash at its end.
      const ignored = names(yield* git(cwd, "ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"))
      // On a Mac, two names that differ only in case are one file.
      const same = (name: string) => name.normalize("NFC").toLowerCase()
      const inside = added.map((path) => [path, same(path)] as const)
      /** Whether something else is where `path` goes. */
      const taken = Effect.fnUntraced(function* (path: string) {
        for (let end = path.indexOf("/"); ; end = path.indexOf("/", end + 1)) {
          const found = yield* Effect.promise(() => lstat(join(cwd, end < 0 ? path : path.slice(0, end))).catch(() => undefined))
          if (found === undefined) return false
          if (end >= 0 && found.isDirectory()) continue
          if (end >= 0 || !found.isFile()) return true
          const [mine, theirs] = [yield* git(cwd, "hash-object", "--", path), yield* git(cwd, "rev-parse", "--verify", "--quiet", `${tree}:${path}`)]
          return !mine.ok || mine.out !== theirs.out
        }
      })
      return yield* Effect.filter(ignored, Effect.fnUntraced(function* (entry) {
        const name = same(entry.replace(/\/$/, ""))
        for (const [path, low] of inside) if ((low === name || name.startsWith(low + "/") || low.startsWith(name + "/")) && (yield* taken(path))) return true
        return false
      }))
    })
    /** Runs a git `command` that makes what is checked out at `cwd` the same as `commit`. It refuses when that would
     * overwrite a file that git ignores. Git also does so when the file is the same, and then may go on. */
    const onto = Effect.fnUntraced(function* (cwd: string, commit: string, command: string, ...args: ReadonlyArray<string>) {
      const first = yield* git(cwd, command, "--no-overwrite-ignore", ...args)
      if (first.ok || !(yield* git(cwd, "rev-parse", "--verify", "--quiet", commit + "^{commit}")).ok || (yield* covered(cwd, commit)).length > 0) return first
      return yield* git(cwd, command, "--overwrite-ignore", ...args)
    })
    /** Merges `theirs` into what is checked out at `cwd`, unless that would overwrite a file there that isn't in
     * git: nothing could bring that back. */
    const bring = Effect.fnUntraced(function* (cwd: string, theirs: string, ...options: ReadonlyArray<string>) {
      const commit = yield* git(cwd, "rev-parse", "--verify", "--quiet", theirs + "^{commit}")
      const merge = onto(cwd, theirs, "merge", "--no-edit", ...options, theirs)
      if (!commit.ok || (yield* git(cwd, "merge-base", "--is-ancestor", commit.out, "HEAD")).ok) return yield* merge
      // The files as they will be. With a conflict it still starts with those.
      const tree = (yield* git(cwd, "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", "HEAD", commit.out)).out.split("\0")[0]!
      const lost = yield* covered(cwd, tree)
      if (lost.length > 0) return { ok: false, out: "", err: `it would overwrite ${lost.join(", ")} there, which git ignores, so nothing could bring that back. Move it away first.` } satisfies Answer
      // For `mend`, if the server is killed before the merge is done.
      const note = yield* gitFile(cwd, "adeptus-code-merging")
      yield* Effect.ignore(files.writeFileString(note, `${(yield* git(cwd, "rev-parse", "HEAD")).out} ${commit.out}`))
      return yield* merge.pipe(Effect.ensuring(Effect.ignore(files.remove(note, { force: true }))))
    })

    /** Makes builder `id`'s worktree, or brings the one it has up to date when nothing is in the way.
     * A conflict is undone, unless `keepConflict` leaves it for the builder to resolve. A builder of a
     * conversation starts from the branch of that one, `into`. */
    const open = Effect.fn("Worktrees.open")(function* (id: string, keepConflict = false, into?: Into) {
      const cwd = path(id)
      const branch = branchOf(id)
      // Without its conversation, it goes on alone.
      const alive = into === undefined || (yield* belongs(tools, root, into.lead, into.branch))
      if (yield* exists(join(cwd, ".git"))) {
        yield* mend(cwd)
        // Unfinished work, such as a conflict it was asked to resolve, stays as it is.
        if (!(yield* midMerge(cwd)) && (yield* clean(cwd))) {
          // It can have checked out another commit, to look at it or test it.
          // Its own branch is gone when it renamed that, and starts again from the same commit.
          if ((yield* branchAt(cwd)) !== branch && !(yield* onto(cwd, "refs/heads/" + branch, "switch", branch)).ok) yield* git(cwd, "switch", "-c", branch)
          if (!alive) return cwd
          const target = yield* aimed(id, into?.branch)
          const merged = yield* bring(cwd, "refs/heads/" + target, "-m", `Merge branch '${target}' into ${branchOf(id)}`)
          const kept = !merged.ok && keepConflict && (yield* conflictsIn(tools, cwd, target)).length > 0
          if (!merged.ok && !kept) yield* git(cwd, "merge", "--abort")
        }
        return cwd
      }
      yield* currentBranch
      yield* git(root, "worktree", "prune")
      const known = (yield* git(root, "show-ref", "--verify", "--quiet", "refs/heads/" + branch)).ok
      // First, so that no worktree is left without it.
      if (!alive && !known) return yield* new Refused({ message: "The conversation it belongs to was deleted, so there is nothing to start from." })
      if (alive) yield* known ? aimed(id, into?.branch) : aim(id, into?.branch)
      const added = yield* git(root, "worktree", "add", ...(known ? [cwd, branch] : ["-b", branch, cwd, ...(into === undefined ? [] : ["--no-track", "refs/heads/" + into.branch])]))
      if (!added.ok) return yield* new Refused({ message: "Could not make a worktree: " + said(added) })
      if (into !== undefined) {
        yield* furnish(cwd, alive ? path(into.lead) : root, branch)
        return cwd
      }
      // The checks need the dependencies, which git doesn't copy.
      const [link, target] = modules(id) as [string, string]
      if (yield* exists(target)) yield* Effect.ignore(files.symlink(target, link))
      return cwd
    }, Effect.uninterruptible)

    /** What builder `id`'s agent must know about a merge left unfinished in its worktree, if one is. */
    const unfinishedMerge = Effect.fn("Worktrees.unfinishedMerge")(function* (id: string) {
      const cwd = path(id)
      if (!(yield* midMerge(cwd))) return Option.none<string>()
      const target = yield* targetOf(tools, root, branchOf(id))
      const conflicts = yield* conflictsIn(tools, cwd, target)
      const found = conflicts.length > 0
        ? `, with conflicts in ${conflicts.join(", ")}. As part of your work, resolve the conflict markers, then git add and git commit.`
        : ", with no conflicts left to resolve. As part of your work, git commit it."
      return Option.some(`Note from the server: your worktree has an unfinished merge of ${target}${found} Don't run git merge, and don't abort this one.`)
    })

    const target = (id: string) => Effect.suspend(() => {
      const known = targets.get(id)
      return known !== undefined ? Effect.succeed(known) : Effect.tap(Effect.flatMap(recorded, (all) => {
        const name = all.get(`branch.${branchOf(id)}.target`)
        return name === undefined ? targetOf(tools, root, branchOf(id)) : Effect.succeed(name)
      }), (name) => Effect.sync(() => {
        // `aim` may have recorded one while git answered.
        if (!targets.has(id)) targets.set(id, name)
      }))
    })

    /** Runs one check. If it fails, answers with the end of its output and the first error in it. */
    const failure = (command: ReadonlyArray<string>, cwd: string) =>
      Effect.scoped(
        Effect.gen(function* () {
          const child = yield* agentProcess(command, cwd, 1000)
          let output = ""
          let error: string | undefined
          let line = ""
          const keep = (chunk: unknown) => {
            output = (output + chunk).slice(-3000)
            if (error !== undefined) return
            const lines = (line + chunk).split("\n")
            line = lines.pop()!.slice(-3000)
            error = lines.find(namesError)
          }
          child.stdout.on("data", keep)
          child.stderr.on("data", keep)
          child.stdin.end()
          const passed = yield* Effect.callback<boolean>((resume) => {
            child.once("error", (error) => {
              keep(error.message)
              resume(Effect.succeed(false))
            })
            child.once("close", (code) => resume(Effect.succeed(code === 0)))
          }).pipe(Effect.timeoutOption("10 minutes"))
          if (Option.isNone(passed)) return Option.some({ reason: `\`${command.join(" ")}\` did not finish in 10 minutes.`, error })
          return passed.value ? Option.none() : Option.some({ reason: `\`${command.join(" ")}\` failed:\n${output.trim()}`, error: error ?? (namesError(line) ? line : undefined) })
        }),
      )

    const held = (reason: string): Landed => ({ ok: false, reason })
    /** Runs all checks in `cwd`, and answers with what to say of the first that fails. */
    const runChecks = Effect.fnUntraced(function* (cwd: string, ran: Array<Check>, restore: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>) {
      for (const check of checks) {
        const failed = yield* restore(failure(check, cwd))
        const command = check.join(" ")
        if (Option.isSome(failed)) return { ...held(failed.value.reason), checks: [...ran, { command, ok: false, error: failed.value.error?.trim().slice(0, 500) }] } satisfies Landed
        ran.push({ command, ok: true })
      }
    })
    // The markers stay for the builder, who may edit, add and commit, but not merge.
    const conflicted = (target: string, files: ReadonlyArray<string>) =>
      held(`It conflicts with ${target} in ${files.join(", ")}.${resolveMarkers}`)

    /** Runs `use` while nobody else moves the checkout at `cwd`, also in another copy of this app. Git alone keeps
     * the branch right, but of two merges at once, the one it refuses can already have written its files. */
    const alone = <A, E, R>(cwd: string, use: Effect.Effect<A, E, R>) => Effect.gen(function* () {
      const lock = resolve(cwd, (yield* git(cwd, "rev-parse", "--git-path", "adeptus-code-merge.lock")).out)
      const take = Effect.gen(function* () {
        const wrote = yield* Effect.result(files.writeFileString(lock, String(process.pid), { flag: "wx" }))
        // Where it can't be written at all, git says why the merge can't be either.
        if (Result.isSuccess(wrote) || wrote.failure.reason._tag !== "AlreadyExists") return true
        // A copy that was killed leaves it behind. One step takes seconds, so an old one is nobody's either.
        const holder = Number(yield* Effect.orElseSucceed(files.readFileString(lock), () => ""))
        const since = yield* Effect.option(files.stat(lock))
        const now = yield* Clock.currentTimeMillis
        const age = Option.flatMap(since, ({ mtime }) => mtime).pipe(Option.map((at) => now - at.getTime()), Option.getOrElse(() => 0))
        if (age > 120_000 || (holder > 0 && !runs(holder))) yield* Effect.ignore(files.remove(lock))
        return false
      })
      yield* take.pipe(Effect.repeat({ until: (taken) => taken, schedule: Schedule.spaced("50 millis") }))
      // The hooks of a commit can take longer than a lock may be old.
      const renew = Effect.flatMap(DateTime.nowAsDate, (now) => Effect.ignore(files.utimes(lock, now, now)))
      const renewing = yield* Effect.forkChild(Effect.interruptible(Effect.forever(Effect.delay(renew, "30 seconds"))))
      return yield* use.pipe(Effect.ensuring(Effect.andThen(Fiber.interrupt(renewing), Effect.ignore(files.remove(lock)))))
    }).pipe(Effect.uninterruptible)

    const forward = (cwd: string, commit: string) => onto(cwd, commit, "merge", "--ff-only", "--no-autostash", commit).pipe(
      Effect.repeat({ schedule: Schedule.spaced("250 millis"), times: 20, while: ({ ok, err }) => !ok && /index\.lock|cannot lock ref/i.test(err) }))
    /** Moves the checkout at `cwd` on to `commit`, which contains what it is on. Git refuses instead of
     * overwriting an edit or an ignored file there, and instead of leaving out a commit that arrived meanwhile. An
     * agent or a person can be running git there at the same moment. */
    const advance = (cwd: string, commit: string) => alone(cwd, forward(cwd, commit))

    /** Merges builder `id`'s commits into the branch it started from, once they pass the checks
     * together with everything already there. The target is left alone unless all of it works.
     * Only waiting and the checks can be interrupted, so a merge is never cut in half: `restore`
     * is from the caller's `uninterruptibleMask`. A builder of a conversation merges `into` that one's branch. */
    const land = (id: string, restore: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>, into?: Into) => {
      const lead = into?.lead ?? ""
      const attempt = Effect.gen(function* () {
        const cwd = path(id)
        if (!(yield* exists(join(cwd, ".git")))) return held("Its worktree is gone.")
        if (into !== undefined && !(yield* belongs(tools, root, lead, into.branch))) return held(`The conversation it belongs to was deleted, so nothing was merged. Its work stays on its branch, ${branchOf(id)}.`)
        yield* mend(cwd)
        const found = yield* Effect.result(aimed(id, into?.branch))
        if (Result.isFailure(found)) return held(found.failure.message)
        const target = found.success
        // Where the target is checked out.
        const home = lead === "" ? root : path(lead)
        if (lead !== "" && !(yield* exists(join(home, ".git")))) return held(`The conversation it belongs to has no worktree any more. Its work stays on its branch, ${branchOf(id)}.`)
        // Another commit that it checked out isn't its work.
        if ((yield* branchAt(cwd)) !== branchOf(id)) {
          // Named, since a commit on no branch can't be found again once the worktree leaves it.
          const { out: commit } = yield* git(cwd, "rev-parse", "--short", "HEAD")
          return held(`Its worktree isn't on its own branch, ${branchOf(id)}, but at commit ${commit}, so nothing was merged. If that commit has the work, switch to ${branchOf(id)} and run git merge ${commit} there.`)
        }
        const unresolved = yield* conflictsIn(tools, cwd, target)
        if (unresolved.length > 0) return conflicted(target, unresolved)
        if (!(yield* clean(cwd))) return held("It left uncommitted changes. They need to be committed, or undone.")
        const ahead = yield* git(cwd, "rev-list", "--count", `refs/heads/${target}..HEAD`)
        if (!ahead.ok) return held(said(ahead))
        if (ahead.out === "0") return { ok: true } satisfies Landed

        // The target can move while the checks run, say by a commit from the Changes panel.
        for (let tries = 0; tries < 3; tries++) {
          const merged = yield* bring(cwd, "refs/heads/" + target, "-m", `Merge branch '${target}' into ${branchOf(id)}`)
          if (!merged.ok) {
            const conflicts = yield* conflictsIn(tools, cwd, target)
            if (conflicts.length > 0) return conflicted(target, conflicts)
            yield* git(cwd, "merge", "--abort")
            return held(`${target} could not be merged into it: ${said(merged)}`)
          }
          const ran: Array<Check> = []
          const failed = yield* runChecks(cwd, ran, restore)
          if (failed !== undefined) return failed
          // What was checked is what is merged, so a check may not leave edits behind.
          if (!(yield* clean(cwd))) return held("The checks changed files that git tracks. Commit those changes, or undo them.")
          const commit = (yield* git(cwd, "rev-parse", "HEAD")).out
          if ((yield* branchAt(home)) !== target) return held(`${lead === "" ? "The main checkout" : "The commander's worktree"} is no longer on ${target}. Switch it back to merge this work.`)
          const base = (yield* git(home, "rev-parse", "HEAD")).out
          const moved = yield* lead === "" ? alone(root, onto(root, commit, "merge", "--ff-only", commit)) : advance(home, commit)
          if (moved.ok) return { ok: true, commit: commit.slice(0, 7), base } satisfies Landed
          const behind = (yield* git(root, "merge-base", "--is-ancestor", "refs/heads/" + target, commit)).ok
          if (behind && lead !== "") return held(`${inTheWay}, so its work waits on its branch, ${branchOf(id)}. Once those are committed or undone and that turn is over, the server merges it: ${said(moved)}`)
          if (behind) return held(`The main checkout has uncommitted changes in the way: ${said(moved)}`)
        }
        return held(`${target} kept changing while the checks ran. Try again.`)
      })
      return Effect.suspend(() => {
        const lock = lead === "" ? merging : joining.get(lead) ?? Semaphore.makeUnsafe(1)
        if (lead !== "") joining.set(lead, lock)
        return Effect.acquireUseRelease(
          restore(Semaphore.take(lock, 1)),
          () => attempt,
          () => Semaphore.release(lock, 1),
        )
      })
    }

    /** Commits what a deleted thread, or one that is set aside, left in `cwd`. Its agent was just stopped, so a git of it can still be at work
     * there for a moment, or have left its lock behind. */
    const save = Effect.fnUntraced(function* (cwd: string, title = "Unfinished work of a deleted thread") {
      for (let tries = 1; ; tries++) {
        const added = yield* git(cwd, "add", "-A")
        const saved = added.ok ? yield* git(cwd, "commit", "--no-verify", "-m", title) : added
        if (saved.ok || tries === 10 || !saved.err.includes("index.lock")) return saved
        yield* unlock(cwd)
        yield* Effect.sleep("400 millis")
      }
    })

    /** Sees to it that a branch with the name of helper `id` has the commit it has checked out, unless the conversation
     * that it worked for has that. Whose work is left is told by those names, and it can have renamed its branch. */
    const signed = Effect.fnUntraced(function* (cwd: string, id: string, { lead, branch }: Into) {
      const own = branchOf(id)
      const there = yield* git(cwd, "for-each-ref", "--format=%(refname:lstrip=2)", "--contains", "HEAD", "refs/heads")
      const target = yield* targetFor(lead, branch)
      if (there.ok && there.out.split("\n").some((name) => name === own || name.startsWith(own + "-") || name === branch || name === target)) return true
      for (let nth = 1; nth < 50; nth++) if ((yield* git(cwd, "branch", "--no-track", nth === 1 ? own : `${own}-${nth}`, "HEAD")).ok) return true
      yield* Effect.logWarning(`Kept ${cwd}: its commit could not be given a branch.`)
      return false
    })

    /** Sees to it that a branch has the commit that thread `id` has checked out, before its folder goes: without one
     * it can't be found again. One that it only looked at is on a branch already. */
    const anchor = Effect.fnUntraced(function* (cwd: string, id: string, branch: string, into?: Into) {
      if (into !== undefined && !(yield* signed(cwd, id, into))) return false
      if ((yield* git(cwd, "for-each-ref", "--count=1", "--format=%(refname)", "--contains", "HEAD", "refs/heads", "refs/remotes", "refs/tags")).out !== "") return true
      const name = branch === branchOf(id) ? branch + "-detached" : `${branch}-${id.slice(0, 8)}`
      for (let nth = 1; nth < 50; nth++) if ((yield* git(cwd, "branch", nth === 1 ? name : `${name}-${nth}`, "HEAD")).ok) return true
      yield* Effect.logWarning(`Kept ${cwd}: its commit is on no branch.`)
      return false
    })

    /** What only the folder `cwd` has: files that git ignores and the main folder doesn't have as they are here,
     * and other repositories in it, of which a commit has only the number. */
    const precious = Effect.fnUntraced(function* (cwd: string) {
      const names = ({ out }: Answer) => out.split("\0").filter(Boolean)
      const ignored = names(yield* git(cwd, "ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z")).map((name) => name.replace(/\/$/, ""))
      const inner = names(yield* git(cwd, "ls-files", "--stage", "-z")).filter((line) => line.startsWith("160000 ")).map((line) => line.slice(line.indexOf("\t") + 1))
      const apart = yield* Effect.filter(inner, (name) => exists(join(cwd, name, ".git")))
      const found = yield* Effect.forEach(ignored.filter((name) => !name.split("/").some((part) => madeAgain.test(part))), (name) =>
        // What can't be read is there.
        Effect.orElseSucceed(onlyIn(cwd, root, name), () => [name]), { concurrency: 8 })
      const all = [...new Set([...found.flat(), ...apart])]
      // Git names a folder and also what is in it.
      return all.filter((name) => !all.some((other) => name.startsWith(other + "/")))
    })
    /** Moves those of thread `id`, which is being deleted, to a folder beside the worktrees. Answers with their names, or
     * with nothing when its own folder has to stay. */
    const rescue = Effect.fnUntraced(function* (cwd: string, id: string) {
      const names = yield* precious(cwd)
      if (names.length === 0) return names
      let to = join(root, keptDir, id)
      for (let nth = 2; yield* exists(to); nth++) to = join(root, keptDir, `${id}-${nth}`)
      const moved = yield* Effect.result(Effect.forEach(names, (name) =>
        Effect.andThen(files.makeDirectory(dirname(join(to, name)), { recursive: true }), files.rename(join(cwd, name), join(to, name))), { discard: true }))
      if (Result.isFailure(moved)) {
        yield* Effect.logWarning(`Kept ${cwd}: files that git ignores could not be moved to ${to}.`, moved.failure.message)
        return undefined
      }
      yield* Effect.logWarning(`Moved what git ignores in the folder of deleted thread ${id} to ${to}: ${names.join(", ")}`)
      return names
    })

    /** Takes the worktree `cwd` of the deleted thread `id` away, once its commits are on a branch and what git ignores
     * is safe. What was just stopped can still write a file: git refuses then, so that is saved too. Answers
     * whether the folder is gone. */
    const vacate = Effect.fnUntraced(function* (cwd: string, id: string, branch: string, into?: Into) {
      const names = ({ out }: Answer) => out.split("\0").filter(Boolean)
      let gone: Answer | undefined
      for (let tries = 1; tries <= 10; tries++) {
        if (!(yield* clean(cwd)) || (yield* midMerge(cwd))) {
          const saved = yield* save(cwd)
          // Better a leftover folder than lost work.
          if (!saved.ok) {
            yield* Effect.logWarning(`Kept ${cwd}: its changes could not be saved.`, said(saved))
            return false
          }
        }
        if (!(yield* anchor(cwd, id, branch, into))) return false
        const moved = yield* rescue(cwd, id)
        if (moved === undefined) return false
        // Another repository that was moved away leaves a change behind, which is no work of anybody.
        const changed = [...names(yield* git(cwd, "diff", "--no-renames", "--name-only", "-z", "HEAD")), ...names(yield* git(cwd, "ls-files", "--others", "--exclude-standard", "-z"))]
        const safe = changed.every((name) => moved.includes(name))
        // Git also refuses to remove one that has submodules, whatever is in it.
        gone = yield* git(root, "worktree", "remove", ...(safe && (changed.length > 0 || tries === 10) ? ["--force"] : []), cwd)
        if (gone.ok) return true
        yield* Effect.sleep("100 millis")
      }
      yield* Effect.logWarning(`Could not remove ${cwd}.`, said(gone!))
      return false
    })

    /** Removes builder `id`'s worktree. Work that was never merged stays on its branch. `into` is the conversation that
     * it worked for, if that has a branch of its own. */
    const remove = Effect.fn("Worktrees.remove")(function* (id: string, into?: Into) {
      const cwd = path(id)
      const branch = branchOf(id)
      if ((yield* exists(join(cwd, ".git"))) && !(yield* vacate(cwd, id, branch, into))) return
      const target = yield* targetOf(tools, root, branchOf(id))
      if (target !== "" && (yield* git(root, "merge-base", "--is-ancestor", "refs/heads/" + branch, "refs/heads/" + target)).ok) yield* git(root, "branch", "-D", branch)
    }, Effect.uninterruptible)

    /** Makes the worktree of the conversation that thread `id` leads, on a new branch named after `title`, and
     * answers with that branch. Its name never changes, also when the thread gets another one. */
    const begin = Effect.fn("Conversations.begin")(function* (id: string, title: string) {
      const target = yield* Effect.mapError(currentBranch, () => new Refused({ message: "The main folder isn't on a branch, so there is nothing to start from. Switch it to one, then try again." }))
      yield* git(root, "worktree", "prune")
      const cwd = path(id)
      const slug = branchName(title)
      // One word can also be a name that git knows, such as "head" or a commit.
      const base = slug.includes("-") ? slug : [slug || "conversation", id.slice(0, 4)].join("-")
      for (let nth = 1; nth <= 50; nth++) {
        const branch = nth === 1 ? base : nth === 50 ? `${base}-${id}` : `${base}-${nth}`
        const taken = (yield* git(root, "for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes", "refs/tags")).out.toLowerCase().split("\n")
          .map((ref) => ref.replace(/^refs\/(heads|tags|remotes\/[^/]+)\//, ""))
        // Git keeps no branch beside others that are in a folder of its name.
        const clashes = (names: ReadonlyArray<string>) => names.some((name) => name === branch || name.startsWith(branch + "/"))
        if (clashes(taken)) continue
        const added = yield* git(root, "worktree", "add", "--no-track", "-b", branch, cwd, "refs/heads/" + target)
        // Another copy of the app can have taken the name since.
        if (!added.ok && (yield* git(root, "show-ref", "--verify", "--quiet", "refs/heads/" + branch)).ok) continue
        if (!added.ok) return yield* new Refused({ message: "Could not make a worktree: " + said(added) })
        yield* enter(id, branch, target)
        yield* furnish(cwd, root, branch)
        return branch
      }
      return yield* new Refused({ message: "Could not find a free name for a branch." })
    }, Effect.uninterruptible)

    const contains = (cwd: string, commit: string, branch: string) => Effect.map(git(cwd, "merge-base", "--is-ancestor", commit, branch), ({ ok }) => ok)
    const targetFor = Effect.fnUntraced(function* (lead: string, branch: string) {
      const records = yield* readRecords(tools, root)
      const target = goalIn(records, lead, branch)
      // One of the first conversations. Its branch can still be renamed.
      if (target !== "" && !records.has(recordOf(lead, "target"))) yield* Effect.ignore(enter(lead, branch, target))
      return target
    })
    /** Records by its thread each conversation that was only recorded with its branch, while that still says so. */
    const adopt = Effect.fnUntraced(function* (all: ReadonlyArray<{ readonly id: string; readonly branch: string }>) {
      const records = yield* readRecords(tools, root)
      for (const { id, branch } of all) if (!records.has(recordOf(id, "target"))) yield* targetFor(id, branch)
    })

    /** Makes the worktree of a conversation again if it is gone, in the same place. For its commander's turn it
     * also goes on from the newest target when all of its own work is in there. Edits stay as they are. */
    const reopen = Effect.fn("Conversations.reopen")(function* (id: string, branch: string, turn: boolean) {
      const cwd = path(id)
      const ref = "refs/heads/" + branch
      const target = yield* targetFor(id, branch)
      if (!(yield* exists(join(cwd, ".git")))) {
        if (target === "") return yield* new Refused({ message: "This conversation has no worktree any more, and nothing says which branch it goes into. Its work stays on its branch." })
        yield* git(root, "worktree", "prune")
        const known = (yield* git(root, "show-ref", "--verify", "--quiet", ref)).ok
        const added = yield* git(root, "worktree", "add", ...(known ? [cwd, branch] : ["--no-track", "-b", branch, cwd, "refs/heads/" + target]))
        if (!added.ok) return yield* new Refused({ message: "Could not make its worktree again: " + said(added) })
        yield* enter(id, branch, target)
        yield* furnish(cwd, root, branch)
      } else {
        yield* mend(cwd)
        if (!turn) return cwd
      }
      if (yield* midMerge(cwd)) return cwd
      if ((yield* branchAt(cwd)) !== branch && (yield* clean(cwd))) {
        // It looked at another commit. One that only its HEAD holds isn't left behind.
        if (!(yield* git(root, "show-ref", "--verify", "--quiet", ref)).ok) yield* git(cwd, "switch", "-c", branch)
        else if (yield* contains(cwd, "HEAD", ref)) yield* onto(cwd, "refs/heads/" + branch, "switch", branch)
      }
      if ((yield* branchAt(cwd)) === branch && (yield* contains(cwd, "HEAD", "refs/heads/" + target))) yield* advance(cwd, "refs/heads/" + target)
      return cwd
    }, Effect.uninterruptible)

    /** What an agent of the conversation of thread `lead` on `branch` must know of where it works: the worktree of
     * thread `id`, which is on `own`. */
    const home = Effect.fn("Conversations.home")(function* (id: string, { lead, branch }: Into, own = branch) {
      const cwd = path(id)
      const port = Number((yield* git(root, "config", `branch.${own}.port`)).out) || undefined
      const devtools = port === undefined ? undefined : yield* Effect.provideService(devtoolsOf(cwd, port), FileSystem.FileSystem, files)
      return { cwd, root, branch, target: yield* targetFor(lead, branch), port, devtools } satisfies Home
    })

    /** Removes the worktree of a conversation that is deleted. What isn't merged stays on its branch. */
    const discard = Effect.fn("Conversations.discard")(function* (id: string, branch: string) {
      const cwd = path(id)
      if ((yield* exists(join(cwd, ".git"))) && !(yield* vacate(cwd, id, branch))) return
      const target = yield* targetFor(id, branch)
      if (target !== "" && (yield* contains(root, "refs/heads/" + branch, "refs/heads/" + target))) yield* git(root, "branch", "-D", branch)
      yield* git(root, "config", "--remove-section", `adeptus-code.${id}`)
    }, Effect.uninterruptible)

    const commitOf = (cwd: string, ref: string) => Effect.map(git(cwd, "rev-parse", "--verify", "--quiet", ref + "^{commit}"), ({ ok, out }) => (ok ? out : undefined))
    /** How many lines git says were added and removed, and in which files. Those in `without` don't count. */
    const linesOf = ({ out }: Answer, without: ReadonlyArray<string> = []) => out.split("\0").filter(Boolean).map((line) => line.split("\t")).filter(([, , name = ""]) => !without.includes(name)).reduce((sum, [added, removed, name = ""]) =>
      ({ added: sum.added + (Number(added) || 0), removed: sum.removed + (Number(removed) || 0), names: [...sum.names, name] }), { added: 0, removed: 0, names: Array<string>() })

    /** Which of `commits`, short or whole, `branch` has. */
    const amongst = (branch: string, commits: ReadonlyArray<string>, trust: (answer: Answer) => Answer) => commits.length === 0 ? Effect.succeed([])
      : Effect.map(git(root, "rev-list", branch), (answer) => commits.filter((commit) => ("\n" + trust(answer).out).includes("\n" + commit)))
    /** Passes on the answers of git, and keeps what it said when one failed. */
    const believing = () => {
      const failed: Array<string> = []
      return {
        trust: (answer: Answer) => {
          if (!answer.ok) failed.push(said(answer).split("\n")[0]!.slice(0, 200))
          return answer
        },
        doubt: () => failed[0],
      }
    }
    /** What git says of all branches at once, for a look at each of `conversations`, by the thread that leads it.
     * `merges` are all commits that they have on their targets so far. */
    const survey = Effect.fn("Conversations.survey")(function* (conversations: ReadonlyArray<{ readonly id: string; readonly branch: string }>, merges: ReadonlyArray<string>): Effect.fn.Return<Survey> {
      const { trust, doubt } = believing()
      const [refs, records, places] = yield* Effect.all([
        Effect.map(git(root, "for-each-ref", "--format=%(refname:lstrip=2) %(objectname)", "refs/heads"), trust),
        Effect.map(askRecords(tools, root), (answer) => recordsIn(trust(answer))), Effect.map(askPlaces(tools, root), (answer) => placesIn(trust(answer))),
      ], { concurrency: 3 })
      const heads = new Map(refs.out.split("\n").filter(Boolean).map((line) => line.split(" ") as [string, string]))
      const targetFor = (id: string, branch: string) => goalIn(records, id, branch)
      const apart = new Map<string, readonly [ahead: number, behind: number]>()
      const landed = new Map<string, ReadonlyArray<string>>()
      yield* Effect.forEach(new Set(conversations.map(({ id, branch }) => targetFor(id, branch)).filter((name) => heads.has(name))), (target) => Effect.gen(function* () {
        const own = conversations.filter(({ id, branch }) => heads.has(branch) && targetFor(id, branch) === target)
        const [counts, there] = yield* Effect.all([
          own.length === 0 ? Effect.succeed("") : Effect.map(git(root, "for-each-ref", `--format=%(objectname) %(ahead-behind:${heads.get(target)})`, ...own.map(({ branch }) => "refs/heads/" + branch)), ({ out }) => out),
          amongst(heads.get(target)!, merges, trust),
        ], { concurrency: 2 })
        // By their commits, so that each count is of the two that it is shown with.
        for (const line of counts.split("\n").filter(Boolean)) {
          const [head = "", ahead, behind] = line.split(" ")
          apart.set(head + " " + heads.get(target), [Number(ahead), Number(behind)])
        }
        landed.set(target, there)
      }), { concurrency: 4, discard: true })
      return { heads, places, targetFor, apart, landed, doubt: doubt() }
    })

    /** Asks git where the conversation of thread `id` stands. `merges` are its commits on the target so far, and
     * `builders` its helpers, also those that were deleted. What a `seen` survey has isn't asked again, unless the
     * branch has moved since. */
    const facts = Effect.fn("Conversations.facts")(function* (id: string, branch: string, merges: ReadonlyArray<string>, builders: ReadonlyArray<string>, seen?: Survey): Effect.fn.Return<Facts> {
      const cwd = path(id)
      const { heads, places, targetFor, apart, landed: there, doubt: unsure } = seen ?? (yield* survey([{ id, branch }], merges))
      const nothing = { target: "", head: undefined, main: undefined, ahead: 0, behind: 0, clean: false, added: 0, removed: 0, landed: [], left: [] }
      if (unsure !== undefined) return { ...nothing, doubt: unsure }
      const { trust, doubt } = believing()
      const target = targetFor(id, branch)
      const [head, main] = [heads.get(branch), heads.get(target)]
      const here = yield* exists(join(cwd, ".git"))
      const [status, merging] = yield* Effect.all([
        here ? Effect.map(git(cwd, "status", "--porcelain=v2", "--branch"), trust) : Effect.undefined,
        here ? mergeHead(tools, cwd) : Effect.undefined,
      ], { concurrency: 2 })
      const landed = merges.filter((commit) => there.get(target)?.includes(commit))
      const said = status?.out.split("\n") ?? []
      const at = said.find((line) => line.startsWith("# branch.oid "))?.slice("# branch.oid ".length)
      // Someone committed since the survey, which then knows nothing of that.
      if (seen && at !== undefined && at !== head && said.includes("# branch.head " + branch)) return yield* facts(id, branch, merges, builders)
      const clean = !here || (status?.ok === true && said.includes("# branch.head " + branch) && said.every((line) => line.startsWith("# ")) && merging === undefined)
      if (doubt() !== undefined) return { ...nothing, doubt: doubt()! }
      if (head === undefined || main === undefined) return { target, head, main, ahead: 0, behind: 0, clean, added: 0, removed: 0, landed, left: [] }
      // Git before 2.41 can't count them for all branches at once.
      const [ahead, behind] = head === main ? [0, 0] : apart.get(head + " " + main) ?? (yield* Effect.map(Effect.map(git(root, "rev-list", "--left-right", "--count", `${head}...${main}`), trust), ({ ok, out }) =>
        // Without an answer nothing says that it has no commits of its own, and "merged" would.
        ok ? out.split("\t").map(Number) as [number, number] : [1, 0] as const))
      // While it resolves a conflict, its files also hold what the target changed.
      const base = merging ? Effect.succeed(merging) : behind === 0 ? Effect.succeed(main) : mergeBase(tools, root, head, main)
      const lines = (...args: ReadonlyArray<string>) => git(here ? cwd : root, "diff", "--no-renames", "--numstat", "-z", ...args)
      // A file with a conflict has both sides and the markers, so only what the branch itself committed counts there.
      const torn = said.some((line) => line.startsWith("u ")) ? (yield* git(cwd, "diff", "--name-only", "--diff-filter=U", "-z")).out.split("\0").filter(Boolean) : []
      const whole = ahead === 0 && clean ? { added: 0, removed: 0 } : linesOf(yield* lines(yield* base, ...(here ? [] : [head])), torn)
      const own = torn.length === 0 ? { added: 0, removed: 0 } : linesOf(yield* lines(yield* mergeBase(tools, root, head, merging ?? main), head, "--", ...torn.map((name) => ":(top,literal)" + name)))
      const changed = { added: whole.added + own.added, removed: whole.removed + own.removed }
      const fresh = clean ? [] : (yield* git(cwd, "ls-files", "--others", "--exclude-standard", "-z")).out.split("\0").filter(Boolean)
      const counts = yield* Effect.forEach(fresh, (name) => Effect.map(Effect.orElseSucceed(files.readFileString(join(cwd, name)), () => ""), (text) => text === "" ? 0 : text.replace(/\n$/, "").split("\n").length))
      // Also what the server kept of a commit that was on no branch.
      const ownOf = (builder: string) => (name: string) => name === branchOf(builder) || name.startsWith(branchOf(builder) + "-")
      const working = [...heads.keys()].filter((name) => builders.some((builder) => ownOf(builder)(name)))
      const unmerged = working.length === 0 ? undefined : trust(yield* git(root, "for-each-ref", "--format=%(refname:lstrip=2)", "--no-merged=" + head, ...working.map((name) => "refs/heads/" + name)))
      // Without an answer, all of it may be work that is left.
      const waiting = unmerged?.ok ? unmerged.out.split("\n") : working
      const found = yield* Effect.forEach(builders, Effect.fnUntraced(function* (builder) {
        const on = waiting.filter(ownOf(builder))
        const [own, place] = [branchOf(builder), places.get(builder)]
        if (on.length > 0 || place === undefined || place.branch === own) return { builder, on }
        // One can also have left its branch, and then committed, or given it another name.
        const strayed = trust(yield* git(root, "rev-list", "-n1", place.commit, "--not", head, main))
        return { builder, on: strayed.ok && strayed.out === "" ? [] : [place.branch ?? own] }
      }))
      if (doubt() !== undefined) return { ...nothing, doubt: doubt()! }
      const left = found.filter(({ on }) => on.length > 0)
      return { target, head, main, ahead, behind, clean, added: changed.added + counts.reduce((sum, lines) => sum + lines, 0), removed: changed.removed, landed, left: left.map(({ builder }) => builder), leftOn: left.flatMap(({ on }) => on) }
    })

    /** Whether a worktree of one of `builders` has something that isn't committed, or git can't say. */
    const unsaved = Effect.fn("Conversations.unsaved")(function* (builders: ReadonlyArray<string>) {
      const found = yield* Effect.forEach(builders, (id) => Effect.flatMap(exists(join(path(id), ".git")), (there) =>
        there ? Effect.map(Effect.all([clean(path(id)), midMerge(path(id))]), ([clean, merging]) => !clean || merging) : Effect.succeed(false)), { concurrency: 8 })
      return found.includes(true)
    })

    /** Why the conversation of thread `id` can't be checked as it is, if so. */
    const unready = Effect.fn("Conversations.unready")(function* (id: string, branch: string) {
      const cwd = path(id)
      const target = yield* targetFor(id, branch)
      const there = target === "" ? undefined : yield* Effect.repeat(git(root, "for-each-ref", "--format=%(objectname)", "refs/heads/" + target), insist)
      if (there?.ok === false) return `Git gives no answer. It said: ${said(there)}`
      if (!there?.out) return noTarget(target)
      yield* mend(cwd)
      if ((yield* branchAt(cwd)) !== branch) {
        const { out: commit } = yield* git(cwd, "rev-parse", "--short", "HEAD")
        return `Its worktree isn't on its own branch, ${branch}, but at commit ${commit}. If that commit has the work, switch to ${branch} and run git merge ${commit} there.`
      }
      const unresolved = yield* conflictsIn(tools, cwd, target)
      if (unresolved.length > 0) return `It conflicts with ${target} in ${unresolved.join(", ")}.${resolveMarkers}`
      if (yield* midMerge(cwd)) return "It has a merge that isn't finished. Run git commit in its worktree."
      return (yield* clean(cwd)) ? undefined : "It has changes that aren't committed. Commit them, or undo them."
    })

    /** Brings the target into the conversation of thread `id`, and runs all of the checks there. A conflict stays
     * in its worktree for the commander. Only the checks can be interrupted, as in `land`. */
    const check = Effect.fnUntraced(function* (id: string, branch: string, restore: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>): Effect.fn.Return<Checked> {
      const cwd = path(id)
      const target = yield* targetFor(id, branch)
      const main = (yield* commitOf(root, "refs/heads/" + target)) ?? ""
      const merged = yield* bring(cwd, main, "--no-autostash", "-m", `Merge branch '${target}'`)
      const head = (yield* commitOf(cwd, "HEAD")) ?? ""
      const failed = (reason: string, ran?: ReadonlyArray<Check>) => ({ ok: false, head, main, reason, ...(ran && { checks: ran }) })
      if (!merged.ok) {
        const conflicts = yield* conflictsIn(tools, cwd, target)
        if (conflicts.length > 0) return failed(`It conflicts with ${target} in ${conflicts.join(", ")}.${resolveMarkers}`)
        yield* git(cwd, "merge", "--abort")
        return failed(`${target} could not be merged into it: ${said(merged)}`)
      }
      const ran: Array<Check> = []
      for (const command of checks) {
        const wrong = yield* restore(failure(command, cwd))
        const name = command.join(" ")
        if (Option.isSome(wrong)) return failed(wrong.value.reason, [...ran, { command: name, ok: false, error: wrong.value.error?.trim().slice(0, 500) }])
        ran.push({ command: name, ok: true })
      }
      // What was checked is what is merged, so a check may not leave edits behind, and nobody may have added a
      // commit meanwhile.
      if (!(yield* clean(cwd))) return failed("The checks changed files that git tracks, or somebody else did meanwhile. Commit those changes, or undo them.")
      if ((yield* commitOf(cwd, "HEAD")) !== head) return failed("Its branch changed while the checks ran.")
      return { ok: true, head, main }
    })

    /** Makes the commit that puts a conversation on the target, without moving that: its files are exactly those
     * of `head`, which was checked and has all of `main`. Without the `name` that the person gave it, its title is
     * that of its first own commit. Main's history can be public, so it never has their message, nor the branch,
     * which is named after that. */
    const prepare = Effect.fn("Conversations.prepare")(function* (name: string | undefined, { head, main }: Pick<Checked, "head" | "main">) {
      const own = yield* git(root, "log", "--no-merges", "--topo-order", "--reverse", "--format=%s", `${main}..${head}`)
      if (!own.ok) return yield* new Refused({ message: "Git could not read its commits: " + said(own) })
      const title = name || own.out.split("\n")[0] || "Merge a conversation"
      const made = yield* git(root, "commit-tree", head + "^{tree}", "-p", main, "-p", head, "-m", title)
      if (!made.ok) return yield* new Refused({ message: "Git could not make the merge commit: " + said(made) })
      return yield* describe(main, made.out)
    }, Effect.uninterruptible)
    const describe = Effect.fnUntraced(function* (main: string, commit: string) {
      const { added, removed, names } = linesOf(yield* git(root, "diff", "--no-renames", "--numstat", "-z", main, commit))
      return { commit, added, removed, packages: names.some((name) => packageFiles.test(name)) }
    })

    /** Moves the target to `commit` in the main folder, unless something is in the way there, or the target has
     * `moved` on from what `commit` was made of. */
    const arrive = (target: string, commit: string) => alone(root, enterMain(target, commit))
    const enterMain = Effect.fn("Conversations.arrive")(function* (target: string, commit: string): Effect.fn.Return<Arrived> {
      const reason = yield* away(target)
      if (reason !== undefined) return { ok: false, reason }
      const moved = yield* forward(root, commit)
      if (moved.ok) return { ok: true }
      if (!(yield* contains(root, "refs/heads/" + target, commit))) return { ok: false, moved: true }
      return { ok: false, reason: `The main folder has edits in the way: ${said(moved)}` }
    }, Effect.uninterruptible)
    /** What became of the merge of a conversation when the target has all of one of `heads`, its newest commits: the
     * commit that brought that. Another copy of the app, or an older one that was just ending, can have made it. */
    const already = Effect.fn("Conversations.already")(function* (target: string, heads: ReadonlyArray<string>): Effect.fn.Return<Delivered | undefined> {
      const ref = "refs/heads/" + target
      for (const head of heads) {
        if (!(yield* contains(root, head, ref))) continue
        const { out } = yield* git(root, "rev-list", "--merges", "--parents", ref, "^" + head)
        const [commit, main] = out.split("\n").map((line) => line.split(" ")).find(([, , second]) => second === head) ?? []
        if (commit !== undefined && main !== undefined) return { ok: true, made: yield* describe(main, commit) }
      }
      const newest = heads.at(-1)
      return newest !== undefined && (yield* contains(root, newest, ref)) ? { ok: false, reason: `All of this conversation is already on ${target}.` } : undefined
    })
    /** Whether a branch at `head` has all of `from`, and nothing new since but what is on the target. Undefined when git
     * doesn't say. */
    const onlyTakesIn = Effect.fn("Conversations.onlyTakesIn")(function* (from: string, head: string, target: string) {
      if (!(yield* contains(root, from, head))) return (yield* commitOf(root, from)) === undefined || (yield* commitOf(root, head)) === undefined ? undefined : false
      const { ok, out } = yield* git(root, "rev-list", "--no-merges", "--max-count=1", head, "^" + from, "^refs/heads/" + target)
      return ok ? out.trim() === "" : undefined
    })
    /** Merges what was checked into the target, as one commit, unless it is there already or the target has `moved`
     * since. All of it in one go, so that no other copy of the app can do the same meanwhile. `begin` records the
     * commit before the target gets it. */
    const deliver = Effect.fn("Conversations.deliver")(function* <E, R>(target: string, name: string | undefined, { head, main }: Pick<Checked, "head" | "main">, begin: (made: Merged) => Effect.Effect<void, E, R>) {
      return yield* alone(root, Effect.gen(function* (): Effect.fn.Return<Delivered, E, R> {
        const there = yield* already(target, [head])
        if (there !== undefined) return there
        if ((yield* commitOf(root, "refs/heads/" + target)) !== main) return { ok: false, moved: true }
        const made = yield* Effect.result(prepare(name, { head, main }))
        if (Result.isFailure(made)) return { ok: false, reason: made.failure.message }
        yield* begin(made.success)
        return { ...(yield* enterMain(target, made.success.commit)), made: made.success }
      }))
    })
    /** Why nothing can be merged into the target now, if the main folder is on something else. */
    const away = (target: string) => Effect.map(branchAt(root), (now) =>
      now === target ? undefined : `The main folder isn't on ${target}. Switch it back, then merge again.`)

    /** Whether the target has `commit`, or had it since: a reset can take it away again. */
    const arrived = (target: string, commit: string) => Effect.flatMap(contains(root, commit, "refs/heads/" + target), (on) =>
      on ? Effect.succeed(true) : Effect.map(git(root, "log", "-g", "--format=%H", "refs/heads/" + target, "--"), ({ out }) => out.split("\n").includes(commit)))

    /** Removes the folder of thread `id`, once all of its work is on `target`. Its branch stays, and its next
     * turn makes the folder again. Git itself refuses to remove one with changes. */
    const retire = Effect.fn("Conversations.retire")(function* (id: string, branch: string, target: string) {
      const cwd = path(id)
      if (!(yield* exists(join(cwd, ".git")))) return
      const onTarget = (commit: string) => contains(cwd, commit, "refs/heads/" + target)
      if (!(yield* onTarget("HEAD")) || !(yield* onTarget("refs/heads/" + branch)) || (yield* midMerge(cwd)) || !(yield* clean(cwd))) return
      // Git doesn't tell of notes and settings that it ignores.
      if ((yield* precious(cwd)).length > 0) return
      if ((yield* git(root, "worktree", "remove", cwd)).ok) yield* git(root, "config", "--unset", `branch.${branch}.port`)
    }, Effect.uninterruptible)

    const names = ({ out }: Answer) => out.split("\0").filter(Boolean)
    /** The files in `cwd` that aren't as its newest commit has them, and that git doesn't ignore. */
    const changedIn = (cwd: string) => Effect.map(git(cwd, "status", "--porcelain", "--no-renames", "-z"), (answer) => answer.ok ? answer.out.split("\0").filter(Boolean).map((line) => line.trim().replace(/^\S{1,2} +/, "")) : undefined)
    const few = (files: ReadonlyArray<string>) => files.slice(0, 10).join(", ") + (files.length > 10 ? ` and ${files.length - 10} more` : "")

    /** Where the branch of the conversation of thread `id` is, and why no other helper can start in its worktree, if
     * so: what is there belongs to somebody. */
    const spot = Effect.fn("Conversations.spot")(function* (id: string, branch: string) {
      const cwd = path(id)
      const head = (yield* commitOf(root, "refs/heads/" + branch)) ?? ""
      const [at, merging, files] = [yield* branchAt(cwd), yield* midMerge(cwd), yield* changedIn(cwd)]
      const wrong = at !== branch ? `it isn't on its branch, ${branch}, but on ${at || "no branch"}`
        : files === undefined ? "git gives no answer there"
        : merging ? "it has a merge that isn't finished"
        : files.length > 0 ? `it has changes that aren't committed: ${few(files)}` : undefined
      return { head, wrong }
    })

    /** Whether a builder's work in the worktree of the conversation of thread `id` is finished: committed on its branch,
     * after `since`, and past all checks. Only the checks can be interrupted, as in `land`. */
    const verify = Effect.fn("Conversations.verify")(function* (id: string, branch: string, since: string, restore: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>): Effect.fn.Return<Landed> {
      const cwd = path(id)
      if (!(yield* exists(join(cwd, ".git")))) return held("The conversation's worktree is gone.")
      yield* unlock(cwd)
      const at = yield* branchAt(cwd)
      if (at !== branch) return held(`The worktree isn't on this conversation's branch, ${branch}, but on ${at || "no branch"}, at commit ${(yield* git(cwd, "rev-parse", "--short", "HEAD")).out}. If that commit has the work, switch to ${branch} and run git merge with it there.`)
      const head = yield* commitOf(cwd, "HEAD")
      if (head === undefined) return held("Git gives no answer in the conversation's worktree.")
      const unmerged = names(yield* git(cwd, "diff", "--name-only", "--diff-filter=U", "-z"))
      if (unmerged.length > 0) return held(`It left a merge with conflicts in ${few(unmerged)}. Resolve them, then git add and git commit.`)
      if (yield* midMerge(cwd)) return held("It left a merge that isn't finished. Run git commit.")
      const files = yield* changedIn(cwd)
      if (files === undefined || files.length > 0) return held(`It left uncommitted changes: ${few(files ?? [])}. They need to be committed, or undone.`)
      if (since === head) return { ok: true }
      if (since !== "" && !(yield* contains(cwd, since, "HEAD"))) return held(`It changed commits that were there before it, which others work from: ${since.slice(0, 7)} isn't in ${branch} any more. Bring that back, and add commits after it instead.`)
      const ran: Array<Check> = []
      const failed = yield* runChecks(cwd, ran, restore)
      if (failed !== undefined) return failed
      if (!(yield* clean(cwd))) return held("The checks changed files that git tracks. Commit those changes, or undo them.")
      if ((yield* commitOf(cwd, "HEAD")) !== head) return held("The branch changed while the checks ran.")
      return { ok: true, commit: head.slice(0, 7), ...(since !== "" && { base: since }) }
    })

    /** What a turn left in the worktree of the conversation of thread `id`, which was clean and on its branch at `from`:
     * the branch's newest commit, the files that differ, and what of the checkout itself moved. */
    const leftIn = Effect.fn("Conversations.leftIn")(function* (id: string, branch: string, from: string, cut = false) {
      const cwd = path(id)
      if (cut) yield* gitRuns(cwd).pipe(Effect.repeat({ while: (runs) => runs, times: 12, schedule: Schedule.spaced("250 millis") }))
      const to = (yield* commitOf(root, "refs/heads/" + branch)) ?? from
      const at = yield* branchAt(cwd)
      const now = (yield* commitOf(cwd, "HEAD")) ?? to
      const committed = now === from ? [] : names(yield* git(cwd, "diff", "--no-renames", "--name-only", "-z", from, now))
      const moved = at !== branch ? `The worktree is no longer on ${branch}, but on ${at || "no branch"}, at commit ${now.slice(0, 7)}. ${branch} is at ${to.slice(0, 7)}.`
        : to !== from ? `${branch} moved from commit ${from.slice(0, 7)} to ${to.slice(0, 7)}.` : undefined
      return { to, files: [...new Set([...committed, ...(yield* changedIn(cwd)) ?? []])].sort(), ...(moved !== undefined && { moved }) }
    })

    /** Takes back what a builder did in the worktree of the conversation of thread `id`: commits what is `unfinished`
     * there, and then undoes that and all commits of its `ranges` in one more. What the commits of others say stays.
     * If that conflicts, it says so and has changed nothing: git makes the files first without touching any. */
    const setAside = Effect.fn("Conversations.setAside")(function* (id: string, branch: string, ranges: ReadonlyArray<{ readonly from: string; readonly to: string }>, title: string) {
      const cwd = path(id)
      yield* mend(cwd)
      if ((yield* branchAt(cwd)) !== branch) return yield* new Refused({ message: `The worktree isn't on ${branch}. Switch it back first.` })
      if (yield* midMerge(cwd)) return yield* new Refused({ message: "The worktree has a merge that isn't finished. Run git merge --abort there first, or have the helper finish it." })
      const [head, files] = [yield* commitOf(cwd, "HEAD"), yield* changedIn(cwd)]
      if (head === undefined || files === undefined) return yield* new Refused({ message: "Git gives no answer there now. Try again in a moment." })
      const target = yield* targetFor(id, branch)
      const theirs = new Set<string>()
      for (const { from, to } of ranges) if (from !== to) {
        const listed = yield* git(cwd, "rev-list", "--first-parent", to, "^" + from)
        if (!listed.ok) return yield* new Refused({ message: "Git can't tell which commits are its own: " + said(listed) })
        for (const commit of listed.out.split("\n").filter(Boolean)) theirs.add(commit)
      }
      // Newest first, and only what the branch still has: a commit can have been replaced by another.
      const all = (yield* git(cwd, "rev-list", "--topo-order", "--parents", "HEAD", ...(target === "" ? [] : ["^refs/heads/" + target]))).out.split("\n").map((line) => line.split(" "))
      const undone: Array<string> = []
      let tree = head
      for (const [commit = "", parent, other] of all) {
        if (!theirs.has(commit) || parent === undefined) continue
        // A merge that brought in others' commits isn't its work, and undoing one would keep those out for good.
        if (other !== undefined) continue
        const made = yield* git(cwd, "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", "--merge-base=" + commit, tree, parent)
        if (!made.ok) return yield* new Refused({ message: `Commit ${commit.slice(0, 7)} can't be taken back, because later commits changed the same lines in ${few([...new Set(names(made).slice(1))]) || "its files"}. Nothing was changed.` })
        const [wrote = ""] = names(made)
        // The next one is merged into a commit, not a tree.
        const step = yield* git(cwd, "commit-tree", wrote, "-p", head, "-m", "step")
        if (!step.ok) return yield* new Refused({ message: "Git could not take its work back: " + said(step) })
        tree = step.out
        undone.push(commit)
      }
      if (files.length > 0) {
        const saved = yield* save(cwd, `Unfinished work of "${title}"`)
        if (!saved.ok) {
          yield* git(cwd, "reset")
          return yield* new Refused({ message: "Its unfinished work could not be committed: " + said(saved) })
        }
        undone.unshift((yield* commitOf(cwd, "HEAD")) ?? "")
      }
      if (undone.length === 0) return undefined
      const last = yield* git(cwd, "commit-tree", tree + "^{tree}", "-p", "HEAD", "-m", `Set aside "${title}"`, "-m", undone.map((commit) => `This reverts commit ${commit}.`).join("\n"))
      const moved = last.ok ? yield* advance(cwd, last.out) : last
      if (!moved.ok) {
        // Its files are as they were, only not committed.
        if (files.length > 0) yield* git(cwd, "reset", head)
        return yield* new Refused({ message: "Its work could not be taken back: " + said(moved) })
      }
      return { commit: last.out, undone: undone.length }
    }, Effect.uninterruptible)

    const conversations = { spot, verify, leftIn, setAside, adopt, begin, reopen, home, discard, survey, facts, unsaved, unready, check, prepare, deliver, already, onlyTakesIn, away, arrive, arrived, retire }
    /** Runs `use`, which changes the main folder, while no merge does. */
    const still = <A, E, R>(use: Effect.Effect<A, E, R>) => alone(root, use)
    return { path, modules, still, open, unfinishedMerge, land, remove, target, checks: checks.map((check) => check.join(" ")), conversations }
  })
type Made = Effect.Success<ReturnType<typeof makeWorktrees>>
export type Conversations = Made["conversations"]
/** Without `conversations`, every thread that a person starts works in the main checkout. */
export type Worktrees = Omit<Made, "conversations"> & { readonly conversations?: Conversations }
