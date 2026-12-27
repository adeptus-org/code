import { execFile } from "node:child_process"
import { access, constants } from "node:fs/promises"
import { join } from "node:path"
import { Cache, Context, Effect, Layer, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

export interface Answer {
  readonly ok: boolean
  readonly out: string
  readonly err: string
}

/** Finds the git to start. On a Mac, /usr/bin/git only looks up the real one and starts that, which takes longer
 * than most answers. Git itself says where its programs are, and it is among them. */
const findProgram = Effect.gen(function* () {
  const folder = yield* Effect.callback<string>((resume) => {
    execFile("git", ["--exec-path"], (error, out) => resume(Effect.succeed(error ? "" : out.trim())))
  })
  if (folder === "") return "git"
  const real = join(folder, "git")
  return yield* Effect.promise(() => access(real, constants.X_OK).then(() => real, () => "git"))
})

/** Runs git in the folder `cwd`, and answers with what it said, also when it refuses. No shell runs,
 * so a message or a path is only ever an argument. Interrupting it stops git, so whatever changes a
 * repository runs in `Effect.uninterruptible`: git cut short leaves its lock or half a merge behind. */
const makeRun = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  // Once for each PATH. Whoever asks first may be interrupted, and the others wait for the same answer.
  const programs = yield* Cache.make({ capacity: 100, lookup: (_path: string) => Effect.uninterruptible(findProgram) })
  const program = Effect.suspend(() => process.platform === "darwin" ? Cache.get(programs, process.env.PATH ?? "") : Effect.succeed("git"))
  return (cwd: string, args: ReadonlyArray<string>, input?: string) =>
    Effect.gen(function* () {
      const start = (command: string) => spawner.spawn(
        // Not a process group of its own: Effect ends the whole group when git exits, with what git
        // leaves running on purpose, such as its file monitor or a hook's background job.
        ChildProcess.make(command, args, { cwd, detached: false, stdin: input === undefined ? "ignore" : Stream.encodeText(Stream.make(input)) }),
      )
      const real = yield* program
      // One that is gone since, as after an update of Xcode, never began, so the other one can.
      const child = yield* start(real).pipe(Effect.catch((error) => real === "git" ? Effect.fail(error) : start("git")))
      const text = (output: typeof child.stdout) => Stream.mkString(Stream.decodeText(output))
      const [out, err, code] = yield* Effect.all([text(child.stdout), text(child.stderr), child.exitCode], { concurrency: "unbounded" })
      return { ok: code === 0, out, err } satisfies Answer
    }).pipe(
      Effect.scoped,
      // Git isn't installed, or the folder is gone.
      Effect.catch((error) => Effect.succeed<Answer>({ ok: false, out: "", err: error.message })),
    )
})
export type RunGit = Effect.Success<typeof makeRun>

/** Git, and what was learned from it that never changes. The whole server shares one. */
export class Git extends Context.Service<Git, {
  readonly run: RunGit
  /** The merge bases that git was asked for, by the two commits. */
  readonly bases: Map<string, string>
}>()("harness/Git") {
  static readonly layer = Layer.effect(Git, Effect.map(makeRun, (run) => ({ run, bases: new Map<string, string>() })))
}
