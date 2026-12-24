import { Context, Effect, Fiber, Layer, SubscriptionRef } from "effect"
import { Query } from "@adeptus/core"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { Store } from "@adeptus/core/advanced"
import * as Cache from "@adeptus/core/cache"
import { Testing } from "@adeptus/core/testing"
import { app } from "./app"
import { drawing, find, paneOf, textOf } from "./page.fake"
import { fakeThreads } from "./threads.fake"
import { Thread } from "./threads"
import { Log, readOn, SideTurn, Turn, unread, type Entry, type TurnEvent } from "./turn"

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

/** The app over a server whose logs take `takes`, and fail while it is `broken`. */
const served = Effect.gen(function* () {
  const server = { takes: 0, broken: false, logs: 0 }
  const read = Context.get(yield* Layer.build(fakeThreads()), Log)
  const services = Layer.merge(fakeThreads(), Layer.succeed(Log, (args, fetch) => Effect.suspend(() => {
    server.logs++
    return Effect.andThen(Effect.sleep(server.takes), server.broken ? Effect.fail(new Query.TransportError({ path: "/_data/log", message: "500" })) : read(args, fetch))
  })))
  const router = yield* Testing.router(app, { services: Layer.merge(services, Store.ports(Cache.memory)) })
  return { server, router }
})

it.effect("keeps the page before until the thread's conversation is here, also on the way back to it", () =>
  Effect.gen(function* () {
    const { server, router } = yield* served
    server.takes = 1000
    for (const visit of ["first", "again"]) {
      yield* router.navigate("/inbox")
      // What was kept of it is old by then.
      yield* TestClock.adjust("6 seconds")
      yield* Log.invalidate({ id: "a1", with: "b2" }).pipe(Store.provide(router.store))
      const opening = yield* Effect.forkChild(router.navigate("/t/a1?with=b2"))
      yield* TestClock.adjust(999)
      expect((yield* router.state).screen.href, visit).toBe("/inbox")
      yield* TestClock.adjust(1)
      yield* Fiber.join(opening)
      expect((yield* router.state).screen).toMatchObject({ href: "/t/a1?with=b2", data: { log: { seen: 3, reply: ["Reply 1"], status: { _tag: "Done" } }, beside: { log: { id: "b2", seen: 3 } } } })
    }
  }),
)

it.effect("loads a conversation once while its page is open, however often its thread is read again", () =>
  Effect.gen(function* () {
    const { server, router } = yield* served
    yield* router.navigate("/t/a1")
    for (let i = 0; i < 3; i++) {
      yield* Thread.invalidateAll.pipe(Store.provide(router.store))
      yield* TestClock.adjust("10 seconds")
    }
    // A step's address is on the same page.
    yield* router.navigate("/t/a1?step=toolu_1")
    expect((yield* router.state).screen).toMatchObject({ _tag: "Ready", href: "/t/a1?step=toolu_1" })
    expect(server.logs).toBe(1)
    // Another page with the same thread loads its own.
    yield* router.navigate("/t/b2?with=a1")
    expect(server.logs).toBe(2)
  }),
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
  }),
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
  }).pipe(Effect.provide(Turn.layer)),
)

it.effect("reads a thread beside on its own", () =>
  Effect.gen(function* () {
    const [main, side] = [yield* Turn, yield* SideTurn]
    const loaded = entries.reduce(readOn, unread("a"))
    expect(main.of(loaded)).not.toBe(side.of(loaded))
    expect(yield* SubscriptionRef.get(main.of(null).prompt)).toBe("")
  }).pipe(Effect.provide(Layer.merge(Turn.layer, SideTurn.layer))),
)
