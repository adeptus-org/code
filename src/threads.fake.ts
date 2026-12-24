import { Effect, Layer } from "effect"
import { Query } from "@adeptus/core"
import { Actions, Plans, Thread, Workspace, type Layout, type ThreadSummary } from "./threads"

/** The thread screen's reads over fixed data, for tests. They fail while `offline` says so. */
export const thread: ThreadSummary = { id: "a1", prompt: "What does src/app.ts do?\nKeep it short.", title: "What does src/app.ts do?\nKeep it short.", latest: "What does src/app.ts do?\nKeep it short.", turns: 1, state: "done", mode: "build", model: "sonnet", effort: "high" }

const open = (thread: ThreadSummary) => ({ ...thread, asked: { _tag: "Words" as const, text: thread.latest }, others: [], exchanges: [], asking: [], crewed: [], passed: [], queued: [] })
const repository = { project: "demo", providers: { claude: true, codex: false }, layout: "sidebar" as Layout }
export const fakeThreads = (removed = new Set<string>(), current = thread, offline = (_path: string) => false, { layout, threads, helper = false }: { readonly layout: Layout; readonly threads: ReadonlyArray<ThreadSummary>; /** Whether the thread beside is a helper of the page's own. */ readonly helper?: boolean } = { layout: "sidebar", threads: [thread] }) => Layer.mergeAll(
  Workspace.toLayer(() =>
    offline("/_data/workspace") ? Effect.fail(new Query.TransportError({ path: "/_data/workspace", message: "offline" })) : Effect.succeed({
      ...repository,
      layout,
      versions: { threads: 0, tree: 0, accounts: 0 },
      branch: "main",
      threads,
      paths: ["src/app.ts"],
      builders: [],
      files: [{ path: "src/app.ts", added: 1, removed: 1, cut: false, lines: [{ sign: "+" as const, code: "const added = 1" }] }],
    }),
  ),
  Plans.toLayer(() => Effect.succeed({ claude: { state: "connected" as const }, codex: { state: "missing" as const } })),
  Actions.toLayer(() => Effect.succeed({ now: 0, acts: [] })),
  Thread.toLayer(({ id, with: side }) => offline("/_data/thread") ? Effect.fail(new Query.TransportError({ path: "/_data/thread", message: "offline" })) : Effect.succeed({
    ...repository,
    layout,
    ...(id === current.id && !removed.has(id) ? open(current) : { id: null }),
    crew: null,
    beside: side === "b2" && !removed.has(side) ? { ...open(current), id: side, ...(helper && { parent: current.id, others: [current] }) } : null,
  })),
)
