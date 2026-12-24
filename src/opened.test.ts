import { Context, Effect, Fiber, Layer, SubscriptionRef } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { Store } from "@adeptus/core/advanced"
import * as Cache from "@adeptus/core/cache"
import { Testing } from "@adeptus/core/testing"
import { app } from "./app"
import { drawing, find, paneOf, textOf } from "./page.fake"
import { fakeThreads, logOf, thread } from "./threads.fake"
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
