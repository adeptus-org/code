import { Effect } from "effect"
import { expect, it } from "@effect/vitest"
import { ServerActions } from "@adeptus/core/server"
import { Testing } from "@adeptus/core/testing"
import { app, stop, stopBeside, threadPage } from "./app"
import { options } from "./app.server"
import type { ThreadSummary } from "./threads"
import { fakeThreads, thread } from "./threads.fake"

// A thread whose own turn is over can still be stopped, so its refusals have to show too.
const waiting: ReadonlyArray<readonly [string, Partial<ThreadSummary>]> = [
  ["its helpers work", { helpers: 1 }],
  ["its work is checked", { worktree: { branch: "builder/a1", state: "merging" } }],
]

for (const [while_, extra] of waiting) {
  it.effect(`says why a Stop was refused on a finished turn while ${while_}`, () =>
    Effect.gen(function* () {
      const server = yield* Testing.server(app, {
        ...options,
        services: fakeThreads(new Set(), { ...thread, state: "done", ...extra }),
        actions: [
          ServerActions.bind(threadPage, "stop", stop, () => Effect.fail("Main refused."), { fields: ["turns"] }),
          ServerActions.bind(threadPage, "stopBeside", stopBeside, () => Effect.fail("Beside refused."), { fields: ["thread", "turns"] }),
        ],
      })
      const pair = "/t/a1?with=b2"
      const said = (response: Response) =>
        Effect.map(Effect.promise(() => response.text()), (html) => [...html.matchAll(/>(Not stopped: [^<]+)</g)].map(([, text]) => text))
      expect(yield* said(yield* server.submit(pair, "stop", { turns: "1" }))).toEqual(["Not stopped: Main refused."])
      expect(yield* said(yield* server.submit(pair, "stopBeside", { thread: "b2", turns: "1" }))).toEqual(["Not stopped: Beside refused."])
      expect(yield* said(yield* server.submit(pair, "stop", { turns: "0" }))).toEqual([])
    }),
  )
}
