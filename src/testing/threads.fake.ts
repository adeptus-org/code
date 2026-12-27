import { Effect, Layer } from "effect"
import { Query } from "@adeptus/core"
import { PersonApi } from "../domain/PersonApi.api"
import type { connectWords } from "../screens/connect/plans"
import { Landmarks } from "../screens/parts/landmarks"
import { CallTexts, Held, Log, readOn, SideTurn, Turn, unread, type Entry } from "../model/turn"
import { Actions, Merged, Plans, Thread, Workspace, type Layout, type HelperChanges, type MainBranch, type Place, type ThreadSummary } from "../model/threads"

/** What reads the conversations of a page's two panes, with what they have, and the page's landmarks. */
export const panes = Layer.merge(Layer.provideMerge(Layer.merge(Turn.layer, SideTurn.layer), Held.layer), Landmarks.layer)

/** The thread screen's reads over fixed data, for tests. They fail while `offline` says so. */
export const thread: ThreadSummary = { id: "a1", title: "What does src/app.ts do?\nKeep it short.", turns: 1, state: "done", mode: "build", model: "sonnet", effort: "high" }

export const checkout: Place = { path: "/demo", branch: "main", own: false }
const open = (thread: ThreadSummary) => ({ ...thread, latest: thread.title, place: thread.apart ? { path: "/demo/w/" + thread.id, branch: "builder/" + thread.id, own: true } : checkout, asked: { _tag: "Words" as const, text: thread.title }, others: [], exchanges: [], asking: [], crewed: [], line: [], passed: [], queued: [] })
/** A log that ends as the thread's summary says. */
export const logOf = ({ title, state, turns, mode, model, effort }: ThreadSummary): ReadonlyArray<Entry> => Array.from({ length: turns }, (_, turn): ReadonlyArray<Entry> => [
  { at: 0, event: { _tag: "prompt", text: title, mode, model, effort } },
  { at: 1, event: { _tag: "text", text: "Reply " + (turn + 1) } },
  ...(turn < turns - 1 || state === "done" ? [{ at: 2, event: { _tag: "done" as const, ok: true, ms: 2000 } }]
    : state === "running" ? [] : [{ at: 2, event: { _tag: "failed" as const, reason: state === "stopped" ? "Stopped." : "It broke." } }]),
]).flat()
const repository = { project: "demo", providers: { claude: true, codex: false }, layout: "sidebar" as Layout }
export const fakeThreads = (removed = new Set<string>(), current = thread, offline = (_path: string) => false, { layout, threads, helper = false, builders = [], plans = {}, main }: { readonly layout: Layout; readonly threads: ReadonlyArray<ThreadSummary>; /** Whether the thread beside is a helper of the page's own. */ readonly helper?: boolean; readonly builders?: ReadonlyArray<HelperChanges>; readonly plans?: Parameters<typeof connectWords>[0]; readonly main?: MainBranch } = { layout: "sidebar", threads: [thread] }) => Layer.mergeAll(
  Held.layer,
  // The app's forms need it, as in src/stop.test.ts. No crew's is sent over this data, so one that is sent fails.
  Layer.mock(PersonApi.Client, { CrewJobs: {} as never, UsualJobs: {} as never }),
  Workspace.toLayer(() =>
    offline("/_data/workspace") ? Effect.fail(new Query.TransportError({ path: "/_data/workspace", message: "offline" })) : Effect.succeed({
      ...repository,
      layout,
      versions: { threads: 0, tree: 0, accounts: 0, places: 0 },
      checkout,
      plans,
      threads,
      paths: ["src/app.ts"],
      builders,
      ...(main && { main }),
      read: true,
      files: [{ path: "src/app.ts", added: 1, removed: 1, cut: false, lines: [{ sign: "+" as const, code: "const added = 1" }] }],
    }),
  ),
  Plans.toLayer(() => Effect.succeed({ claude: { state: "connected" as const }, codex: { state: "missing" as const } })),
  Log.toLayer(({ id }) => offline("/_data/log") ? Effect.fail(new Query.TransportError({ path: "/_data/log", message: "offline" }))
    : Effect.succeed(removed.has(id) || (id !== current.id && id !== "b2") ? null : logOf(current).reduce(readOn, unread(id)))),
  CallTexts.toLayer(() => Effect.succeed(null)),
  Merged.toLayer(() => Effect.succeed([])),
  Actions.toLayer(() => Effect.succeed({ now: 0, acts: [] })),
  Thread.toLayer(({ id, with: side }) => offline("/_data/thread") ? Effect.fail(new Query.TransportError({ path: "/_data/thread", message: "offline" })) : Effect.succeed({
    ...repository,
    layout,
    ...(id === current.id && !removed.has(id) ? open(current) : { id: null }),
    crew: null,
    beside: side === "b2" && !removed.has(side) ? { ...open(current), id: side, ...(helper && { parent: current.id, others: [current] }) } : null,
  })),
)
