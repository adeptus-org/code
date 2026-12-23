import { Context, Effect, Layer, Stream, SubscriptionRef } from "effect"
import { expect, it } from "@effect/vitest"
import type { RefreshStatus } from "@adeptus/core/web"
import { Testing } from "@adeptus/core/testing"
import { Store } from "@adeptus/core/advanced"
import * as Cache from "@adeptus/core/cache"
import { TestClock } from "effect/testing"
import { keepTabs, layoutIn, Thread, tabsIn } from "./threads"
import { vi } from "vitest"
import { LiveFeed, Turn } from "./turn"
import { app, edgesOf, leftOf, noticeFor, trackPaneFocus } from "./app"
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

it.effect("knows since when the server can't be heard, until it can again", () =>
  Effect.gen(function* () {
    const opened: Source[] = []
    class Source extends EventTarget {
      static readonly CLOSED = 2
      readyState = 0
      onerror?: () => void
      constructor() { super(); opened.push(this) }
      close() {}
      fail(readyState: number) {
        this.readyState = readyState
        this.onerror!()
        this.dispatchEvent(new Event("error"))
      }
    }
    yield* Effect.acquireRelease(Effect.sync(() => vi.stubGlobal("EventSource", Source)), () => Effect.sync(() => vi.unstubAllGlobals()))
    const services = fakeThreads()
    const router = yield* Testing.router(app, { services })
    const feed = yield* Layer.build(LiveFeed.layer.pipe(Layer.provide(services))).pipe(
      Effect.map((context) => Context.get(context, LiveFeed)), Store.provide(router.store))
    yield* feed.watch({ threads: 0, tree: 0, accounts: 0 }, yield* SubscriptionRef.make<RefreshStatus>({ _tag: "Idle" }))
    const lostAfter = (millis: number) => Effect.andThen(TestClock.adjust(millis), SubscriptionRef.get(feed.lost))
    expect(yield* lostAfter(1000)).toBeUndefined()
    // The browser connects again by itself. Later failures don't move the time.
    opened[0]!.fail(0)
    expect(yield* lostAfter(3000)).toBe(1000)
    opened[0]!.fail(0)
    expect(yield* lostAfter(1000)).toBe(1000)
    // It is back once what changed meanwhile has been read, not as soon as it connects.
    opened[0]!.dispatchEvent(new Event("open"))
    expect(yield* lostAfter(0)).toBe(1000)
    opened[0]!.dispatchEvent(new MessageEvent("threads", { data: "1" }))
    expect(yield* lostAfter(0)).toBeUndefined()
    // It gives up, and the feed opens another connection.
    opened[0]!.fail(Source.CLOSED)
    expect(yield* lostAfter(500)).toBe(5000)
    opened[1]!.dispatchEvent(new MessageEvent("threads", { data: "1" }))
    expect(yield* lostAfter(0)).toBeUndefined()
  }),
)

it.effect("shows a deletion the feed announced once, whichever of its reads failed", () =>
  Effect.gen(function* () {
    const opened: Source[] = []
    class Source extends EventTarget {
      constructor() { super(); opened.push(this) }
      close() {}
    }
    yield* Effect.acquireRelease(Effect.sync(() => vi.stubGlobal("EventSource", Source)), () => Effect.sync(() => vi.unstubAllGlobals()))
    const removed = new Set<string>()
    let offline: ReadonlyArray<string> = []
    const reads: string[] = []
    const services = fakeThreads(removed, thread, (path) => (reads.push(path), offline.includes(path)))
    // The browser's own cache, which keeps what it reads.
    const router = yield* Testing.router(app, { services: Layer.merge(services, Store.ports(Cache.memory)) })
    const feed = yield* Layer.build(LiveFeed.layer.pipe(Layer.provide(services))).pipe(
      Effect.map((context) => Context.get(context, LiveFeed)), Store.provide(router.store))
    // What the mounted app's RouterStatus says, from the same screen.
    const refresh = yield* SubscriptionRef.make<RefreshStatus>({ _tag: "Idle" })
    yield* router.changes.pipe(
      Stream.map(({ screen }): RefreshStatus => {
        const parts = screen._tag === "Ready" ? [...screen.layouts, screen] : []
        const [first, ...rest] = parts.flatMap(({ key, refreshError: error }) => error ? [{ key, error }] : [])
        return first ? { _tag: "Failed", failures: [first, ...rest] } : { _tag: "Idle" }
      }),
      Stream.changes,
      Stream.runForEach((next) => SubscriptionRef.set(refresh, next)),
      Effect.forkScoped,
    )
    /** Lets time pass a little at a time, so that what each step starts can end. */
    const pass = (seconds: number) => Effect.repeat(TestClock.adjust("250 millis"), { times: seconds * 4 - 1 })
    yield* feed.watch({ threads: 0, tree: 0, accounts: 0 }, refresh)
    yield* TestClock.adjust(0)
    let version = 0
    const remove = (id: string) => Effect.gen(function* () {
      removed.add(id)
      reads.length = 0
      opened[0]!.dispatchEvent(new MessageEvent("threads", { data: String(++version) }))
      // Several turns for the reads to start and end, well before they are checked.
      for (let turn = 0; turn < 10; turn++) yield* TestClock.adjust(1)
    })
    const href = "/t/a1?with=b2"
    // The router draws what it kept, then reads it again.
    const open = Effect.gen(function* () {
      removed.clear()
      yield* TestClock.adjust("1 minute")
      yield* router.navigate("/")
      yield* router.navigate(href)
      yield* pass(1)
    })
    const both = ["/_data/thread", "/_data/workspace"]
    for (const [failing, id] of [[["/_data/thread"], "a1"], [["/_data/thread"], "b2"], [["/_data/workspace"], "a1"], [both, "b2"], [[], "a1"]] as const) {
      yield* open
      expect((yield* router.state).screen).toMatchObject({ data: { id: "a1", beside: { id: "b2" } } })
      offline = failing
      yield* remove(id)
      expect(reads.toSorted()).toEqual(both)
      yield* pass(5)
      // Only a read that failed is asked for again.
      expect(new Set(reads.slice(2))).toEqual(new Set(failing))
      offline = []
      yield* pass(5)
      expect((yield* router.state).screen).toMatchObject({
        _tag: "Ready", href, data: id === "a1" ? { id: null, beside: { id: "b2" } } : { id: "a1", beside: null },
      })
      reads.length = 0
      yield* pass(60)
      expect(reads).toEqual([])
    }
    // Leaving the page during an outage ends the retries for its thread.
    yield* open
    offline = ["/_data/thread"]
    yield* remove("a1")
    yield* pass(5)
    expect(reads.length).toBeGreaterThan(2)
    yield* router.navigate("/")
    reads.length = 0
    yield* pass(60)
    expect(reads).toEqual([])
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
      const field = { isConnected: true, closest: () => null }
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

it.effect("opens a helper beside its commander without a sidebar, and on its own page with one", () =>
  Effect.gen(function* () {
    const threads = [thread, { ...thread, id: "b2", parent: "a1" }, { ...thread, id: "c3", parent: "deleted" }]
    const goes = (layout: "sides" | "sidebar", href: string) => Effect.gen(function* () {
      const router = yield* Testing.router(app, { services: fakeThreads(new Set(), thread, () => false, { layout, threads }) })
      yield* router.navigate(href).pipe(Effect.ignore)
      return (yield* router.state).screen.href
    })
    expect(yield* goes("sides", "/t/b2")).toBe("/t/a1?with=b2")
    expect(yield* goes("sides", "/t/b2?panel=changes")).toBe("/t/a1?panel=changes&with=b2")
    // Its dialogs belong to its own page, and a deleted commander has none.
    expect(yield* goes("sides", "/t/b2?manage=rename")).toBe("/t/b2?manage=rename")
    expect(yield* goes("sides", "/t/c3")).toBe("/t/c3")
    expect(yield* goes("sidebar", "/t/b2")).toBe("/t/b2")
  }),
)

it("keeps the sidebar until the browser picks the other layout", () => {
  expect([null, "", "x=1; adeptus-code-layout=other", "x=1; adeptus-code-layout=sides"].map(layoutIn)).toEqual(["sidebar", "sidebar", "sidebar", "sides"])
})

it("remembers the tabs of threads that it doesn't know, unless there are too many", () => {
  expect([null, "adeptus-code-tabs=", "x=1; adeptus-code-tabs=b2.a1.b2.<b>; y=2"].map(tabsIn)).toEqual([[], [], ["b2", "a1"]])
  expect(keepTabs(["a", "elsewhere"], ["b", "a"], ["a", "b"])).toEqual(["a", "elsewhere", "b"])
  const many = Array.from({ length: 80 }, (_, index) => "t" + index)
  // First the ones that may be gone, then the oldest, and never one that has to be there.
  expect(keepTabs(many, ["new"], many.filter((id) => id !== "t7"))).toEqual([...many.filter((id) => id !== "t7"), "new"])
  expect(keepTabs(many, ["t0", "new"], [...many, "new"])).toEqual([...many.filter((id) => id !== "t1"), "new"])
})

it("counts the tabs past each edge of the strip whose sign can't be seen, and finds the nearest", () => {
  const sign = (id: string, left: number) => ({ id, left, right: left + 24 })
  const signs = [sign("a", -300), sign("b", 20), sign("c", 500), sign("d", 960), sign("e", 1400)]
  const strip = { left: 0, right: 1000 }
  expect(edgesOf({ ...strip, before: 400, after: 600 }, signs)).toEqual({ left: { more: true, needs: 2, nearest: "b" }, right: { more: true, needs: 2, nearest: "d" } })
  // Nothing fades at an end of the strip, so a sign there is in sight. Its own padding is no more tabs.
  expect(edgesOf({ ...strip, before: 4, after: 4 }, signs.slice(1, 4))).toEqual({ left: { more: false, needs: 0, nearest: undefined }, right: { more: false, needs: 0, nearest: undefined } })
  expect(edgesOf({ ...strip, before: 400, after: 600 }, [])).toMatchObject({ left: { more: true, needs: 0 }, right: { more: true, needs: 0 } })
})

it("drops New thread's draft only for the thread that it started", () => {
  const draft = { text: "Build it\n", submitted: "Build it\n" }
  expect(leftOf(draft, { turns: 1, latest: "Build it" })).toBe("")
  // Typed on while the thread started.
  expect(leftOf({ ...draft, text: "Build it\nThen test it" }, { turns: 1, latest: "Build it" })).toBe("Then test it")
  expect(leftOf(draft, { turns: 1, latest: "Something else" })).toBeUndefined()
  expect(leftOf(draft, { turns: 2, latest: "Build it" })).toBeUndefined()
  // Never sent, or refused.
  expect(leftOf({ text: "Build it", submitted: undefined }, { turns: 1, latest: "Build it" })).toBeUndefined()
})
