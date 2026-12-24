import { join } from "node:path"
import { Effect, FileSystem, Option, Result, Schedule, Semaphore } from "effect"
import { agentProcess } from "./agent.server"
import { makeGit, type Answer } from "./git.server"
import { namesError } from "./health"
import type { Check } from "./threads"

// Each builder that another thread creates works in a git worktree of its own, on its own branch,
// so builders never touch the same files. Its finished work reaches the main checkout only as a
// commit that already contains the target branch and passed the checks.

/** Where the worktrees are, from the repository's root. Inside it, so `.gitignore` leaves them out
 * and the watcher of the main checkout sees them too. */
export const worktreesDir = ".adeptus-code/worktrees"
export const branchOf = (id: string) => "builder/" + id.slice(0, 8)
const pathOf = (root: string, id: string) => join(root, worktreesDir, id)

/** What these functions use: git, with its answers trimmed, and the files. */
const makeTools = Effect.gen(function* () {
  const run = yield* makeGit
  const files = yield* FileSystem.FileSystem
  return {
    git: (cwd: string, ...args: ReadonlyArray<string>) =>
      Effect.map(run(cwd, args), ({ ok, out, err }): Answer => ({ ok, out: out.trim(), err: err.trim() })),
    files,
    exists: (path: string) => Effect.orElseSucceed(files.exists(path), () => false),
  }
})
type Tools = Effect.Success<typeof makeTools>
const said = ({ out, err }: Answer) => (err || out || "git gave no reason.").slice(-1000)

/** The branch a builder's work goes to: the one the main checkout was on when it began. */
const targetOf = ({ git }: Pick<Tools, "git">, root: string, id: string) => Effect.map(git(root, "config", `branch.${branchOf(id)}.target`), ({ out }) => out)

/** What each of a builder's merges into `target` added, as the commits before and after, oldest first.
 * A log from before merges kept their base doesn't have it, but git remembers for a while where a branch
 * was. Without both commits, what was merged can't be told any more. */
export const mergeRanges = Effect.fnUntraced(function* (made: ReadonlyArray<{ readonly commit: string; readonly base?: string | undefined }>, target: string, root = process.cwd()) {
  const git = yield* makeGit
  const old = made.some(({ base }) => base === undefined) && target !== ""
  // Newest first.
  const moves = old ? (yield* git(root, ["log", "-g", "--format=%H", target, "--"])).out.split("\n").filter(Boolean) : []
  const known = (commit: string) => Effect.map(git(root, ["cat-file", "-e", commit + "^{commit}"]), ({ ok }) => ok)
  return yield* Effect.forEach(made, Effect.fnUntraced(function* ({ commit, base }) {
    const at = moves.findIndex((move) => move.startsWith(commit))
    const from = base ?? (at < 0 ? undefined : moves[at + 1])
    return from !== undefined && (yield* known(from)) && (yield* known(commit)) ? { commit, from } : { commit }
  }))
})

/** The worktrees on disk, each with the commit its changes are counted from. */
export const openWorktrees = (root = process.cwd()) =>
  Effect.gen(function* () {
    const tools = yield* makeTools
    const { git, files, exists } = tools
    const ids = yield* Effect.orElseSucceed(files.readDirectory(join(root, worktreesDir)), (): Array<string> => [])
    const found = yield* Effect.forEach(ids, (id) =>
      Effect.gen(function* () {
        const cwd = pathOf(root, id)
        if (!(yield* exists(join(cwd, ".git")))) return []
        // While it resolves a conflict, its files also hold the target's changes, which aren't its own.
        const merging = yield* git(cwd, "rev-parse", "--verify", "--quiet", "MERGE_HEAD")
        const base = merging.ok ? merging : yield* git(cwd, "merge-base", "HEAD", yield* targetOf(tools, root, id))
        return base.ok ? [{ id, cwd, base: base.out }] : []
      }))
    return found.flat()
  })

/** The files in `cwd` with a conflict that isn't resolved: git still lists it, or a merge that isn't
 * in `target` yet conflicted there and its markers remain, even if they were committed. Markers in any
 * other file, such as a guide that shows some, are its own text. */
const conflictsIn = Effect.fnUntraced(function* ({ git, files }: Tools, cwd: string, target: string) {
  const names = ({ out }: Answer) => out.split("\0").filter(Boolean)
  const unmerged = names(yield* git(cwd, "diff", "--name-only", "--diff-filter=U", "-z"))
  const made = (yield* git(cwd, "rev-list", "--merges", "--parents", target + "..HEAD")).out.split("\n").filter(Boolean)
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
  /** The commands that must pass before work is merged. */
  readonly checks?: ReadonlyArray<ReadonlyArray<string>>
}

export const makeWorktrees = ({ root = process.cwd(), checks = [["npm", "run", "typecheck"], ["npm", "test"]] }: WorktreesOptions = {}) =>
  Effect.gen(function* () {
    const tools = yield* makeTools
    const { git, files, exists } = tools
    // One merge at a time: each is checked against the work merged before it.
    const merging = yield* Semaphore.make(1)
    const path = (id: string) => pathOf(root, id)
    /** Builder `id`'s link to the dependencies, and the folder it leads to. Claude Code allows a
     * read through a link only when its rules match both. */
    const modules = (id: string) => [path(id), root].map((dir) => join(dir, "node_modules"))
    const clean = (cwd: string) => Effect.map(git(cwd, "status", "--porcelain"), ({ ok, out }) => ok && out === "")

    // Asked of git, since a merge resolved to the builder's own side leaves a clean status.
    const midMerge = (cwd: string) => Effect.map(git(cwd, "rev-parse", "--verify", "--quiet", "MERGE_HEAD"), ({ ok }) => ok)

    const currentBranch = Effect.flatMap(git(root, "symbolic-ref", "--short", "HEAD"), ({ ok, out }) =>
      ok ? Effect.succeed(out) : Effect.fail("The main checkout isn't on a branch, so a builder has nowhere to merge its work."))

    // Every read of the thread list names each builder's target, so git is asked once, also when it
    // has none. Only `aim` changes it.
    const targets = new Map<string, string>()

    /** Records that builder `id`'s work goes to the branch the main checkout is on. Git refuses while
     * someone else writes its config, as when several builders start at once, so it tries again. */
    const aim = Effect.fnUntraced(function* (id: string) {
      const name = yield* currentBranch
      yield* git(root, "config", `branch.${branchOf(id)}.target`, name).pipe(
        Effect.flatMap((set) => (set.ok ? Effect.void : Effect.fail("Could not record where its work goes: " + said(set)))),
        Effect.retry({ schedule: Schedule.spaced("50 millis"), times: 60 }),
      )
      targets.set(id, name)
      return name
    })
    /** Where builder `id`'s work goes. A builder from before `aim` tried again can have no record. */
    const aimed = (id: string) => Effect.flatMap(targetOf(tools, root, id), (name) => (name === "" ? aim(id) : Effect.succeed(name)))

    /** Makes builder `id`'s worktree, or brings the one it has up to date when nothing is in the way.
     * A conflict is undone, unless `keepConflict` leaves it for the builder to resolve. */
    const open = Effect.fn("Worktrees.open")(function* (id: string, keepConflict = false) {
      const cwd = path(id)
      const branch = branchOf(id)
      if (yield* exists(join(cwd, ".git"))) {
        // Unfinished work, such as a conflict it was asked to resolve, stays as it is.
        if (!(yield* midMerge(cwd)) && (yield* clean(cwd))) {
          // It can have checked out another commit, to look at it or test it.
          // Its own branch is gone when it renamed that, and starts again from the same commit.
          if ((yield* git(cwd, "symbolic-ref", "--short", "HEAD")).out !== branch && !(yield* git(cwd, "switch", branch)).ok) yield* git(cwd, "switch", "-c", branch)
          const target = yield* aimed(id)
          const merged = yield* git(cwd, "merge", "--no-edit", target)
          const kept = !merged.ok && keepConflict && (yield* conflictsIn(tools, cwd, target)).length > 0
          if (!merged.ok && !kept) yield* git(cwd, "merge", "--abort")
        }
        return cwd
      }
      yield* currentBranch
      yield* git(root, "worktree", "prune")
      const known = (yield* git(root, "show-ref", "--verify", "--quiet", "refs/heads/" + branch)).ok
      // First, so that no worktree is left without it.
      yield* known ? aimed(id) : aim(id)
      const added = yield* git(root, "worktree", "add", ...(known ? [cwd, branch] : ["-b", branch, cwd]))
      if (!added.ok) return yield* Effect.fail("Could not make a worktree: " + said(added))
      // The checks need the dependencies, which git doesn't copy.
      const [link, target] = modules(id) as [string, string]
      if (yield* exists(target)) yield* Effect.ignore(files.symlink(target, link))
      return cwd
    }, Effect.uninterruptible)

    /** What builder `id`'s agent must know about a merge left unfinished in its worktree, if one is. */
    const unfinishedMerge = Effect.fn("Worktrees.unfinishedMerge")(function* (id: string) {
      const cwd = path(id)
      if (!(yield* midMerge(cwd))) return Option.none<string>()
      const target = yield* targetOf(tools, root, id)
      const conflicts = yield* conflictsIn(tools, cwd, target)
      const found = conflicts.length > 0
        ? `, with conflicts in ${conflicts.join(", ")}. As part of your work, resolve the conflict markers, then git add and git commit.`
        : ", with no conflicts left to resolve. As part of your work, git commit it."
      return Option.some(`Note from the server: your worktree has an unfinished merge of ${target}${found} Don't run git merge, and don't abort this one.`)
    })

    const target = (id: string) => Effect.suspend(() => {
      const known = targets.get(id)
      return known !== undefined ? Effect.succeed(known) : Effect.tap(targetOf(tools, root, id), (name) => Effect.sync(() => {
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
    // The markers stay for the builder, who may edit, add and commit, but not merge.
    const conflicted = (target: string, files: ReadonlyArray<string>) =>
      held(`It conflicts with ${target} in ${files.join(", ")}.${resolveMarkers}`)

    /** Merges builder `id`'s commits into the branch it started from, once they pass the checks
     * together with everything already there. The target is left alone unless all of it works.
     * Only waiting and the checks can be interrupted, so a merge is never cut in half: `restore`
     * is from the caller's `uninterruptibleMask`. */
    const land = (id: string, restore: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>) => {
      const attempt = Effect.gen(function* () {
        const cwd = path(id)
        if (!(yield* exists(join(cwd, ".git")))) return held("Its worktree is gone.")
        const found = yield* Effect.result(aimed(id))
        if (Result.isFailure(found)) return held(found.failure)
        const target = found.success
        // Another commit that it checked out isn't its work.
        const branch = yield* git(cwd, "symbolic-ref", "--short", "HEAD")
        if (branch.out !== branchOf(id)) {
          // Named, since a commit on no branch can't be found again once the worktree leaves it.
          const { out: commit } = yield* git(cwd, "rev-parse", "--short", "HEAD")
          return held(`Its worktree isn't on its own branch, ${branchOf(id)}, but at commit ${commit}, so nothing was merged. If that commit has the work, switch to ${branchOf(id)} and run git merge ${commit} there.`)
        }
        const unresolved = yield* conflictsIn(tools, cwd, target)
        if (unresolved.length > 0) return conflicted(target, unresolved)
        if (!(yield* clean(cwd))) return held("It left uncommitted changes. They need to be committed, or undone.")
        const ahead = yield* git(cwd, "rev-list", "--count", target + "..HEAD")
        if (!ahead.ok) return held(said(ahead))
        if (ahead.out === "0") return { ok: true } satisfies Landed

        // The target can move while the checks run, say by a commit from the Changes panel.
        for (let tries = 0; tries < 3; tries++) {
          const merged = yield* git(cwd, "merge", "--no-edit", target)
          if (!merged.ok) {
            const conflicts = yield* conflictsIn(tools, cwd, target)
            if (conflicts.length > 0) return conflicted(target, conflicts)
            yield* git(cwd, "merge", "--abort")
            return held(`${target} could not be merged into it: ${said(merged)}`)
          }
          const ran: Array<Check> = []
          for (const check of checks) {
            const failed = yield* restore(failure(check, cwd))
            const command = check.join(" ")
            if (Option.isSome(failed)) return { ...held(failed.value.reason), checks: [...ran, { command, ok: false, error: failed.value.error?.trim().slice(0, 500) }] }
            ran.push({ command, ok: true })
          }
          // What was checked is what is merged, so a check may not leave edits behind.
          if (!(yield* clean(cwd))) return held("The checks changed files that git tracks. Commit those changes, or undo them.")
          const commit = (yield* git(cwd, "rev-parse", "HEAD")).out
          const current = yield* git(root, "symbolic-ref", "--short", "HEAD")
          if (current.out !== target) return held(`The main checkout is no longer on ${target}. Switch it back to merge this work.`)
          const base = (yield* git(root, "rev-parse", "HEAD")).out
          const moved = yield* git(root, "merge", "--ff-only", commit)
          if (moved.ok) return { ok: true, commit: commit.slice(0, 7), base } satisfies Landed
          const behind = (yield* git(root, "merge-base", "--is-ancestor", target, commit)).ok
          if (behind) return held(`The main checkout has uncommitted changes in the way: ${said(moved)}`)
        }
        return held(`${target} kept changing while the checks ran. Try again.`)
      })
      return Effect.acquireUseRelease(
        restore(Semaphore.take(merging, 1)),
        () => attempt,
        () => Semaphore.release(merging, 1),
      )
    }

    /** Removes builder `id`'s worktree. Work that was never merged stays on its branch. */
    const remove = Effect.fn("Worktrees.remove")(function* (id: string) {
      const cwd = path(id)
      const branch = branchOf(id)
      if (yield* exists(join(cwd, ".git"))) {
        if (!(yield* clean(cwd))) {
          yield* git(cwd, "add", "-A")
          const saved = yield* git(cwd, "commit", "--no-verify", "-m", "Unfinished work of a deleted thread")
          // Better a leftover folder than lost work.
          if (!saved.ok) return yield* Effect.logWarning(`Kept ${cwd}: its changes could not be saved.`, said(saved))
        }
        yield* git(root, "worktree", "remove", "--force", cwd)
      }
      const target = yield* targetOf(tools, root, id)
      if (target !== "" && (yield* git(root, "merge-base", "--is-ancestor", branch, target)).ok) yield* git(root, "branch", "-D", branch)
    }, Effect.uninterruptible)

    return { path, modules, open, unfinishedMerge, land, remove, target, checks: checks.map((check) => check.join(" ")) }
  })
export type Worktrees = Effect.Success<ReturnType<typeof makeWorktrees>>
