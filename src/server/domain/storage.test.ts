import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Deferred, Effect, Exit, Fiber } from "effect"
import { expect } from "@effect/vitest"
import { makeInputGate } from "alchemy/Workers/InputGate"
import type { ListOptions } from "alchemy/Workers/ObjectHost"
import { live } from "../../testing/live.fake"
import { objectStorage } from "./storage.server"
import { compareKeys, openStore } from "./store.server"

const folder = Effect.acquireRelease(
  Effect.promise(() => mkdtemp(join(tmpdir(), "domain-"))),
  (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
)
const objects = Effect.gen(function* () {
  const store = yield* openStore(join(yield* folder, "domain.db"))
  const object = (name: string) => Effect.map(makeInputGate, (gate) => ({ gate, ...objectStorage(store, gate, `Test.${name}/1`, `Test.${name}`, () => {}) }))
  return { store, object }
})

live("lists in a transaction what it lists once that is written", () =>
  Effect.gen(function* () {
    const { storage } = yield* (yield* objects).object("A")
    // The last two sort one way by their bytes and the other way in JavaScript.
    yield* storage.put(Object.fromEntries(["a:1", "a:2", "a:3", "b:1", "c:1", "c:\u{1F600}"].map((key) => [key, key])))
    const changes = Effect.gen(function* () {
      yield* storage.put({ "a:2": "new", "a:4": 4, "b:0": 0, "c:\uFFEE": 1 })
      expect(yield* storage.delete(["a:1", "b:1", "none"])).toBe(2)
      expect(yield* storage.delete("a:1")).toBe(false)
    })
    const asked: ReadonlyArray<ListOptions> = [
      {}, { prefix: "a:" }, { prefix: "a:", limit: 2 }, { prefix: "a:", limit: 2, reverse: true }, { start: "a:3", end: "c:1" },
      { startAfter: "a:3" }, { limit: 0 }, { prefix: "c:" }, { prefix: "c:", reverse: true, limit: 1 }, { prefix: "none" },
    ]
    const lists = Effect.forEach(asked, (options) => Effect.map(storage.list(options), (found) => [...found]))
    const during = yield* storage.transaction(Effect.andThen(changes, lists))
    expect(during).toEqual(yield* lists)
    expect(during[0]!.map(([key]) => key)).toEqual(["a:2", "a:3", "a:4", "b:0", "c:1", "c:\uFFEE", "c:\u{1F600}"].sort(compareKeys))
    expect(during[2]).toEqual([["a:2", "new"], ["a:3", "a:3"]])
  }))

live("changes nothing in a transaction that fails, or that is interrupted halfway", () =>
  Effect.gen(function* () {
    const { store, object } = yield* objects
    const { storage, alarm } = yield* object("A")
    yield* storage.put("n", 1)
    const half = Effect.andThen(storage.put({ n: 2, more: true }), alarm.set(5))
    expect(Exit.isFailure(yield* Effect.exit(storage.transaction(Effect.andThen(half, Effect.fail("no")))))).toBe(true)
    const wrote = yield* Deferred.make<void>()
    const cut = yield* Effect.forkChild(storage.transaction(half.pipe(Effect.andThen(Deferred.succeed(wrote, undefined)), Effect.andThen(Effect.never))))
    yield* Deferred.await(wrote)
    yield* Fiber.interrupt(cut)
    expect([...(yield* storage.list())]).toEqual([["n", 1]])
    expect(yield* alarm.get).toBe(null)
    // The object still answers, and one that fails inside another takes only its own changes along.
    yield* storage.transaction(Effect.gen(function* () {
      yield* storage.put("n", 3)
      yield* Effect.exit(storage.transaction(Effect.andThen(half, Effect.fail("no"))))
      yield* storage.transaction(Effect.andThen(storage.put("inner", (yield* storage.get<number>("n"))! + 1), alarm.set(7)))
    }))
    expect([...(yield* storage.list())]).toEqual([["inner", 4], ["n", 3]])
    expect(store.alarm("Test.A/1")).toBe(7)
  }))

live("lets another object write while a transaction waits, and keeps out the calls of its own", () =>
  Effect.gen(function* () {
    const { object } = yield* objects
    const [a, b] = [yield* object("A"), yield* object("B")]
    const order: Array<string> = []
    const [began, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
    const first = yield* Effect.forkChild(a.gate.call(a.storage.transaction(Effect.gen(function* () {
      yield* a.storage.put("n", 1)
      // Another object, called from inside: its write is its own, and stands whatever becomes of this transaction.
      yield* b.gate.call(b.storage.transaction(b.storage.put("from", "a")))
      yield* Deferred.succeed(began, undefined)
      yield* Deferred.await(go)
      order.push("first")
      return yield* Effect.fail("no")
    }))))
    yield* Deferred.await(began)
    const second = yield* Effect.forkChild(a.gate.call(Effect.tap(a.storage.get("n"), () => Effect.sync(() => order.push("second")))))
    expect(yield* b.gate.call(b.storage.get("from"))).toBe("a")
    yield* b.gate.call(b.storage.put("other", true))
    yield* Deferred.succeed(go, undefined)
    expect(Exit.isFailure(yield* Fiber.await(first))).toBe(true)
    expect(yield* Fiber.join(second)).toBe(undefined)
    expect(order).toEqual(["first", "second"])
    expect([...(yield* b.storage.list())]).toEqual([["from", "a"], ["other", true]])
  }))

live("keeps one alarm for each object, until its work is done", () =>
  Effect.gen(function* () {
    const file = join(yield* folder, "domain.db")
    const classes = new Set(["Test.A"])
    const alarm = (at: number, name = "A") => [`Test.${name}/1`, new Map(), { class: `Test.${name}`, at }] as const
    yield* Effect.scoped(Effect.gen(function* () {
      const store = yield* openStore(file)
      for (const at of [50, 10, 20]) store.write(...alarm(at))
      store.write(...alarm(5, "Other"))
      expect(store.nextAlarm(classes)).toBe(20)
      expect(store.takeDue(classes, 19)).toEqual([])
      expect(store.takeDue(classes, 20)).toEqual(["Test.A/1"])
      // It rings once at a time, also when it is set again meanwhile.
      expect(store.alarm("Test.A/1")).toBe(undefined)
      store.write(...alarm(25))
      expect(store.takeDue(classes, 30)).toEqual([])
      store.rang("Test.A/1", { began: 20, notBefore: 1000 })
      expect(store.takeDue(classes, 30)).toEqual(["Test.A/1"])
      // Set to a time before it rang: its work is still there, with no code that does it. It doesn't ring without a pause.
      store.write(...alarm(20))
      store.rang("Test.A/1", { began: 30, notBefore: 1000 })
      expect(store.nextAlarm(classes)).toBe(1000)
      expect(store.takeDue(classes, 1000)).toEqual(["Test.A/1"])
      store.write(...alarm(5000))
    }))
    // The server ended while it rang.
    yield* Effect.scoped(Effect.gen(function* () {
      const store = yield* openStore(file)
      expect(store.takeDue(classes, 1000)).toEqual(["Test.A/1"])
      store.rang("Test.A/1", { began: 1000, notBefore: 2000 })
      expect(store.nextAlarm(classes)).toBe(undefined)
    }))
  }))
