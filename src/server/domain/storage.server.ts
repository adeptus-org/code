import { Context, Effect, Exit } from "effect"
import type { InputGateShape } from "alchemy/Workers/InputGate"
import type { ListOptions, ObjectStorage } from "alchemy/Workers/ObjectHost"
import type { Alarm } from "alchemy/Workers/StorageCallbacks"
import { compareKeys, inRange, type Changes, type Store } from "./store.server"

/** What an object has written in a transaction that isn't over. */
interface Transaction {
  readonly object: string
  readonly changes: Map<string, string | undefined>
  alarm: number | undefined
  /** False once it is over: work that it started and that goes on writes by itself. */
  open: boolean
  /** The transaction around it, of this object or of one that called it. */
  readonly around: Transaction | undefined
}

/** The transaction that a fiber runs in. */
const Current = Context.Reference<Transaction | undefined>("adeptus-code/domain/Transaction", { defaultValue: () => undefined })

const transactionOf = (object: string, from: Transaction | undefined): Transaction | undefined =>
  from === undefined || (from.object === object && from.open) ? from : transactionOf(object, from.around)

/** Whether this fiber is in a transaction of `object`. A call back to it would wait for its own end. */
export const inTransactionOf = (object: string) => Effect.map(Current, (current) => transactionOf(object, current) !== undefined)

/** Runs `effect` beside the transaction it was started in. */
export const outsideTransaction = Effect.provideService(Current, undefined)

const encode = (value: unknown) => JSON.stringify(value ?? null)

/**
 * An object's storage and its alarm in the file. A transaction's writes stay in memory until it ends, and are then
 * written at once. So it never holds the file while it waits, one that fails or is interrupted leaves nothing to
 * undo, and an object can call another one meanwhile, whose writes are its own. The gate keeps the other calls of
 * the same object out until then.
 */
export const objectStorage = (store: Store, gate: InputGateShape, object: string, cls: string, alarmed: () => void) => {
  const run = <A>(use: (transaction: Transaction | undefined) => A) =>
    gate.storage(Effect.flatMap(Current, (current) => Effect.sync(() => use(transactionOf(object, current)))))
  const write = (changes: Changes, at?: number) => {
    store.write(object, changes, at === undefined ? undefined : { class: cls, at })
    if (at !== undefined) alarmed()
  }
  const change = (transaction: Transaction | undefined, changes: Changes) => {
    if (transaction === undefined) return write(changes)
    for (const [key, value] of changes) transaction.changes.set(key, value)
  }
  const read = (transaction: Transaction | undefined, key: string) =>
    transaction?.changes.has(key) ? transaction.changes.get(key) : store.get(object, key)

  const list = (transaction: Transaction | undefined, options: ListOptions) => {
    if (transaction === undefined || transaction.changes.size === 0) return store.list(object, options).map(({ key, value }) => [key, value] as const)
    const { limit, reverse } = options
    // As many more as the changes can take away.
    const found = new Map(store.list(object, { ...options, ...(limit !== undefined && { limit: limit + transaction.changes.size }) }).map(({ key, value }) => [key, value]))
    for (const [key, value] of transaction.changes) {
      if (value === undefined) found.delete(key)
      else if (inRange(key, options)) found.set(key, value)
    }
    const sorted = [...found].sort(([a], [b]) => reverse ? compareKeys(b, a) : compareKeys(a, b))
    return limit === undefined ? sorted : sorted.slice(0, Math.max(0, limit))
  }

  const storage = {
    get: (key: string) => run((transaction) => {
      const value = read(transaction, key)
      return value === undefined ? undefined : JSON.parse(value)
    }),
    put: (key: string | Record<string, unknown>, value?: unknown) => run((transaction) =>
      change(transaction, new Map(typeof key === "string" ? [[key, encode(value)]] : Object.entries(key).map(([name, each]) => [name, encode(each)])))),
    delete: (keys: string | ReadonlyArray<string>) => run((transaction) => {
      const known = [...new Set(typeof keys === "string" ? [keys] : keys)].filter((key) => read(transaction, key) !== undefined)
      if (known.length > 0) change(transaction, new Map(known.map((key) => [key, undefined])))
      return typeof keys === "string" ? known.length > 0 : known.length
    }),
    list: (options: ListOptions = {}) => run((transaction) => new Map(list(transaction, options).map(([key, value]) => [key, JSON.parse(value)]))),
    transaction: <A, E, R>(effect: Effect.Effect<A, E, R>) => gate.exclusive(Effect.flatMap(Current, (current) => Effect.suspend(() => {
      const around = transactionOf(object, current)
      const own: Transaction = { object, changes: new Map(around?.changes), alarm: around?.alarm, open: true, around: current }
      return effect.pipe(
        Effect.provideService(Current, own),
        // Not interruptible, so what succeeded is written.
        Effect.onExit((exit) => Effect.sync(() => {
          own.open = false
          if (Exit.isFailure(exit)) return
          if (around === undefined) return write(own.changes, own.alarm)
          for (const [key, value] of own.changes) around.changes.set(key, value)
          around.alarm = own.alarm
        })),
      )
    }))),
    // The contract types each value as what its reader expects, which JSON can't show.
  } as ObjectStorage

  const alarm: Alarm = {
    get: run((transaction) => transaction?.alarm ?? store.alarm(object) ?? null),
    set: (at) => run((transaction) => {
      if (transaction === undefined) write(new Map(), at)
      else transaction.alarm = at
    }),
  }
  return { storage, alarm }
}
