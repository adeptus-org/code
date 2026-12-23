import { Effect, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

export interface Answer {
  readonly ok: boolean
  readonly out: string
  readonly err: string
}

/** Runs git in the folder `cwd`, and answers with what it said, also when it refuses. No shell runs,
 * so a message or a path is only ever an argument. Interrupting it stops git, so whatever changes a
 * repository runs in `Effect.uninterruptible`: git cut short leaves its lock or half a merge behind. */
export const makeGit = Effect.map(
  ChildProcessSpawner.ChildProcessSpawner,
  (spawner) => (cwd: string, args: ReadonlyArray<string>, input?: string) =>
    Effect.gen(function* () {
      const child = yield* spawner.spawn(
        // Not a process group of its own: Effect ends the whole group when git exits, with what git
        // leaves running on purpose, such as its file monitor or a hook's background job.
        ChildProcess.make("git", args, { cwd, detached: false, stdin: input === undefined ? "ignore" : Stream.encodeText(Stream.make(input)) }),
      )
      const text = (output: typeof child.stdout) => Stream.mkString(Stream.decodeText(output))
      const [out, err, code] = yield* Effect.all([text(child.stdout), text(child.stderr), child.exitCode], { concurrency: "unbounded" })
      return { ok: code === 0, out, err } satisfies Answer
    }).pipe(
      Effect.scoped,
      // Git isn't installed, or the folder is gone.
      Effect.catch((error) => Effect.succeed<Answer>({ ok: false, out: "", err: error.message })),
    ),
)
export type Git = Effect.Success<typeof makeGit>
