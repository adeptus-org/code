import { Effect } from "effect"
import { expect, it } from "@effect/vitest"
import { Testing } from "@adeptus/core/testing"
import { Store } from "@adeptus/core/advanced"
import { TestClock } from "effect/testing"
import { Thread } from "./threads"
import { app } from "./app"
import { fakeThreads, thread } from "./threads.fake"

// The router runs without a browser: in-memory history, no session, no cache and
// nothing drawing the screens. `it.effect` gives the test a Scope and a TestClock.
it.effect("opens a thread, and shows a missing one at its own URL", () =>
  Effect.gen(function* () {
    const router = yield* Testing.router(app, { services: fakeThreads() })
    yield* router.navigate("/t/a1")
    expect((yield* router.state).screen).toMatchObject({ _tag: "Ready", href: "/t/a1", data: thread })
    // A step's inspector has its own address on the same page, so it can be shared.
    yield* router.navigate("/t/a1?step=toolu_1")
    expect((yield* router.state).screen).toMatchObject({ _tag: "Ready", href: "/t/a1?step=toolu_1", search: { step: "toolu_1" } })
    // A thread the server forgot renders at the destination, so its URL stays shareable.
    yield* router.navigate("/t/gone").pipe(Effect.ignore)
    const state = yield* router.state
    expect(state.screen.href).toBe("/t/gone")
    expect(state.screen).toMatchObject({ _tag: "Ready", data: { id: null } })
  }),
)

it.effect("refreshes either deleted pane in place even with a stale sidebar", () =>
  Effect.gen(function* () {
    const removed = new Set<string>()
    const router = yield* Testing.router(app, { services: fakeThreads(removed) })
    for (const id of ["a1", "b2"]) {
      removed.clear()
      const href = "/t/a1?with=b2"
      yield* router.navigate(href)
      expect((yield* router.state).screen).toMatchObject({ data: { id: "a1", beside: { id: "b2" } } })
      removed.add(id)
      yield* Thread.invalidateAll.pipe(Store.provide(router.store))
      yield* TestClock.adjust(1)
      expect((yield* router.state).screen).toMatchObject({
        _tag: "Ready", href,
        data: id === "a1" ? { id: null, beside: { id: "b2" } } : { id: "a1", beside: null },
      })
      yield* router.navigate("/")
    }
  }),
)
