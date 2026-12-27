import { Context, Effect, Layer, Stream, SubscriptionRef } from "effect"
import { expect, it } from "@effect/vitest"
import type { RefreshStatus } from "@adeptus/core/web"
import { Testing } from "@adeptus/core/testing"
import { Store } from "@adeptus/core/advanced"
import * as Cache from "@adeptus/core/cache"
import { TestClock } from "effect/testing"
import { type Conversation, layoutIn, Thread, type ThreadSummary } from "./model/threads"
import { vi } from "vitest"
import { LiveFeed } from "./model/turn"
import { app } from "./app"
import { drawing, type Drawn, find, hold, mounting, run } from "./testing/page.fake"
import { fakeThreads, panes, thread } from "./testing/threads.fake"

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
    yield* feed.watch({ threads: 0, tree: 0, accounts: 0, places: 0 }, yield* SubscriptionRef.make<RefreshStatus>({ _tag: "Idle" }))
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
    /** Those that tell of a deletion. The conversations come with their thread. */
    const reads: string[] = []
    const services = fakeThreads(removed, thread, (path) => (path !== "/_data/log" && reads.push(path), offline.includes(path)))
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
    yield* feed.watch({ threads: 0, tree: 0, accounts: 0, places: 0 }, refresh)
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

it.effect("moves the focus from the menu of a row on the main page to its merge or its title, and to the headline once the row is gone", () =>
  Effect.gen(function* () {
    const waits = (id: string, more: Partial<Conversation>): ThreadSummary => ({ ...thread, id, conversation: { branch: id, target: "main", state: "ready", head: "h", ahead: 1, behind: 0, tries: 0, merges: [], left: [], ...more } })
    const threads = [waits("ready", {}), waits("held", { state: "held", clean: true, tries: 3, checkedAt: 1, why: "It was stopped." })]
    const page = yield* (yield* drawing(fakeThreads(new Set(), thread, () => false, { layout: "sidebar", threads, main: { name: "main", read: true } }), "thread main-page"))("/main")
    let focused = ""
    class Element extends EventTarget {
      isConnected = true
      constructor(readonly is: string, readonly node: Drawn) { super() }
      closest() { return null }
      contains() { return true }
      // A button's control asks for these two.
      matches() { return true }
      hasAttribute() { return true }
      getAttribute(name: string) { return this.node.attributes[name] ?? null }
      focus() { focused = this.is }
    }
    let changed = () => {}
    yield* Effect.acquireRelease(
      Effect.sync(() => vi.stubGlobal("Element", Element).stubGlobal("document", { activeElement: { contains: () => true } })
        .stubGlobal("MutationObserver", class { constructor(told: () => void) { changed = told } observe() {} disconnect() {} })),
      () => Effect.sync(() => vi.unstubAllGlobals()),
    )
    const { signal, left } = yield* mounting
    const put = (connect: typeof hold, is: string, wanted: (node: Drawn) => boolean) => Effect.gen(function* () {
      const node = find(page, wanted)!
      const element = new Element(is, node)
      yield* connect(node, element, signal)
      return element
    })
    yield* put(hold, "headline", ({ tag }) => tag === "h1")
    yield* put(hold, "merge", ({ attributes }) => attributes["data-router-key"] === "merge-ready")
    const [, title] = yield* Effect.forEach(["ready", "held"], (id) => put(hold, "title", ({ attributes }) => attributes.class === "title" && attributes.href === "/t/" + id))
    const list = yield* put(run, "list", ({ attributes }) => attributes.class === "main-view")
    /** What is pressed in a menu gives the focus back to the menu's button. Then the row changes, and has no menu any more. */
    const from = (id: string) => {
      const button = new Element("menu", find(page, ({ attributes }) => attributes.id === `more-${id}-trigger`)!)
      list.dispatchEvent(Object.defineProperty(new Event("focusin"), "target", { value: button }))
      button.isConnected = false
      changed()
      return focused
    }
    expect([from("ready"), from("held")]).toEqual(["merge", "title"])
    title!.isConnected = false
    expect(from("held")).toBe("headline")
    yield* left
  }).pipe(Effect.provide(panes)),
)

it("keeps the sidebar until the browser picks the other layout", () => {
  expect([null, "", "x=1; adeptus-code-layout=other", "x=1; adeptus-code-layout=sides"].map(layoutIn)).toEqual(["sidebar", "sidebar", "sidebar", "sides"])
})
