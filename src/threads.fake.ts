import { Effect, Layer } from "effect"
import { Thread, ThreadNotFound, Workspace, type ThreadSummary } from "./threads"

/** The thread screen's reads over fixed data, for tests. */
export const thread: ThreadSummary = { id: "a1", prompt: "What does src/app.ts do?\nKeep it short.", title: "What does src/app.ts do?\nKeep it short.", latest: "What does src/app.ts do?\nKeep it short.", turns: 1, state: "done", mode: "build", model: "sonnet", effort: "high" }

const repository = { project: "demo", providers: { claude: true, codex: false } }
export const fakeThreads = Layer.mergeAll(
  Workspace.toLayer(() =>
    Effect.succeed({
      ...repository,
      versions: { threads: 0, tree: 0 },
      branch: "main",
      threads: [thread],
      paths: ["src/app.ts"],
      builders: [],
      files: [{ path: "src/app.ts", added: 1, removed: 1, cut: false, lines: [{ sign: "+" as const, code: "const added = 1" }] }],
    }),
  ),
  Thread.toLayer(({ id, with: side }) => (id === thread.id
    ? Effect.succeed({ ...repository, ...thread, beside: side === "b2" ? { ...thread, id: side } : null })
    : Effect.fail(new ThreadNotFound({ id })))),
)
