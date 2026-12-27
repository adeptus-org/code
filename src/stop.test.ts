import { Effect, Layer, Option } from "effect"
import { expect, it } from "@effect/vitest"
import { Testing } from "@adeptus/core/testing"
import { Accounts } from "./server/agents/accounts.server"
import { app } from "./app"
import { options } from "./app.server"
import type { ThreadSummary } from "./model/threads"
import { fakeThreads, thread } from "./testing/threads.fake"
import { WorkingTree } from "./server/git/tree.server"
import { Refused } from "./server/refused.server"
import actions from "./server/turns/turn.actions.server"
import { Turns } from "./server/turns/turns.server"

// A thread whose own turn is over can still be stopped, so its refusals have to show too.
const stoppable: ReadonlyArray<readonly [string, Partial<ThreadSummary>]> = [
  ["it works", { state: "running" }],
  ["its helpers work", { helpers: 1 }],
  ["its work is checked", { worktree: { branch: "builder/a1", state: "merging" } }],
]

for (const [while_, extra] of stoppable) {
  it.effect(`says why a Stop was refused while ${while_}, only on the turn and thread it was for`, () =>
    Effect.gen(function* () {
      const server = yield* Testing.server(app, {
        ...options,
        services: Layer.mergeAll(
          fakeThreads(new Set(), { ...thread, turns: 2, ...extra }),
          Layer.mock(Turns, { stop: (id) => Effect.fail(new Refused({ message: id + " refused." })), read: Option.none, soFar: Option.none, get: Option.none, open: Option.none }),
          Layer.mock(Accounts, {}),
          Layer.mock(WorkingTree, { edited: () => 0, place: () => undefined }),
        ),
        // The server's own list: the page hears back only the fields that it names for each form.
        actions,
      })
      const said = (intent: string, fields: Record<string, string>) =>
        Effect.gen(function* () {
          const response = yield* server.submit("/t/a1?with=b2", intent, fields)
          expect(response.status).toBe(422)
          const html = yield* Effect.promise(() => response.text())
          return [...html.matchAll(/<section[^>]*data-pane="(main|side)".*?<\/section>/gs)].flatMap(([pane, name]) =>
            [...pane.matchAll(/>Not stopped: ([^<]+)</g)].map(([, reason]) => name + ": " + reason))
        })
      expect(yield* said("stop", { turns: "2" })).toEqual(["main: a1 refused."])
      expect(yield* said("stop", { turns: "1" })).toEqual([])
      expect(yield* said("stopBeside", { thread: "b2", turns: "2" })).toEqual(["side: b2 refused."])
      expect(yield* said("stopBeside", { thread: "b2", turns: "1" })).toEqual([])
      expect(yield* said("stopBeside", { thread: "c3", turns: "2" })).toEqual([])
    }),
  )
}
