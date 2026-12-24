import { Context, Effect, Fiber, Layer, SubscriptionRef } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { Query } from "@adeptus/core"
import { Store } from "@adeptus/core/advanced"
import * as Cache from "@adeptus/core/cache"
import { Testing } from "@adeptus/core/testing"
import type { RefreshStatus } from "@adeptus/core/web"
import { app } from "./app"
import { fakeThreads } from "./threads.fake"
import { Thread, Workspace } from "./threads"
import { LiveFeed } from "./turn"

/** An open page at `href` over a server whose reads take 700 ms. Both of its reads tell the newest change they saw. */
const opened = (href: string) => Effect.gen(function* () {
  const sources: Source[] = []
  class Source extends EventTarget {
    static readonly CLOSED = 2
    readyState = 1
    onerror?: () => void
    constructor() { super(); sources.push(this) }
    close() {}
  }
  yield* Effect.acquireRelease(Effect.sync(() => vi.stubGlobal("EventSource", Source)), () => Effect.sync(() => vi.unstubAllGlobals()))
  const server = { change: 0, offline: false, takes: 700 }
  const loads = { started: 0, ended: 0, cut: 0 }
  const slowly = <A, R>(path: string, read: (change: number) => Effect.Effect<A, Query.TransportError, R>) => Effect.suspend(() => {
    const { change, offline, takes } = server
    loads.started++
    return Effect.sleep(takes).pipe(
      Effect.andThen(Effect.suspend(() => offline ? Effect.fail(new Query.TransportError({ path, message: "offline" })) : read(change))),
      Effect.tap(() => Effect.sync(() => { loads.ended++ })),
      Effect.onInterrupt(() => Effect.sync(() => { loads.cut++ })))
  })
  const fake = yield* Layer.build(fakeThreads())
  const [workspace, thread] = [Context.get(fake, Workspace), Context.get(fake, Thread)]
  const services = Layer.mergeAll(
    fakeThreads(),
    Layer.succeed(Workspace, (args, fetch) => slowly("/_data/workspace", (change) => Effect.map(workspace(args, fetch), (data) => ({ ...data, project: "change " + change })))),
    Layer.succeed(Thread, (args, fetch) => slowly("/_data/thread", (change) => Effect.map(thread(args, fetch), (data) => ({ ...data, project: "change " + change })))),
  )
  const opening = yield* Effect.forkChild(Testing.router(app, { url: href, services: Layer.merge(services, Store.ports(Cache.memory)) }))
  yield* TestClock.adjust("2 seconds")
  const router = yield* Fiber.join(opening)
  const feed = yield* Layer.build(LiveFeed.layer.pipe(Layer.provide(services))).pipe(
    Effect.map((context) => Context.get(context, LiveFeed)), Store.provide(router.store))
  yield* feed.watch({ threads: 0, tree: 0, accounts: 0, places: 0 }, yield* SubscriptionRef.make<RefreshStatus>({ _tag: "Idle" }))
  yield* TestClock.adjust(0)
  Object.assign(loads, { started: 0, ended: 0, cut: 0 })
  const tell = () => sources.at(-1)!.dispatchEvent(new MessageEvent("threads", { data: String(server.change) }))
  /** Lets what was just started get to where it waits for time. */
  const settle = Effect.repeat(TestClock.adjust(0), { times: 9 })
  /** Lets time pass a little at a time, so that what each step starts can end. */
  const pass = (millis: number) => Effect.repeat(TestClock.adjust("50 millis"), { times: millis / 50 - 1 }).pipe(Effect.andThen(settle))
  return {
    server, loads, sources, tell, pass,
    change: Effect.andThen(Effect.sync(() => { server.change++; tell() }), settle),
    /** The newest change that each part of the page shows. */
    shown: Effect.map(router.state, ({ screen }) => screen._tag !== "Ready" ? [] :
      [...screen.layouts, screen].map(({ data }) => Number((data as { readonly project: string }).project.replace(/\D+/, "")))),
  }
})

for (const href of ["/inbox", "/t/a1?with=b2"]) {
  it.effect(`keeps up at ${href} while changes come faster than a load takes`, () => Effect.gen(function* () {
    const { server, loads, change, pass, shown } = yield* opened(href)
    for (let i = 0; i < 20; i++) {
      yield* change
      yield* pass(500)
      // Two loads, the one that ran and the one after it, take 1.4 s, which is three changes.
      for (const seen of yield* shown) expect(server.change - seen).toBeLessThanOrEqual(3)
    }
    yield* pass(1500)
    expect(new Set(yield* shown)).toEqual(new Set([20]))
    expect(loads.cut).toBe(0)
    const { started } = loads
    yield* pass(5000)
    expect(loads.started).toBe(started)
  }))
}

it.effect("loads a quiet change at once, and once", () => Effect.gen(function* () {
  const { loads, change, pass, shown } = yield* opened("/inbox")
  yield* change
  yield* pass(700)
  expect(new Set(yield* shown)).toEqual(new Set([1]))
  yield* pass(5000)
  expect(loads).toEqual({ started: 1, ended: 1, cut: 0 })
}))

it.effect("shows the last change after a load that fails, and after the connection was lost", () => Effect.gen(function* () {
  const { server, sources, tell, change, pass, shown } = yield* opened("/inbox")
  server.offline = true
  yield* change
  yield* pass(300)
  server.offline = false
  yield* change
  yield* pass(1200)
  expect(new Set(yield* shown)).toEqual(new Set([2]))

  // The load that ran when the server went away never answers. The new connection starts with the count.
  server.takes = 60_000
  yield* change
  yield* pass(300)
  sources[0]!.readyState = 2
  sources[0]!.onerror!()
  server.takes = 700
  server.change++
  yield* pass(500)
  expect(sources).toHaveLength(2)
  tell()
  yield* pass(11_000)
  expect(new Set(yield* shown)).toEqual(new Set([4]))
}))

for (const href of ["/inbox", "/t/a1?with=b2"]) {
  it.effect(`starts a load at ${href} that hangs again when nothing else changes, and waits longer each time`, () => Effect.gen(function* () {
    const { server, loads, change, pass, shown } = yield* opened(href)
    const reads = href === "/inbox" ? 1 : 2
    server.takes = 3_600_000
    yield* change
    yield* pass(9500)
    expect(loads).toEqual({ started: reads, ended: 0, cut: 0 })
    // The second try hangs too. It gets 20 seconds.
    yield* pass(20_000)
    expect(loads).toEqual({ started: 2 * reads, ended: 0, cut: reads })
    server.takes = 700
    yield* pass(2000)
    expect(new Set(yield* shown)).toEqual(new Set([1]))
    yield* pass(300_000)
    expect(loads).toEqual({ started: 3 * reads, ended: reads, cut: 2 * reads })
  }))
}

it.effect("gets the data of a server that takes 12 seconds, and loses only the first load", () => Effect.gen(function* () {
  const { server, loads, change, pass, shown } = yield* opened("/inbox")
  server.takes = 12_000
  yield* change
  yield* pass(23_000)
  expect(new Set(yield* shown)).toEqual(new Set([1]))
  expect(loads).toEqual({ started: 2, ended: 1, cut: 1 })
  // Quiet for a while, and then busy.
  yield* pass(60_000)
  for (let i = 0; i < 120; i++) {
    yield* change
    yield* pass(500)
  }
  yield* pass(25_000)
  expect(new Set(yield* shown)).toEqual(new Set([121]))
  expect(loads.cut).toBe(1)
  // Once it is quick again, a load that hangs is noticed as soon as at first.
  server.takes = 700
  yield* change
  yield* pass(1000)
  server.takes = 3_600_000
  yield* change
  yield* pass(5000)
  server.takes = 700
  yield* pass(6000)
  expect(new Set(yield* shown)).toEqual(new Set([123]))
}))

for (const href of ["/inbox", "/t/a1?with=b2"]) {
  it.effect(`is right at ${href} within one load after the connection came back, however long the tries before took`, () => Effect.gen(function* () {
    const { server, loads, sources, tell, change, pass, shown } = yield* opened(href)
    const reads = href === "/inbox" ? 1 : 2
    /** The browser connects again by itself, and the server starts with its counts. */
    const outage = (millis: number) => Effect.gen(function* () {
      sources[0]!.dispatchEvent(new Event("error"))
      yield* pass(millis)
      server.takes = 700
      tell()
      yield* pass(800)
    })
    server.takes = 3_600_000
    yield* change
    // After 10, 20 and 40 seconds, the fourth try has 80.
    yield* pass(75_000)
    expect(loads).toEqual({ started: 4 * reads, ended: 0, cut: 3 * reads })
    yield* outage(5000)
    expect(new Set(yield* shown)).toEqual(new Set([1]))
    expect(loads).toEqual({ started: 5 * reads, ended: reads, cut: 4 * reads })

    // The limit is short again.
    server.takes = 3_600_000
    yield* change
    yield* pass(5000)
    server.takes = 700
    yield* pass(6000)
    expect(new Set(yield* shown)).toEqual(new Set([2]))

    // With nothing left from before, one load does.
    Object.assign(loads, { started: 0, ended: 0, cut: 0 })
    yield* outage(5000)
    yield* pass(60_000)
    expect(loads).toEqual({ started: reads, ended: reads, cut: 0 })
  }))
}
