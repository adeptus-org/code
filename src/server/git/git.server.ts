import { execFile } from "node:child_process"
import { access, constants } from "node:fs/promises"
import { join } from "node:path"
import { Context, Effect, Layer, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

export interface Answer {
  readonly ok: boolean
  readonly out: string
  readonly err: string
}

/** Finds the git to start, once for each PATH. On a Mac, /usr/bin/git only looks up the real one and starts
 * that, which takes longer than most answers. Git itself says where its programs are, and it is among them. */
const program = (programs: Map<string, Promise<string>>) => {
  if (process.platform !== "darwin") return Promise.resolve("git")
  const path = process.env.PATH ?? ""
  const found = programs.get(path) ?? new Promise<string>((resolve) =>
    execFile("git", ["--exec-path"], (error, out) => {
      const real = join(out.trim(), "git")
      if (error || out.trim() === "") return resolve("git")
      access(real, constants.X_OK).then(() => resolve(real), () => resolve("git"))
    }))
  programs.set(path, found)
  return found
}

/** Runs git in the folder `cwd`, and answers with what it said, also when it refuses. No shell runs,
 * so a message or a path is only ever an argument. Interrupting it stops git, so whatever changes a
 * repository runs in `Effect.uninterruptible`: git cut short leaves its lock or half a merge behind. */
const makeRun = (spawner: ChildProcessSpawner.ChildProcessSpawner["Service"]) => {
  const programs = new Map<string, Promise<string>>()
  return (cwd: string, args: ReadonlyArray<string>, input?: string) =>
    Effect.gen(function* () {
      const start = (command: string) => spawner.spawn(
        // Not a process group of its own: Effect ends the whole group when git exits, with what git
        // leaves running on purpose, such as its file monitor or a hook's background job.
        ChildProcess.make(command, args, { cwd, detached: false, stdin: input === undefined ? "ignore" : Stream.encodeText(Stream.make(input)) }),
      )
      const real = yield* Effect.promise(() => program(programs))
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
}
export type RunGit = ReturnType<typeof makeRun>

/** Git, and what was learned from it that never changes. The whole server shares one. */
export class Git extends Context.Service<Git, {
  readonly run: RunGit
  /** The merge bases that git was asked for, by the two commits. */
  readonly bases: Map<string, string>
}>()("harness/Git") {
  static readonly layer = Layer.effect(Git, Effect.map(ChildProcessSpawner.ChildProcessSpawner, (spawner) => ({ run: makeRun(spawner), bases: new Map<string, string>() })))
}
