import { Context, Effect, Exit, Fiber, Layer, Scope, SubscriptionRef } from "effect"
import { Query } from "@adeptus/core"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { Store } from "@adeptus/core/advanced"
import * as Cache from "@adeptus/core/cache"
import { Testing } from "@adeptus/core/testing"
import type { RefreshStatus } from "@adeptus/core/web"
import { app } from "./app"
import { drawing, find, paneOf, run, textOf } from "./testing/page.fake"
import { fakeThreads, panes, thread } from "./testing/threads.fake"
import { Thread } from "./model/threads"
import { Held, Log, LiveFeed, Opened, readOn, SideTurn, Turn, unread, type Entry, type TurnEvent } from "./model/turn"

const ask = (text: string): TurnEvent => ({ _tag: "prompt", text, mode: "build", model: "opus", effort: "high" })
const done: TurnEvent = { _tag: "done", ok: true, ms: 100 }
const entry = (event: TurnEvent, at = 0): Entry => ({ at, event })
const log = [
  ask("One"), { _tag: "start", provider: "claude", model: "opus", session: "s" }, { _tag: "text-start" }, { _tag: "text", text: "Look" }, { _tag: "spent", tokens: 3 }, { _tag: "text", text: " here" },
  { _tag: "tool", id: "a", name: "Read", detail: "x", input: "{}" }, { _tag: "tool-done", id: "a", ok: true, output: "x" }, { _tag: "text-start" }, { _tag: "text", text: "First" }, { ...done, cost: 2 },
  { _tag: "landed", ok: true }, { _tag: "title", text: "Named" }, ask("Two"), { _tag: "start", provider: "claude", model: "opus", session: "s" }, { _tag: "text", text: "Sec" }, { _tag: "text", text: "ond" }, { ...done, cost: 5 },
] satisfies ReadonlyArray<TurnEvent>
const entries = log.map((event, at) => entry(event, at))

class Source extends EventTarget {
  static readonly CLOSED = 2
  static opened: Array<Source> = []
  readyState = 1
  constructor(readonly url: string) { super(); Source.opened.push(this) }
  close() { this.readyState = Source.CLOSED }
  emit(event: TurnEvent) { this.dispatchEvent(new MessageEvent(event._tag, { data: JSON.stringify(entry(event)) })) }
}
const sources = Effect.acquireRelease(Effect.sync(() => { Source.opened = []; vi.stubGlobal("EventSource", Source) }), () => Effect.sync(() => vi.unstubAllGlobals()))

it("comes to the turns that a log tells of", () => {
  expect(entries.reduce(readOn, unread("a"))).toMatchObject({
    seen: entries.length, ended: 2, prompt: "Two", reply: ["Second"], status: { _tag: "Done", cost: 3 },
    history: [{ reply: ["Look here", "First"], steps: [{ caption: undefined }], landed: { ok: true } }],
  })
})

/** The app over a server whose logs take `takes`, have `seen` entries, and fail while it is `broken`. */
const served = Effect.gen(function* () {
  const server = { takes: 0, seen: 3, broken: false, logs: 0 }
  const read = Context.get(yield* Layer.build(fakeThreads()), Log)
  const services = Layer.mergeAll(fakeThreads(), Layer.succeed(Held, yield* Held), Layer.succeed(Log, (args, fetch) => Effect.suspend(() => {
    server.logs++
    return Effect.andThen(Effect.sleep(server.takes), server.broken ? Effect.fail(new Query.TransportError({ path: "/_data/log", message: "500" })) : Effect.map(read(args, fetch), (log) => log && { ...log, seen: args.id === "a1" ? server.seen : log.seen }))
  })))
  const router = yield* Testing.router(app, { services: Layer.merge(services, Store.ports(Cache.memory)) })
  return { server, router, services }
})

it.effect("keeps the page before until the thread's conversation is here, also on the way back to it", () =>
  Effect.gen(function* () {
    const { server, router } = yield* served
    server.takes = 1000
    for (const visit of ["first", "again"]) {
      yield* router.navigate("/inbox")
      // What was kept of it is old by then.
      yield* TestClock.adjust("6 seconds")
      yield* Log.invalidate({ id: "a1" }).pipe(Store.provide(router.store))
      const opening = yield* Effect.forkChild(router.navigate("/t/a1?with=b2"))
      yield* TestClock.adjust(999)
      expect((yield* router.state).screen.href, visit).toBe("/inbox")
      yield* TestClock.adjust(1)
      yield* Fiber.join(opening)
      expect((yield* router.state).screen).toMatchObject({ href: "/t/a1?with=b2", data: { log: { seen: 3, reply: ["Reply 1"], status: { _tag: "Done" } }, beside: { log: { id: "b2", seen: 3 } } } })
    }
  }).pipe(Effect.provide(panes)),
)

it.effect("opens a thread at its newest end after its first load went on without the page", () =>
  Effect.gen(function* () {
    yield* sources
    const { server, router, services } = yield* served
    const feed = Context.get(yield* Layer.build(LiveFeed.layer.pipe(Layer.provide(services))).pipe(Store.provide(router.store)), LiveFeed)
    yield* feed.watch({ threads: 0, tree: 0, accounts: 0, places: 0 }, yield* SubscriptionRef.make<RefreshStatus>({ _tag: "Idle" }))
    yield* router.navigate("/inbox")
    server.takes = 400
    const open = Effect.gen(function* () {
      const opening = yield* Effect.forkChild(router.navigate("/t/a1"))
      yield* Effect.repeat(TestClock.adjust("100 millis"), { times: 9 })
      yield* Fiber.join(opening)
      return (yield* router.state).screen
    })
    const leaving = yield* Effect.forkChild(Effect.exit(router.navigate("/t/a1")))
    yield* TestClock.adjust(300)
    yield* router.navigate("/connect")
    yield* Fiber.join(leaving)
    yield* TestClock.adjust(200)
    expect(server.logs).toBe(1)
    // The feed tells of a turn, however soon after.
    server.seen = 6
    Source.opened[0]!.dispatchEvent(new MessageEvent("threads", { data: "1" }))
    yield* TestClock.adjust(100)
    expect(yield* open).toMatchObject({ href: "/t/a1", data: { log: { seen: 6 } } })
    // It doesn't tell of what a turn adds while it runs.
    yield* router.navigate("/connect")
    yield* TestClock.adjust("1 second")
    server.seen = 9
    expect(yield* open).toMatchObject({ href: "/t/a1", data: { log: { seen: 9 } } })
  }).pipe(Effect.provide(panes)),
)

it.effect("loads a conversation only for a visit or a change, not again and again", () =>
  Effect.gen(function* () {
    const { server, router } = yield* served
    const quiet = Effect.gen(function* () {
      yield* TestClock.adjust("1 second")
      const { logs } = server
      yield* Effect.repeat(TestClock.adjust("100 millis"), { times: 99 })
      expect(server.logs).toBe(logs)
    })
    yield* router.navigate("/t/a1")
    expect(server.logs).toBe(1)
    yield* quiet
    // A step's address is on the same page.
    yield* router.navigate("/t/a1?step=toolu_1")
    expect((yield* router.state).screen).toMatchObject({ _tag: "Ready", href: "/t/a1?step=toolu_1" })
    yield* quiet
  }).pipe(Effect.provide(panes)),
)

it.effect("downloads no conversation that a pane already reads, until the pane leaves it", () =>
  Effect.gen(function* () {
    const { server, router } = yield* served
    const change = Effect.all([Thread.invalidateAll, Log.invalidateAll, Opened.invalidateAll]).pipe(Store.provide(router.store), Effect.andThen(TestClock.adjust("100 millis")))
    const shown = Effect.map(router.state, ({ screen }) => screen)
    yield* router.navigate("/t/a1")
    const page = yield* Scope.make()
    const pane = Context.get(yield* Layer.buildWithScope(Turn.layer, page), Turn)
    pane.of({ ...unread("a1"), ended: 1, seen: 7 })
    yield* pane.watch("a1", 1)
    const { logs } = server
    yield* change
    expect(yield* shown).toMatchObject({ data: { title: thread.title, log: { seen: 7 } } })
    expect(server.logs).toBe(logs)
    // Only the one beside is new.
    yield* router.navigate("/t/a1?with=b2")
    expect(yield* shown).toMatchObject({ data: { log: { seen: 7 }, beside: { log: { id: "b2", seen: 3 } } } })
    expect(server.logs).toBe(logs + 1)
    // Whoever left it doesn't know what came since.
    yield* Scope.close(page, Exit.void)
    yield* change
    expect(yield* shown).toMatchObject({ data: { log: { seen: 3 } } })
    expect(server.logs).toBe(logs + 3)
    // With a layer of the panes here, the one above would be the same and stay until the test ends.
  }).pipe(Effect.provide(Held.layer)),
)

it.effect("downloads a thread again that was closed beside, though its page stays", () =>
  Effect.gen(function* () {
    const { server, router } = yield* served
    const side = yield* SideTurn
    side.of({ ...unread("b2"), ended: 1, seen: 2 })
    yield* side.watch("b2", 1)
    yield* router.navigate("/t/a1?with=b2")
    expect((yield* router.state).screen).toMatchObject({ data: { beside: { log: { seen: 2 } } } })
    expect(server.logs).toBe(1)
    const alone = yield* (yield* drawing(fakeThreads()))("/t/a1")
    yield* run(alone, {}, new AbortController().signal)
    yield* router.navigate("/connect")
    yield* TestClock.adjust("1 second")
    yield* router.navigate("/t/a1?with=b2")
    expect((yield* router.state).screen).toMatchObject({ data: { beside: { log: { seen: 3 } } } })
  }).pipe(Effect.provide(panes)),
)

it.effect("stays on the page before when a thread can't be loaded, and says so at its own address", () =>
  Effect.gen(function* () {
    const { server, router } = yield* served
    yield* router.navigate("/inbox")
    server.broken = true
    yield* Effect.flip(router.navigate("/t/a1"))
    expect(yield* router.state).toMatchObject({ screen: { _tag: "Ready", href: "/inbox" }, origin: { phase: "failed" } })
    server.broken = false
    yield* router.navigate("/t/a1")
    expect((yield* router.state).screen).toMatchObject({ _tag: "Ready", href: "/t/a1", data: { log: { seen: 3 } } })
    const page = yield* (yield* drawing(fakeThreads(new Set(), undefined, (path) => path === "/_data/log")))("/t/a1")
    expect(textOf(page)).toContain("Could not load this thread")
    expect(find(page, (node) => node.tag === "a" && textOf(node) === "Try again")?.attributes.href).toBe("/t/a1")
  }).pipe(Effect.provide(panes)),
)

it.effect("draws both conversations on the server", () =>
  Effect.gen(function* () {
    const draw = yield* drawing(fakeThreads())
    const page = yield* draw("/t/a1?with=b2")
    for (const pane of ["main", "side"]) {
      expect(textOf(find(paneOf(page, pane), (node) => node.attributes.class === "reply")!)).toBe("Reply 1")
    }
  }),
)

it.effect("starts from the loaded log in one go, and streams only what follows it", () =>
  Effect.gen(function* () {
    yield* sources
    const pane = yield* Turn
    const ended = entries.reduce(readOn, unread("a"))
    const state = pane.of(ended)
    expect(yield* SubscriptionRef.get(state.reply)).toEqual(["Second"])
    // Nothing can follow while every turn has ended.
    yield* pane.watch("a", 2)
    yield* TestClock.adjust(0)
    expect(Source.opened).toHaveLength(0)
    yield* pane.watch("a", 3)
    yield* TestClock.adjust(0)
    expect(Source.opened.map(({ url }) => url)).toEqual([`/api/turns/a/events?after=${entries.length}`])
    for (const event of [ask("Three"), { _tag: "text" as const, text: "Third" }, done]) Source.opened[0]!.emit(event)
    yield* TestClock.adjust(0)
    expect(yield* SubscriptionRef.get(state.reply)).toEqual(["Third"])
    expect((yield* SubscriptionRef.get(state.history)).map(({ reply }) => reply)).toEqual([["Look here", "First"], ["Second"]])
    // A refresh of the page comes with a log that can be older or newer. The one on screen reads on by itself.
    expect(pane.of(ended)).toBe(state)
    expect(pane.of({ ...ended, seen: 99 })).toBe(state)
    // Another thread has a state of its own, so this one stays as it is until it is gone.
    expect(yield* SubscriptionRef.get(pane.of(unread("b")).reply)).toEqual([])
    expect(yield* SubscriptionRef.get(state.reply)).toEqual(["Third"])
  }).pipe(Effect.provide(panes)),
)

it.effect("reads a thread beside on its own", () =>
  Effect.gen(function* () {
    const [main, side] = [yield* Turn, yield* SideTurn]
    const loaded = entries.reduce(readOn, unread("a"))
    expect(main.of(loaded)).not.toBe(side.of(loaded))
    expect(yield* SubscriptionRef.get(main.of(null).prompt)).toBe("")
  }).pipe(Effect.provide(panes)),
)
