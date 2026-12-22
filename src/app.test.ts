import { Context, Effect, Layer } from "effect"
import { expect, it } from "@effect/vitest"
import { Testing } from "@adeptus/core/testing"
import { Store } from "@adeptus/core/advanced"
import { TestClock } from "effect/testing"
import { Thread } from "./threads"
import { vi } from "vitest"
import { LiveFeed, Turn } from "./turn"
import { app, noticeFor, trackPaneFocus } from "./app"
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

it.effect("shows a deletion the feed announced once a failed refresh can be read again", () =>
  Effect.gen(function* () {
    const opened: Source[] = []
    class Source extends EventTarget {
      constructor() { super(); opened.push(this) }
      close() {}
    }
    yield* Effect.acquireRelease(Effect.sync(() => vi.stubGlobal("EventSource", Source)), () => Effect.sync(() => vi.unstubAllGlobals()))
    const removed = new Set<string>()
    let offline = false
    const failed = new Set<string>()
    const services = fakeThreads(removed, thread, (path) => offline && !!failed.add(path))
    const router = yield* Testing.router(app, { services })
    yield* router.navigate("/t/a1?with=b2")
    const feed = yield* Layer.build(LiveFeed.layer.pipe(Layer.provide(services))).pipe(
      Effect.map((context) => Context.get(context, LiveFeed)), Store.provide(router.store))
    yield* feed.watch({ threads: 0, tree: 0, accounts: 0 })
    yield* TestClock.adjust(0)
    // The deletion's one event arrives, but the reads it asks for don't get through.
    offline = true
    removed.add("a1")
    opened[0]!.dispatchEvent(new MessageEvent("threads", { data: "1" }))
    yield* TestClock.adjust(1)
    yield* TestClock.adjust(1)
    expect([...failed].sort()).toEqual(["/_data/thread", "/_data/workspace"])
    expect((yield* router.state).screen).toMatchObject({ data: { id: "a1", beside: { id: "b2" } } })
    offline = false
    yield* TestClock.adjust("500 millis")
    yield* TestClock.adjust(1)
    expect((yield* router.state).screen).toMatchObject({ _tag: "Ready", href: "/t/a1?with=b2", data: { id: null, beside: { id: "b2" } } })
  }),
)

it.effect("recovers a deleted pane's draft and moves only the focus its removal lost", () =>
  Effect.gen(function* () {
    const turn = yield* Turn
    class Source extends EventTarget { close() {} }
    const saved = JSON.stringify({ ...thread, text: "Keep this draft" })
    yield* Effect.acquireRelease(
      Effect.sync(() => vi.stubGlobal("EventSource", Source).stubGlobal("sessionStorage", {
        getItem: (key: string) => key === "adeptus-code:draft:a1" ? saved : null,
      })),
      () => Effect.sync(() => vi.unstubAllGlobals()),
    )
    yield* turn.watch("a1", 1)
    yield* TestClock.adjust(0)
    for (const location of ["composer", "elsewhere", "other pane", "blurred"]) {
      const focus = vi.fn()
      const field = { isConnected: true }
      const body = {}
      const doc = Object.assign(new EventTarget(), { body, activeElement: location === "elsewhere" ? body : field })
      const pane = Object.assign(new EventTarget(), {
        ownerDocument: doc,
        contains: (node: unknown) => node === field,
        closest: () => ({ querySelector: () => ({ focus }) }),
      }) as unknown as HTMLElement
      const controller = new AbortController()
      trackPaneFocus(pane, turn, controller.signal)
      doc.activeElement = location === "other pane" ? {} : body
      pane.dispatchEvent(new Event("focusout"))
      if (location === "blurred") yield* Effect.yieldNow
      field.isConnected = false
      controller.abort()
      expect(yield* noticeFor(turn, "a1", pane)).toEqual({ deleted: true, draft: "Keep this draft" })
      expect(focus).toHaveBeenCalledTimes(location === "composer" ? 1 : 0)
    }
  }).pipe(Effect.provide(Turn.layer)),
)
