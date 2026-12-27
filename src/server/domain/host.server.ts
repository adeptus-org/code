import { planChanged, PlanChanged, type Begin, type Phase } from "@alchemy.run/domain/Backfill"
import { className, makePlatform, RUN_ROOT, runClassOfTarget, unwrapDefects, type Host } from "@alchemy.run/domain/DurableObjects"
import { Platform, type ModelHost } from "@alchemy.run/domain/Platform"
import { decodeRpcArgs, encodeRpcArgs } from "alchemy/RpcArgs"
import { RuntimeContext } from "alchemy/RuntimeContext"
import { makeInputGate } from "alchemy/Workers/InputGate"
import { ObjectState, objectName, parseObjectName, type Namespace, type ObjectImpl } from "alchemy/Workers/ObjectHost"
import { storageCallbacks } from "alchemy/Workers/StorageCallbacks"
import { Clock, Context, Deferred, Effect, Exit, Latch, Layer, RcMap, References, Schedule, Scope, identity, type Duration } from "effect"
import * as SecureRandom from "effect/crypto/SecureRandom"
import { inTransactionOf, objectStorage, outsideTransaction } from "./storage.server"
import { openOrReplace, openStore, realFile } from "./store.server"

export interface DomainHostOptions {
  /** How long an object stays in memory after its last call. */
  readonly idleAfter?: Duration.Input
  /** How long to wait for another process that still has the file. */
  readonly patience?: Duration.Input
  /** How long the start of the server waits for new views to read what happened before them. */
  readonly fillFor?: Duration.Input
  /** Puts a file that can't be used aside and starts with an empty one, instead of failing. For a domain that has a copy of
   * its data somewhere else. A file that another server uses still fails. */
  readonly replace?: boolean
}

type PlanOf = Parameters<NonNullable<ModelHost["start"]>>[1]

/** Where the process keeps, for each file, how to retire the host that owns it. */
const ownersKey = Symbol.for("adeptus-code/domain-owners")

/** An object in memory. */
interface Instance {
  readonly methods: Record<string, unknown>
  /** Runs one call of it, beside or after its others, as its gate decides. */
  readonly call: <A, E>(effect: Effect.Effect<A, E, RuntimeContext>) => Effect.Effect<A, E>
  /** Does the work that is due. */
  readonly ring: Effect.Effect<void>
}

/** The longest sleep between two looks at the alarms. A timer stands still while the computer sleeps, the clock doesn't. */
const LOOK_MS = 60_000
/** How long until an alarm rings again whose work failed as a whole, or that has no code left. */
const AGAIN_MS = 1_000

/** The objects that bring a new view its history. They log each step. */
const isBackfill = (cls: string) => /(View|Projection)(V\d+)?Run$/.test(cls)
/** Keeps out what is only information, unless the server's log is set to show more than usual. */
const quietly = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(References.MinimumLogLevel, (level) => level === "Info" ? Effect.provideService(effect, References.MinimumLogLevel, "Warn") : effect)

/** Tries again when the file refuses, as on a full disk, so that the alarms go on once it doesn't. */
const insist = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.catchDefect(effect, (defect) => Effect.logError("The domain's file refused, and is asked again", defect).pipe(Effect.andThen(Effect.sleep(AGAIN_MS)), Effect.andThen(insist(effect))))

/** What Alchemy asks of the program its objects run in. This one has no settings of its own to give. */
const runtime: RuntimeContext["Service"] = {
  Type: "AdeptusCode",
  id: "adeptus-code",
  env: {},
  get: () => Effect.succeed(undefined),
  set: (id) => Effect.succeed(id),
}

/** One host at a time has `file`. In development new services are built while the old ones still answer open
 * requests, so a new host retires the one before it and waits until that has closed the file. `Turns` does the same. */
const takeOver = Effect.fnUntraced(function* (file: string, retire: Effect.Effect<void>) {
  const owners: Map<string, Effect.Effect<void>> = ((globalThis as { [ownersKey]?: Map<string, Effect.Effect<void>> })[ownersKey] ??= new Map())
  const previous = owners.get(file) ?? Effect.void
  // Known at once, so that one that starts meanwhile retires this one too, and waits for the one before it.
  const both = Effect.andThen(previous, retire)
  owners.set(file, both)
  yield* Effect.addFinalizer(() => Effect.sync(() => {
    const owner = owners.get(file)
    if (owner === both || owner === retire) owners.delete(file)
  }))
  yield* Effect.addFinalizer(() => retire)
  yield* previous
  if (owners.get(file) === both) owners.set(file, retire)
})

/** The objects of a domain in this process, with what they keep in `file`. */
export const makeHost = Effect.fnUntraced(function* (file: string, { idleAfter = "1 minute", patience, fillFor = "30 seconds", replace = false }: DomainHostOptions) {
  // Owns the file and all that runs. It closes with the services, or before, when a new host takes over.
  const scope = yield* Scope.make()
  const over = yield* Deferred.make<void>()
  let retired = false
  const retire = Effect.suspend(() => {
    if (retired) return Deferred.await(over)
    retired = true
    return Effect.uninterruptible(Effect.ensuring(Scope.close(scope, Exit.void), Deferred.succeed(over, undefined)))
  })
  yield* takeOver(yield* realFile(file), retire)
  // A newer one came while this one waited, and has the file.
  if (retired) return yield* Effect.interrupt

  const store = yield* (replace ? openOrReplace : openStore)(file, patience).pipe(Scope.provide(scope))
  const classes = new Map<string, ObjectImpl>()
  /** The classes whose alarms ring: those of the models that are fully built. */
  const awake = new Set<string>()
  const changed = yield* Latch.make()
  const alarmed = () => void Latch.openUnsafe(changed)
  const home = yield* Effect.context<never>()

  const build = Effect.fnUntraced(function* (object: string): Effect.fn.Return<Instance, never, Scope.Scope> {
    const cls = parseObjectName(object)?.className ?? object
    const impl = classes.get(cls)
    if (impl === undefined) return yield* Effect.die(new Error(`The domain has no class for ${object}.`))
    const gate = yield* makeInputGate
    const { storage, alarm } = objectStorage(store, gate, object, cls, alarmed)
    const callbacks = storageCallbacks(storage, alarm)
    const heard = isBackfill(cls) ? quietly : identity
    // Its callbacks run with what is set here, and its methods with what their caller has set.
    const methods = yield* heard(impl.pipe(
      Effect.provideService(ObjectState, {
        storage,
        exclusive: gate.exclusive,
        // It holds on to the object, which would otherwise be let go under it.
        waitUntil: (effect) => Effect.asVoid(Effect.forkIn(outsideTransaction(Effect.scoped(Effect.andThen(held(object), effect))), scope)),
      }),
      Effect.provide(callbacks.callbacks),
      Effect.provideService(RuntimeContext, runtime),
    ))
    const call: Instance["call"] = (effect) => heard(gate.call(Effect.provideService(effect, RuntimeContext, runtime)))
    return { methods, call, ring: call(callbacks.fire) }
  })
  // An object that nothing has called for a while is let go, and read from the file when it is needed again: a new
  // view makes two or three for each thing it reads, and uses them once.
  const objects: RcMap.RcMap<string, Instance> = yield* RcMap.make({
    idleTimeToLive: idleAfter,
    // Built with the host's context and not with its first caller's, which says whose call and transaction it is in.
    lookup: (object: string) => Effect.updateContext(build(object), (given: Context.Context<Scope.Scope>) => Context.add(home, Scope.Scope, Context.get(given, Scope.Scope))),
  }).pipe(Scope.provide(scope))

  /** The object, kept in memory while the scope is open. One that couldn't be built is built again the next time. */
  const held = (object: string) => Effect.onError(RcMap.get(objects, object), () => RcMap.invalidate(objects, object))

  /** Calls a method of an object. Arguments and result cross as JSON, so that no two objects share a value. */
  const call = (object: string, method: string, args: ReadonlyArray<unknown>) =>
    Effect.gen(function* () {
      if (yield* inTransactionOf(object)) return yield* Effect.die(new Error(`${object} was called back from its own transaction, which would wait for itself.`))
      const { methods, call } = yield* held(object)
      const run = methods[method]
      if (typeof run !== "function") return yield* Effect.die(new Error(`${object} has no method ${method}.`))
      const given = yield* Effect.orDie(decodeRpcArgs(encodeRpcArgs(args)))
      const result: unknown = yield* call(Effect.suspend(() => run(...given) as Effect.Effect<unknown>))
      return JSON.parse(JSON.stringify(result ?? null)) as unknown
    }).pipe(Effect.scoped)
  const namespace = (cls: string): Namespace => ({
    getByName: (key) => new Proxy({}, {
      // Not a promise: whoever awaits it would call `then`.
      get: (_, method) => typeof method === "string" && method !== "then" ? (...args: ReadonlyArray<unknown>) => call(objectName(cls, key), method, args) : undefined,
    }),
  })

  /** Runs what is due in an object. Its alarm is gone only after that, so one cut off here rings again in the next server. */
  const ring = Effect.fnUntraced(function* (object: string) {
    const began = yield* Clock.currentTimeMillis
    const exit = yield* Effect.exit(Effect.scoped(Effect.flatMap(held(object), ({ ring }) => ring)))
    // It was cut off, and the next server does it.
    if (retired) return
    if (Exit.isFailure(exit)) yield* Effect.logError(`The work of ${object} failed and is tried again`, exit.cause)
    const later = (yield* Clock.currentTimeMillis) + AGAIN_MS
    yield* insist(Effect.sync(() => store.rang(object, { began, notBefore: later, ...(Exit.isFailure(exit) && { again: later }) })))
    alarmed()
  })
  // One timer for all alarms. The file says when each is due, so there is nothing to keep in step with it: a new alarm
  // replaces the one before, and those of the last server are there already.
  yield* Effect.gen(function* () {
    Latch.closeUnsafe(changed)
    const now = yield* Clock.currentTimeMillis
    for (const object of store.takeDue(awake, now)) yield* Effect.forkIn(ring(object), scope)
    const next = store.nextAlarm(awake)
    yield* Effect.timeoutOption(Latch.await(changed), Math.min(LOOK_MS, next === undefined ? LOOK_MS : Math.max(0, next - now)))
  }).pipe(insist, Effect.forever, Effect.forkIn(scope))

  const host: Host = {
    declare: ({ modelName }, name, impl) => Effect.sync(() => {
      const cls = className(modelName, name)
      classes.set(cls, impl)
      return namespace(cls)
    }),
    lookup: ({ modelName }, name) => classes.has(className(modelName, name)) ? namespace(className(modelName, name)) : undefined,
    // What a call leaves to do ends with the services.
    background: (effect) => Effect.as(Effect.forkIn(outsideTransaction(effect), scope), true),
    claimKey: Effect.succeed(store),
  }
  /** Lets the alarms of a model ring. */
  const wake = (modelName: string) => Effect.sync(() => {
    for (const cls of classes.keys()) if (cls.startsWith(className(modelName, ""))) awake.add(cls)
    alarmed()
  })
  /** Brings the views and projections that are new to the file what happened before them, as a deploy does elsewhere. Until
   * one has it, a command that waits for its views would not wait for this one. */
  const fill = (modelName: string, targets: ReadonlyArray<string>, planOf: PlanOf) =>
    Effect.forEach(targets, (target) => Effect.gen(function* () {
      const plan = planOf(target)
      if (plan === undefined) return
      const run = namespace(className(modelName, runClassOfTarget(target))).getByName(RUN_ROOT)
      const begun = yield* unwrapDefects<Begin>(run.bfRunBegin!(target, plan))
      if (begun.status === "changed") return yield* Effect.die(new PlanChanged({ message: planChanged(target, begun.started, plan) }))
      yield* unwrapDefects<Phase>(run.bfRunPhase!(target)).pipe(
        Effect.repeat({ until: (phase) => phase === "complete", schedule: Schedule.spaced("10 millis") }),
        // It goes on in the background.
        Effect.timeoutOrElse({ duration: fillFor, orElse: () => Effect.logWarning(`${target} still reads what happened before it. Until it is done, its answers miss some.`) }),
      )
    }), { concurrency: "unbounded", discard: true })
  return { host, wake, fill }
})

/**
 * Hosts a domain model of `@alchemy.run/domain` in this process, and keeps it in one SQLite file. Provide it to the
 * model's Layer in the place of `Domain.InMemory`. A model with sagas can't be hosted: they need a workflow engine.
 */
export const layerDomainHost = (file: string, options: DomainHostOptions = {}) =>
  Layer.unwrap(Effect.map(makeHost(file, options), ({ host, wake, fill }) =>
    Layer.effect(Platform, Effect.map(Platform, (platform) => Platform.of({
      ...platform,
      // `start` is the last step of building a model. Before it, a delivery that a restart cut off would find no policy to run.
      model: (model) => Effect.map(platform.model(model), (hosted) => ({
        ...hosted,
        start: (targets, planOf, backfilled) => (hosted.start?.(targets, planOf, backfilled) ?? Effect.void).pipe(
          Effect.andThen(wake(model.modelName)),
          Effect.andThen(fill(model.modelName, backfilled, planOf)),
        ),
      })),
    }))).pipe(
      Layer.provide(makePlatform(host)),
      Layer.provideMerge(SecureRandom.layerWebCrypto),
    )))
