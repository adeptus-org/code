import { spawn, spawnSync } from "node:child_process"
import { once } from "node:events"
import { mkdtemp, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { Cause, Effect, Exit, Layer, Logger, Option, References, Scope } from "effect"
import { describe, expect } from "@effect/vitest"
import * as Domain from "@alchemy.run/domain"
import { makeCallback } from "alchemy/Callback"
import { ObjectState, type ObjectImpl } from "alchemy/Workers/ObjectHost"
import { live } from "../../testing/live.fake"
import { layerDomainHost, makeHost, type DomainHostOptions } from "./host.server"
import { domainFile } from "./store.server"
import { changed, DropCoins, early, EmptyJar, EveryDrop, Jar, jar, savings, SavingsApi } from "./savings.fake"

const folder = Effect.acquireRelease(
  Effect.promise(() => mkdtemp(join(tmpdir(), "domain-"))),
  (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
)
/** A file for one test, beside its threads folder. */
const newFile = Effect.map(folder, (dir) => domainFile(join(dir, "threads")))
const hosted = (file: string, options?: DomainHostOptions) => savings().pipe(Layer.provideMerge(layerDomainHost(file, options)))
const eventually = <A, E, R>(read: Effect.Effect<A, E, R>, until: (value: A) => boolean) =>
  read.pipe(Effect.delay("10 millis"), Effect.repeat({ until }), Effect.timeout("20 seconds"))
/** What the file has, once its host has let go of it. */
const inFile = (file: string, sql: string) => Effect.sync(() => {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return db.prepare(sql).all().map((row) => ({ ...row }))
  } finally {
    db.close()
  }
})
const other = join(import.meta.dirname, "other.fake.ts")
/** Runs another process with the domain in `file` until it is killed. */
const killed = (file: string, how: string) => Effect.sync(() => {
  const { signal, stdout, stderr } = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", other, file, how], { encoding: "utf8" })
  expect({ signal, stderr }).toEqual({ signal: "SIGKILL", stderr: "" })
  return stdout.trim()
})

describe.each([
  { host: "in memory", layer: Effect.succeed(savings().pipe(Layer.provideMerge(Domain.InMemory))) },
  { host: "in a file", layer: Effect.map(newFile, (file) => hosted(file)) },
])("a domain $host", ({ layer }) => {
  live("answers, refuses, and brings each event to the views and policies", () =>
    Effect.gen(function* () {
      const api = yield* SavingsApi.clientInProcess
      expect((yield* api.DropCoins({ jar: jar("a"), coins: 5 }, { consistency: "strong" })).version).toBe(1)
      expect(yield* api.JarCoins.get(jar("a"))).toEqual({ coins: 5 })
      expect(yield* Effect.flip(api.DropCoins({ jar: jar("a"), coins: 996 }))).toMatchObject({ _tag: "JarFull", room: 995 })
      yield* eventually(api.JarCoins.get(jar("tithe")), (state) => state?.coins === 1)
      expect(yield* eventually(api.EveryDrop.get("all"), (state) => state?.coins === 6)).toEqual({ coins: 6 })
    }).pipe(Effect.scoped, Effect.provide(Layer.unwrap(layer))))

  live("loses none of many commands at once, to one jar and to many", () =>
    Effect.gen(function* () {
      const api = yield* SavingsApi.clientInProcess
      const fifty = Array.from({ length: 50 }, (_, index) => index)
      const versions = yield* Effect.forEach(fifty, () => Effect.map(api.DropCoins({ jar: jar("a"), coins: 1 }), ({ version }) => version), { concurrency: "unbounded" })
      expect(versions.sort((a, b) => a - b)).toEqual(fifty.map((index) => index + 1))
      yield* Effect.forEach(fifty, (index) => api.DropCoins({ jar: jar("jar " + index), coins: 1 }), { concurrency: "unbounded", discard: true })
      yield* eventually(api.EveryDrop.get("all"), (state) => state?.coins === 200)
      expect(yield* api.JarCoins.get(jar("tithe"))).toEqual({ coins: 100 })
    }).pipe(Effect.scoped, Effect.provide(Layer.unwrap(layer))))

  live("runs a command when it is due, once, and not one that another replaced or that was called off", () =>
    Effect.gen(function* () {
      const api = yield* SavingsApi.clientInProcess
      const jars = yield* Jar
      for (const id of ["a", "b"]) yield* api.DropCoins({ jar: jar(id), coins: 3 })
      yield* jars.schedule(new EmptyJar({ jar: jar("a") }), { after: "1 hour", commandId: "night" })
      yield* jars.unschedule(Jar.ref(jar("a")), "night")
      yield* jars.schedule(new EmptyJar({ jar: jar("a") }), { after: "300 millis", commandId: "soon" })
      yield* jars.schedule(new EmptyJar({ jar: jar("b") }), { after: "1 hour" })
      expect(yield* jars.get(Jar.ref(jar("a")))).toEqual({ coins: 3 })
      yield* eventually(jars.get(Jar.ref(jar("a"))), ({ coins }) => coins === 0)
      // Its next event is the third: the jar was emptied once.
      expect((yield* api.DropCoins({ jar: jar("a"), coins: 1 })).version).toBe(3)
      expect(yield* jars.get(Jar.ref(jar("b")))).toEqual({ coins: 3 })
    }).pipe(Effect.scoped, Effect.provide(Layer.unwrap(layer))))
})

live("has everything after a restart, and gives a new view and policy their place in it", () =>
  Effect.gen(function* () {
    const file = yield* newFile
    yield* Effect.gen(function* () {
      const jars = yield* Jar
      for (const [id, coins] of [["a", 5], ["b", 7]] as const) yield* jars.send(new DropCoins({ jar: jar(id), coins }))
    }).pipe(Effect.provide(early.pipe(Layer.provideMerge(layerDomainHost(file)))))
    const lines: Array<string> = []
    const logger = Logger.make(({ logLevel, message }) => void lines.push(`${logLevel} ${String(message)}`))
    yield* Effect.gen(function* () {
      const api = yield* SavingsApi.clientInProcess
      // The services are there only once the new views have all of it.
      expect(yield* api.EveryDrop.get("all")).toEqual({ coins: 12 })
      expect(yield* api.JarCoins.get(jar("b"))).toEqual({ coins: 7 })
      expect(yield* (yield* EveryDrop).history).toEqual({ complete: true })
      // What happened before the policy isn't its business.
      expect(yield* api.JarCoins.get(jar("tithe"))).toBe(null)
      // The steps of that work aren't in the server's log.
      expect(lines).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(hosted(file).pipe(Layer.provideMerge(Logger.layer([logger])))), Effect.provideService(References.MinimumLogLevel, "Info"))
    yield* Effect.gen(function* () {
      const api = yield* SavingsApi.clientInProcess
      expect(yield* api.EveryDrop.get("all")).toEqual({ coins: 12 })
      expect((yield* api.DropCoins({ jar: jar("a"), coins: 1 })).version).toBe(2)
    }).pipe(Effect.scoped, Effect.provide(hosted(file)))
  }))

live("refuses a view that reads something else than its history was read from", () =>
  Effect.gen(function* () {
    const file = yield* newFile
    yield* Effect.scoped(Layer.build(hosted(file)))
    const exit = yield* Effect.exit(Effect.scoped(Layer.build(changed.pipe(Layer.provide(layerDomainHost(file))))))
    expect(String(Exit.isFailure(exit) && Cause.squash(exit.cause))).toContain("view:EveryDrop now reads Tin, but its backfill was started reading Jar. Bump its version")
  }))

live("delivers in the next process what a kill right behind the answer left", () =>
  Effect.gen(function* () {
    const file = yield* newFile
    expect(yield* killed(file, "answer")).toBe("version 1")
    expect((yield* inFile(file, "SELECT key FROM entries WHERE key LIKE 'outbox:%'")).length).toBeGreaterThan(0)
    yield* Effect.gen(function* () {
      const api = yield* SavingsApi.clientInProcess
      yield* eventually(api.EveryDrop.get("all"), (state) => state?.coins === 6)
      expect(yield* api.JarCoins.get(jar("a"))).toEqual({ coins: 5 })
      yield* eventually(api.JarCoins.get(jar("tithe")), (state) => state?.coins === 1)
    }).pipe(Effect.scoped, Effect.provide(hosted(file)))
  }))

// The queue of the policy is then on lease for a minute, and its alarm has rung.
live("does again at once the work that a kill cut in half", () =>
  Effect.gen(function* () {
    const file = yield* newFile
    yield* killed(file, "policy")
    expect(yield* inFile(file, "SELECT object FROM alarms WHERE ringing IS NOT NULL AND object LIKE '%TithePolicy/%'")).toHaveLength(1)
    yield* Effect.gen(function* () {
      const api = yield* SavingsApi.clientInProcess
      yield* eventually(api.JarCoins.get(jar("tithe")), (state) => state?.coins === 1)
    }).pipe(Effect.scoped, Effect.provide(hosted(file)))
  }))

live("ends its timers and closes its file with the services, and goes on when they are built again", () =>
  Effect.gen(function* () {
    const file = yield* newFile
    yield* Effect.gen(function* () {
      const jars = yield* Jar
      const api = yield* SavingsApi.clientInProcess
      yield* api.DropCoins({ jar: jar("a"), coins: 3 }, { consistency: "strong" })
      // One alarm for the jar, whatever is scheduled in it.
      for (const after of [900, 700, 500]) yield* jars.schedule(new EmptyJar({ jar: jar("a") }), { after })
    }).pipe(Effect.scoped, Effect.provide(hosted(file)))
    yield* Effect.sleep("800 millis")
    // Nothing holds the file, and nothing was done in it.
    expect(yield* inFile(file, "SELECT object FROM alarms WHERE object LIKE '%JarAggregate/a'")).toHaveLength(1)
    expect(yield* inFile(file, "SELECT value FROM entries WHERE object LIKE '%JarAggregate/a' AND key LIKE 'event:%'")).toHaveLength(1)
    yield* Effect.gen(function* () {
      const jars = yield* Jar
      yield* eventually(jars.get(Jar.ref(jar("a"))), ({ coins }) => coins === 0)
    }).pipe(Effect.provide(hosted(file)))
  }))

live("takes the file over from the services before it, also when the folder has another name", () =>
  Effect.gen(function* () {
    const dir = yield* folder
    const linked = dir + "-link"
    yield* Effect.acquireRelease(Effect.promise(() => symlink(dir, linked)), () => Effect.promise(() => rm(linked)))
    const [old, next] = [yield* Scope.make(), yield* Scope.make()]
    const client = (file: string, scope: Scope.Scope) =>
      Effect.flatMap(Layer.buildWithScope(hosted(file), scope), (context) => Effect.provide(SavingsApi.clientInProcess, context)).pipe(Scope.provide(scope))
    const before = yield* client(join(dir, "domain.db"), old)
    yield* before.DropCoins({ jar: jar("a"), coins: 5 })
    const after = yield* client(join(linked, "domain.db"), next)
    // The old ones refuse at once, instead of writing beside the new ones.
    expect(Exit.isFailure(yield* Effect.exit(before.DropCoins({ jar: jar("a"), coins: 1 })).pipe(Effect.timeout("2 seconds")))).toBe(true)
    expect((yield* after.DropCoins({ jar: jar("a"), coins: 2 }, { consistency: "strong" })).version).toBe(2)
    yield* Scope.close(old, Exit.void)
    expect(yield* after.JarCoins.get(jar("a"))).toEqual({ coins: 7 })
    // And once more, with several at once: one has it in the end, and the others refuse.
    const several = yield* Effect.forEach([1, 2, 3], () => Effect.exit(client(join(dir, "domain.db"), next)), { concurrency: "unbounded" })
    const answers = yield* Effect.forEach(several.filter(Exit.isSuccess), ({ value }) => Effect.exit(value.JarCoins.get(jar("a"))).pipe(Effect.timeout("2 seconds")))
    expect(answers.filter(Exit.isSuccess).map(({ value }) => value)).toEqual([{ coins: 7 }])
    yield* Scope.close(next, Exit.void)
  }))

live("says that another process has the file, or that it isn't one", () =>
  Effect.gen(function* () {
    const file = yield* newFile
    const holder = yield* Effect.acquireRelease(
      Effect.sync(() => spawn(process.execPath, ["--disable-warning=ExperimentalWarning", other, file, "hold"], { stdio: ["ignore", "pipe", "inherit"] })),
      (child) => Effect.promise(async () => {
        if (child.exitCode !== null || child.signalCode !== null) return
        child.kill("SIGKILL")
        await once(child, "exit")
      }),
    )
    expect(yield* Effect.promise(() => Promise.race([once(holder.stdout, "data").then(String), once(holder, "exit")]))).toBe("ready\n")
    const failure = (path: string) => Effect.flip(Effect.scoped(Layer.build(hosted(path, { patience: "200 millis" }))))
    expect(yield* failure(file)).toMatchObject({ _tag: "DomainFileError", reason: "in-use", file: expect.stringContaining("domain.db") })
    expect(yield* failure(import.meta.filename)).toMatchObject({ _tag: "DomainFileError", reason: "unusable" })
    // It waits for one that is about to end.
    yield* Effect.forkChild(Effect.delay(Effect.sync(() => holder.kill("SIGKILL")), "300 millis"))
    yield* Effect.scoped(Layer.build(hosted(file)))
  }))

live("wakes only objects of a class that is still there, and leaves the others as they are", () =>
  Effect.gen(function* () {
    const file = yield* newFile
    const rung: Array<string> = []
    const wakes = (name: string): ObjectImpl => Effect.gen(function* () {
      const { storage } = yield* ObjectState
      const callback = yield* makeCallback("wake", () => Effect.sync(() => void rung.push(name)))
      return { at: (after: number) => Effect.andThen(storage.put("after", after), Effect.orDie(callback.schedule("one", { after, payload: {} }))) }
    })
    const model = { modelName: "Test", id: {}, sagas: [], legacyData: false }
    const run = <A>(names: ReadonlyArray<string>, use: (call: (name: string, after: number) => Effect.Effect<unknown, unknown>) => Effect.Effect<A, unknown>) =>
      Effect.scoped(Effect.gen(function* () {
        const { host, wake } = yield* makeHost(file, {})
        const spaces = new Map(yield* Effect.forEach(names, (name) => Effect.map(host.declare(model, name, wakes(name)), (space) => [name, space] as const)))
        yield* wake("Test")
        return yield* use((name, after) => spaces.get(name)!.getByName("1").at!(after))
      }))
    yield* run(["Kept", "Gone"], (at) => Effect.andThen(at("Kept", 100), at("Gone", 100)))
    yield* Effect.sleep("150 millis")
    yield* run(["Kept"], () => eventually(Effect.sync(() => rung.length), (count) => count > 0))
    expect(rung).toEqual(["Kept"])
    expect(yield* inFile(file, "SELECT class FROM alarms")).toEqual([{ class: "Test.Gone" }])
    // It is there again, and so is its work.
    yield* run(["Kept", "Gone"], () => eventually(Effect.sync(() => rung.length), (count) => count > 1))
    expect(rung).toEqual(["Kept", "Gone"])
  }))

live("lets an object go once nothing has called it for a while, but not under its work", () =>
  Effect.gen(function* () {
    const seen: Array<string> = []
    const impl: ObjectImpl = Effect.gen(function* () {
      const object = yield* ObjectState
      const { storage } = object
      yield* Effect.acquireRelease(Effect.sync(() => seen.push("built")), () => Effect.sync(() => seen.push("gone")))
      return {
        add: () => storage.transaction(Effect.gen(function* () {
          const count = ((yield* storage.get<number>("n")) ?? 0) + 1
          yield* storage.put("n", count)
          return count
        })),
        later: () => object.waitUntil(Effect.andThen(Effect.sleep("400 millis"), Effect.andThen(storage.put("later", true), Effect.sync(() => seen.push("worked"))))),
        loop: () => storage.transaction(Effect.suspend(() => namespace!.getByName("1").add!())),
      }
    })
    const { host } = yield* makeHost(yield* newFile, { idleAfter: "100 millis" })
    const namespace: Effect.Success<ReturnType<typeof host.declare>> = yield* host.declare({ modelName: "Test", id: {}, sagas: [], legacyData: false }, "Counter", impl)
    const one = namespace.getByName("1")
    expect(yield* one.add!()).toBe(1)
    yield* eventually(Effect.sync(() => seen.length), (count) => count === 2)
    expect(yield* one.add!()).toBe(2)
    yield* one.later!()
    yield* eventually(Effect.sync(() => seen.length), (count) => count === 5)
    expect(seen).toEqual(["built", "gone", "built", "worked", "gone"])
    // A call back into its own transaction would wait for itself for good.
    expect(yield* Effect.exit(one.loop!()).pipe(Effect.timeoutOption("2 seconds"), Effect.map(Option.map(Exit.isFailure)))).toEqual(Option.some(true))
    expect(yield* one.add!()).toBe(3)
  }))
