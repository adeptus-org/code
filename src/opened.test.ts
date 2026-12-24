import { Context, Effect, Fiber, Layer, SubscriptionRef } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { Query } from "@adeptus/core"
import { Store } from "@adeptus/core/advanced"
import * as Cache from "@adeptus/core/cache"
import { Testing } from "@adeptus/core/testing"
import type { NavigationStatus, RefreshStatus } from "@adeptus/core/web"
import { app } from "./app"
import { drawing, find, paneOf, textOf } from "./page.fake"
import { feeding } from "./feed.fake"
import { fakeThreads, logOf, thread } from "./threads.fake"
import { Thread } from "./threads"
import { compact, Log, Logs, Opened, readOn, SideTurn, Turn, unread, type Entry, type TurnEvent } from "./turn"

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

it("comes to the same from the compacted log as from every entry, wherever it was cut", () => {
  const whole = entries.reduce(readOn, unread("a"))
  expect(whole).toMatchObject({ seen: entries.length, ended: 2, prompt: "Two", reply: ["Second"], status: { _tag: "Done", cost: 3 }, history: [{ reply: ["Look here", "First"], steps: [{ caption: undefined }], landed: { ok: true } }] })
  expect(compact(entries).length).toBeLessThan(entries.length)
  for (let cut = 0; cut <= entries.length; cut++) {
    const first = { ...compact(entries.slice(0, cut)).reduce(readOn, unread("a")), seen: cut }
    expect({ ...compact(entries.slice(cut)).reduce(readOn, first), seen: entries.length }).toEqual(whole)
  }
})

it.effect("keeps the page before until the thread's log is here, also that of the one beside", () =>
  Effect.gen(function* () {
    const slow = Layer.succeed(Log, ({ id }) => Effect.as(Effect.sleep(id === "b2" ? "2 seconds" : "1 second"), { after: 0, seen: 3, entries: logOf(thread) }))
    const router = yield* Testing.router(app, { services: Layer.merge(fakeThreads(), slow) })
    const at = Effect.map(router.state, ({ screen }) => screen.href)
    for (const [href, millis] of [["/t/a1", 1000], ["/t/a1?with=b2", 2000]] as const) {
      yield* router.navigate("/inbox")
      const opening = yield* Effect.forkChild(router.navigate(href))
      yield* TestClock.adjust(millis - 1)
      expect(yield* at).toBe("/inbox")
      yield* TestClock.adjust(1)
      yield* Fiber.join(opening)
      expect((yield* router.state).screen).toMatchObject({ href, data: { log: { seen: 3, reply: ["Reply 1"], status: { _tag: "Done" } } } })
    }
    expect((yield* router.state).screen).toMatchObject({ data: { beside: { log: { id: "b2", seen: 3 } } } })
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

it.effect("loads only what came since a thread was last open, and nothing for one that is", () =>
  Effect.gen(function* () {
    yield* sources
    const asked: Array<number> = []
    let length = 13
    const services = Layer.merge(fakeThreads(), Layer.succeed(Log, ({ after }) => Effect.sync(() => {
      asked.push(after)
      return { after, seen: length, entries: compact(entries.slice(after, length)) }
    })))
    const router = yield* Testing.router(app, { services: Layer.merge(services, Store.ports(Cache.memory)) })
    const load = Effect.andThen(Opened.invalidateAll, Opened.get({ id: "a1" })).pipe(
      Effect.map((read) => read.id === null ? null : read.log), Effect.provide(services), Store.provide(router.store))
    const first = yield* load
    expect(first).toMatchObject({ seen: 13, ended: 1 })
    yield* Effect.scoped(Effect.gen(function* () {
      const pane = Context.get(yield* Layer.build(Turn.layer), Turn)
      const state = pane.of(first)
      yield* pane.watch("a1", 2)
      yield* TestClock.adjust(0)
      Source.opened[0]!.emit(log[13]!)
      Source.opened[0]!.emit(log[14]!)
      yield* TestClock.adjust(0)
      expect(yield* load).toEqual(state.reading())
      expect(asked).toEqual([0])
    }))
    // The pane is gone. What it read is kept, and the rest is loaded.
    length = entries.length
    expect(yield* load).toEqual({ ...entries.reduce(readOn, unread("a1")), seen: entries.length })
    expect(asked).toEqual([0, 15])
  }).pipe(Effect.provide(Logs.layer)),
)

it.effect("reads a thread beside on its own", () =>
  Effect.gen(function* () {
    const [main, side] = [yield* Turn, yield* SideTurn]
    const loaded = entries.reduce(readOn, unread("a"))
    expect(main.of(loaded)).not.toBe(side.of(loaded))
    expect(yield* SubscriptionRef.get(main.of(null).prompt)).toBe("")
  }).pipe(Effect.provide(Layer.merge(Turn.layer, SideTurn.layer))),
)

/** The app over a server whose answers take `takes`, or never come or fail for the reads in `hangs` and `broken`. Its
 * project's name tells the newest change. */
const served = Effect.gen(function* () {
  const server = { takes: 0 as number | "forever", hangs: new Set<string>(), broken: new Set<string>(), asked: 0, change: 0 }
  const answer = <A, E, R>(path: string, id: string, read: Effect.Effect<A, E, R>) => Effect.suspend(() => {
    server.asked++
    const { takes } = server
    return Effect.andThen(takes === "forever" || server.hangs.has(path + id) ? Effect.never : Effect.sleep(takes), Effect.suspend((): Effect.Effect<A, E | Query.TransportError, R> =>
      server.broken.has(path + id) ? Effect.fail(new Query.TransportError({ path: "/_data/" + path, message: "500" })) : read))
  })
  const fake = yield* Layer.build(fakeThreads())
  const [read, readLog] = [Context.get(fake, Thread), Context.get(fake, Log)]
  const { services, feed: start } = yield* feeding(Layer.mergeAll(fakeThreads(),
    Layer.succeed(Thread, (args, fetch) => answer("thread", args.id, Effect.map(read(args, fetch), (data) => ({ ...data, project: "change " + server.change })))),
    Layer.succeed(Log, (args, fetch) => answer("log", args.id, Effect.map(readLog(args, fetch), (log) => log && { ...log, after: args.after, entries: log.entries.slice(args.after) })))))
  const router = yield* Testing.router(app, { services: Layer.merge(services, Store.ports(Cache.memory)) })
  const settle = Effect.repeat(TestClock.adjust(0), { times: 9 })
  /** Follows a link, and answers with the state once all that needs no time has happened. */
  const click = (href: string) => Effect.andThen(Effect.forkChild(Effect.exit(router.navigate(href))), Effect.andThen(settle, router.state))
  const pass = (time: Parameters<typeof TestClock.adjust>[0]) => Effect.andThen(TestClock.adjust(time), Effect.andThen(settle, router.state))
  /** Starts the feed. It answers how to tell that some thread changed. */
  const listen = Effect.gen(function* () {
    yield* sources
    const feed = yield* start(router)
    yield* feed.watch({ threads: 0, tree: 0, accounts: 0, places: 0 }, yield* SubscriptionRef.make<RefreshStatus>({ _tag: "Idle" }))
    yield* settle
    return { feed, change: Effect.andThen(Effect.sync(() => { Source.opened.at(-1)!.dispatchEvent(new MessageEvent("threads", { data: String(++server.change) })) }), settle) }
  })
  return { server, router, feed: start(router), listen, click, pass }
})

it.effect("says that a thread loads as soon when it was open before as on a first visit", () =>
  Effect.gen(function* () {
    const { server, click, pass } = yield* served
    server.takes = 3000
    for (const visit of ["first", "again"]) {
      expect((yield* click("/t/a1")).origin, visit).toMatchObject({ phase: "pending", href: "/t/a1" })
      expect((yield* pass(2999)).screen.href).toBe(visit === "first" ? "/" : "/inbox")
      expect((yield* pass(1)).screen).toMatchObject({ _tag: "Ready", href: "/t/a1", data: { log: { seen: 3 } } })
      yield* click("/inbox")
      yield* pass("6 seconds")
    }
  }),
)

it.effect("gives up on a server that doesn't answer, and asks it again on the next click", () =>
  Effect.gen(function* () {
    const { server, click, pass } = yield* served
    server.takes = "forever"
    yield* click("/t/a1")
    expect((yield* pass(29_999)).screen.href).toBe("/")
    expect((yield* pass(1)).screen).toMatchObject({ _tag: "Failed", href: "/t/a1" })
    server.takes = 0
    expect((yield* click("/t/a1")).screen).toMatchObject({ _tag: "Ready", href: "/t/a1", data: { log: { seen: 3 } } })
  }),
)

it.effect("asks the server again when the reader comes back to a thread that they left while it loaded", () =>
  Effect.gen(function* () {
    const { server, feed: start, click, pass } = yield* served
    const navigation = yield* SubscriptionRef.make<NavigationStatus>({ _tag: "Idle" })
    const feed = yield* start
    yield* Effect.forkChild(feed.endLeft(navigation))
    yield* pass(0)
    server.takes = "forever"
    yield* SubscriptionRef.set(navigation, { _tag: "Pending", href: "/t/a1", phase: "loading" })
    yield* click("/t/a1")
    server.takes = 0
    yield* click("/inbox")
    yield* SubscriptionRef.set(navigation, { _tag: "Idle" })
    yield* pass(0)
    expect((yield* click("/t/a1")).screen).toMatchObject({ _tag: "Ready", href: "/t/a1", data: { log: { seen: 3 } } })
  }),
)

it.effect("opens the conversation that is kept here when the server takes too long or fails", () =>
  Effect.gen(function* () {
    const { server, click, pass } = yield* served
    yield* click("/t/a1")
    yield* click("/inbox")
    yield* pass("6 seconds")
    server.takes = "forever"
    yield* click("/t/a1")
    expect((yield* pass(4999)).screen.href).toBe("/inbox")
    expect((yield* pass(1)).screen).toMatchObject({ _tag: "Ready", href: "/t/a1", data: { id: "a1", late: true, log: { seen: 3, reply: ["Reply 1"] } } })
    yield* click("/inbox")
    yield* pass("6 seconds")
    server.takes = 0
    server.broken.add("loga1")
    expect((yield* click("/t/a1")).screen).toMatchObject({ _tag: "Ready", data: { late: true, log: { seen: 3 } } })
    yield* click("/inbox")
    yield* pass("6 seconds")
    server.broken.add("threada1")
    expect((yield* click("/t/a1")).screen).toMatchObject({ _tag: "Ready", data: { late: true, log: { seen: 3 } } })
  }),
)

it.effect("keeps one thread complete when the one beside can't be loaded, and loads that again", () =>
  Effect.gen(function* () {
    // Its own log, or the read that both threads come with.
    for (const broken of ["logb2", "threadb2"]) {
      const { server, click } = yield* served
      yield* click("/t/a1")
      server.broken.add(broken)
      expect((yield* click("/t/a1?with=b2")).screen, broken).toMatchObject({ _tag: "Ready", data: { id: "a1", log: { seen: 3 }, beside: null, failed: "side" } })
      server.broken.clear()
      const { screen } = yield* click("/t/a1?with=b2")
      expect(screen).toMatchObject({ data: { id: "a1", beside: { id: "b2", log: { seen: 3 } } } })
      expect(screen).not.toHaveProperty("data.failed")
    }
  }),
)

it.effect("draws a failure only in the pane that it is of", () =>
  Effect.gen(function* () {
    for (const [broken, failed, other] of [["b2", "side", "main"], ["a1", "main", "side"]] as const) {
      const fake = yield* Layer.build(fakeThreads())
      const log = Layer.succeed(Log, (args, fetch) => args.id === broken ? Effect.fail(new Query.TransportError({ path: "/_data/log", message: "500" })) : Context.get(fake, Log)(args, fetch))
      const page = yield* (yield* drawing(Layer.merge(fakeThreads(), log)))("/t/a1?with=b2")
      expect(textOf(paneOf(page, failed))).toContain("Could not load this thread")
      expect(find(paneOf(page, failed), (node) => node.tag === "a" && textOf(node) === "Try again")?.attributes.href).toBe("/t/a1?with=b2")
      expect(textOf(find(paneOf(page, other), (node) => node.attributes.class === "reply")!)).toBe("Reply 1")
      expect(textOf(paneOf(page, other))).not.toContain("Could not load")
    }
  }),
)

it.effect("opens what is kept of a thread also after another one changed", () =>
  Effect.gen(function* () {
    const { server, listen, click, pass } = yield* served
    yield* click("/t/a1")
    const { change } = yield* listen
    yield* click("/t/b2")
    yield* pass("6 seconds")
    yield* change
    server.takes = "forever"
    yield* click("/t/a1")
    expect((yield* pass(4999)).screen.href).toBe("/t/b2")
    expect((yield* pass(1)).screen).toMatchObject({ _tag: "Ready", href: "/t/a1", data: { id: "a1", late: true, log: { seen: 3 } } })
    // What is missing comes behind it, once the server answers.
    server.takes = 0
    expect((yield* pass("20 seconds")).screen).toMatchObject({ data: { project: "change 1" } })
    yield* click("/t/b2")
    yield* pass("6 seconds")
    yield* change
    server.broken = new Set(["threada1", "loga1"])
    expect((yield* click("/t/a1")).screen).toMatchObject({ _tag: "Ready", href: "/t/a1", data: { id: "a1", late: true } })
  }),
)

it.effect("opens a thread after one load, however much changes meanwhile", () =>
  Effect.gen(function* () {
    const { server, listen, click, pass } = yield* served
    yield* click("/t/a1")
    const { change } = yield* listen
    server.takes = 4000
    // A first visit, and one to a thread that is kept.
    for (const [href, from] of [["/t/b2", "/t/a1"], ["/t/a1", "/t/b2"]] as const) {
      expect((yield* click(href)).origin).toMatchObject({ phase: "pending", href })
      for (let second = 1; second < 4; second++) {
        yield* pass(1000)
        yield* change
      }
      expect((yield* pass(999)).screen.href).toBe(from)
      expect((yield* pass(1)).screen).toMatchObject({ _tag: "Ready", href })
      // It shows the last change soon after.
      expect((yield* pass(9000)).screen).toMatchObject({ href, data: { project: "change " + server.change } })
    }
  }),
)

it.effect("asks the server for the page on screen after an action, and not what is kept here", () =>
  Effect.gen(function* () {
    const { server, router, listen, click, pass } = yield* served
    yield* click("/t/a1?with=b2")
    yield* listen
    server.change++
    server.takes = 600
    // The router does the same to the page whose form was sent.
    yield* Opened.invalidateAll.pipe(Store.provide(router.store))
    yield* pass(599)
    expect((yield* pass(1)).screen).toMatchObject({ _tag: "Ready", data: { id: "a1", project: "change 1", beside: { id: "b2", log: { seen: 3 } } } })
  }),
)

it.effect("reads one thread on while the one beside hangs", () =>
  Effect.gen(function* () {
    for (const hangs of [["logb2"], ["logb2", "threadb2"]]) {
      const { server, listen, click, pass } = yield* served
      yield* click("/t/a1")
      const { change } = yield* listen
      server.hangs = new Set(hangs)
      yield* click("/t/a1?with=b2")
      expect((yield* pass("30 seconds")).screen).toMatchObject({ _tag: "Ready", href: "/t/a1?with=b2", data: { id: "a1", beside: null, failed: "side" } })
      for (let i = 0; i < 3; i++) {
        yield* change
        expect((yield* pass(0)).screen).toMatchObject({ data: { id: "a1", project: "change " + server.change, failed: "side" } })
        yield* pass(500)
      }
      // The other one comes by itself once the server answers.
      server.hangs.clear()
      expect((yield* pass("2 minutes")).screen).toMatchObject({ data: { id: "a1", beside: { id: "b2", log: { seen: 3 } } } })
    }
  }),
)

it.effect("tries again to load one thread, and leaves the other one on screen", () =>
  Effect.gen(function* () {
    // Whether the one that works was open before or not.
    for (const before of ["/t/a1", "/inbox"]) {
      const { server, listen, click, pass } = yield* served
      yield* click(before)
      server.broken = new Set(["threadb2", "logb2"])
      expect((yield* click("/t/a1?with=b2")).screen).toMatchObject({ _tag: "Ready", data: { id: "a1", log: { seen: 3 }, beside: null, failed: "side" } })
      const { feed } = yield* listen
      yield* feed.tryAgain("side")
      expect((yield* pass(0)).screen).toMatchObject({ _tag: "Ready", data: { id: "a1", beside: null, failed: "side" } })
      expect(yield* SubscriptionRef.get(feed.trying)).toBeUndefined()
      server.takes = 1000
      server.broken.clear()
      yield* feed.tryAgain("side")
      yield* pass(999)
      expect(yield* SubscriptionRef.get(feed.trying)).toBe("side")
      const { screen } = yield* pass(1)
      expect(screen).toMatchObject({ _tag: "Ready", data: { id: "a1", beside: { id: "b2", log: { seen: 3 } } } })
      expect(screen).not.toHaveProperty("data.failed")
      expect(yield* SubscriptionRef.get(feed.trying)).toBeUndefined()
    }
  }),
)
