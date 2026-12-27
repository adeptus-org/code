import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { DateTime, Effect, FileSystem, Predicate, Schedule, Schema, type Duration } from "effect"
import type { ListOptions } from "alchemy/Workers/ObjectHost"

/** The file of a domain can't be used: another server has it, or it can't be opened as one. */
export class DomainFileError extends Schema.TaggedError<DomainFileError, { readonly brand: unique symbol }>()("DomainFileError", {
  file: Schema.String,
  reason: Schema.Literals(["in-use", "unusable"]),
  cause: Schema.Defect(),
}) {
  override get message() {
    return this.reason === "in-use" ? `Another server uses ${this.file}.` : `Can't use ${this.file}: ${String(this.cause)}`
  }
}

/** Values as JSON text, by key. `undefined` removes the key. */
export type Changes = ReadonlyMap<string, string | undefined>

/** The order in which SQLite sorts keys: by their bytes, not by UTF-16 as `<` does. */
export const compareKeys = (a: string, b: string) => Buffer.compare(Buffer.from(a), Buffer.from(b))

/** After every key that starts with `prefix`. */
const endOf = (prefix: string) => prefix + "\u{10FFFF}"

/** Whether a list with these options has `key`, its limit aside. */
export const inRange = (key: string, { prefix = "", start, startAfter, end }: ListOptions) =>
  key.startsWith(prefix) &&
  (start === undefined || compareKeys(key, start) >= 0) &&
  (startAfter === undefined || compareKeys(key, startAfter) > 0) &&
  (end === undefined || compareKeys(key, end) < 0)

/** SQLite's code for a file that another connection has locked. */
const BUSY = 5
const isBusy = (cause: unknown) => Predicate.hasProperty(cause, "errcode") && cause.errcode === BUSY

const connect = (file: string) => {
  // SQLite would delete what a broken file has in the one that ends in -wal, so it doesn't get to open that.
  if (existsSync(file) && statSync(file).size > 0) {
    const head = Buffer.alloc(16)
    const from = openSync(file, "r")
    try { readSync(from, head) } finally { closeSync(from) }
    if (head.toString("latin1") !== "SQLite format 3\0") throw new Error("It is no database.")
  }
  const db = new DatabaseSync(file)
  try {
    // Exclusive: the lock is held until the connection closes or its process ends, so a second
    // server is refused. Full: a commit is on its way to the disk before a command is answered.
    db.exec("PRAGMA locking_mode = EXCLUSIVE; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL")
    // A page in the middle that is broken would only show once something reads it.
    const found = db.prepare("PRAGMA quick_check(1)").get()?.quick_check
    if (found !== "ok") throw new Error(`The file is damaged: ${String(found)}`)
    db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS entries (
        object TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (object, key)
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS alarms (object TEXT PRIMARY KEY, class TEXT NOT NULL, at INTEGER, ringing INTEGER) WITHOUT ROWID;
      -- An alarm that rang when the last server ended rings again: its work may not be done.
      UPDATE alarms SET at = min(ringing, coalesce(at, ringing)), ringing = NULL WHERE ringing IS NOT NULL;
      -- What takes work out of a queue holds a lease on it for a minute. Whoever held these is gone.
      DELETE FROM entries WHERE key IN ('outbox-lease', 'inbox-lease', 'drain-lease', 'bf:q-lease');
      COMMIT`)
    return db
  } catch (cause) {
    db.close()
    throw cause
  }
}

/** Opens `file` for this server alone, and closes it with the scope. Waits up to `patience` for one that still has it. */
export const openStore = (file: string, patience: Duration.Input = "10 seconds") =>
  Effect.gen(function* () {
    const files = yield* FileSystem.FileSystem
    yield* files.makeDirectory(dirname(file), { recursive: true }).pipe(
      Effect.mapError((cause) => new DomainFileError({ file, reason: "unusable", cause })),
    )
    const db = yield* Effect.acquireRelease(
      Effect.try({
        try: () => connect(file),
        catch: (cause) => new DomainFileError({ file, reason: isBusy(cause) ? "in-use" : "unusable", cause }),
      }),
      (db) => Effect.sync(() => db.close()),
    ).pipe(
      Effect.retry({ schedule: Schedule.upTo(Schedule.spaced("50 millis"), { duration: patience }), while: ({ reason }) => reason === "in-use" }),
    )
    const sql = {
      get: db.prepare("SELECT value FROM entries WHERE object = ? AND key = ?"),
      put: db.prepare("INSERT INTO entries (object, key, value) VALUES (?, ?, ?) ON CONFLICT (object, key) DO UPDATE SET value = excluded.value"),
      remove: db.prepare("DELETE FROM entries WHERE object = ? AND key = ?"),
      alarm: db.prepare("SELECT at FROM alarms WHERE object = ?"),
      setAlarm: db.prepare("INSERT INTO alarms (object, class, at) VALUES (?, ?, ?) ON CONFLICT (object) DO UPDATE SET at = excluded.at"),
      due: db.prepare("SELECT object FROM alarms WHERE ringing IS NULL AND at <= ? AND class IN (SELECT value FROM json_each(?)) ORDER BY at"),
      next: db.prepare("SELECT min(at) AS at FROM alarms WHERE ringing IS NULL AND class IN (SELECT value FROM json_each(?))"),
      ring: db.prepare("UPDATE alarms SET ringing = at, at = NULL WHERE object = ?"),
      rang: db.prepare("UPDATE alarms SET ringing = NULL, at = CASE WHEN ?2 IS NULL THEN at ELSE min(?2, coalesce(at, ?2)) END WHERE object = ?1"),
      postpone: db.prepare("UPDATE alarms SET at = max(at, ?2) WHERE object = ?1 AND at < ?3"),
      silence: db.prepare("DELETE FROM alarms WHERE object = ? AND at IS NULL AND ringing IS NULL"),
    }
    /** Runs `write` whole or not at all. Nothing waits in it, so nothing can interrupt it. */
    const atomically = (write: () => void) => {
      db.exec("BEGIN IMMEDIATE")
      try {
        write()
        db.exec("COMMIT")
      } catch (cause) {
        // A full disk can have ended the transaction already.
        if (db.isTransaction) db.exec("ROLLBACK")
        throw cause
      }
    }
    return {
      get: (object: string, key: string) => sql.get.get(object, key)?.value as string | undefined,
      /** The entries of `object` in the order of their keys, or against it with `reverse`. */
      list: (object: string, { prefix, start, startAfter, end, limit, reverse }: ListOptions) => {
        const bounds = ([
          ["key >= ?", prefix || undefined],
          ["key < ?", prefix ? endOf(prefix) : undefined],
          ["key >= ?", start],
          ["key > ?", startAfter],
          ["key < ?", end],
        ] as const).flatMap(([test, value]) => value === undefined ? [] : [{ test, value }])
        return db.prepare(
          `SELECT key, value FROM entries WHERE ${["object = ?", ...bounds.map(({ test }) => test)].join(" AND ")}
           ORDER BY key ${reverse ? "DESC" : "ASC"} LIMIT ?`,
        ).all(object, ...bounds.map(({ value }) => value), limit === undefined ? -1 : Math.max(0, Math.trunc(limit))) as Array<{ key: string; value: string }>
      },
      /** Writes the changes and the alarm of `object` together. */
      write: (object: string, changes: Changes, alarm?: { readonly class: string; readonly at: number }) => atomically(() => {
        for (const [key, value] of changes) {
          if (value === undefined) sql.remove.run(object, key)
          else sql.put.run(object, key, value)
        }
        if (alarm) sql.setAlarm.run(object, alarm.class, Math.ceil(alarm.at))
      }),
      /** When `object` rings next. The alarm that rings now doesn't count. */
      alarm: (object: string) => (sql.alarm.get(object)?.at ?? undefined) as number | undefined,
      /** Takes the alarms of these classes that are due, so that each rings once at a time. */
      takeDue: (classes: ReadonlySet<string>, now: number) => {
        const due = sql.due.all(now, JSON.stringify([...classes])).map(({ object }) => object as string)
        if (due.length > 0) atomically(() => due.forEach((object) => sql.ring.run(object)))
        return due
      },
      nextAlarm: (classes: ReadonlySet<string>) => (sql.next.get(JSON.stringify([...classes]))?.at ?? undefined) as number | undefined,
      /** The alarm of `object` that rang at `began` is dealt with, or rings `again`. */
      rang: (object: string, { began, again, notBefore }: { readonly began: number; readonly again?: number; readonly notBefore: number }) => atomically(() => {
        sql.rang.run(object, again ?? null)
        // Work that was due before it rang and still is has no code left that does it.
        sql.postpone.run(object, notBefore, began)
        sql.silence.run(object)
      }),
    }
  })

export type Store = Effect.Success<ReturnType<typeof openStore>>

/** Opens `file` as `openStore` does, or an empty one in its place if it is broken, and keeps the broken one beside it under
 * another name. Only for a domain whose data comes back from somewhere else. */
export const openOrReplace = (file: string, patience?: Duration.Input) =>
  openStore(file, patience).pipe(Effect.catchIf(({ reason }) => reason === "unusable", (error) => Effect.gen(function* () {
    const files = yield* FileSystem.FileSystem
    const aside = `${file}.broken-${DateTime.formatIso(yield* DateTime.now).replace(/[:.]/g, "-")}`
    // What was written last can be in the file that ends in -wal.
    const parts = ["", "-wal", "-shm"]
    const move = (from: string, to: string) => Effect.forEach(parts, (part) => Effect.ignore(files.rename(from + part, to + part)), { discard: true })
    yield* move(file, aside)
    const store = yield* openStore(file, patience).pipe(
      // The fault isn't in the file, as on a full disk, so it stays the one in use.
      Effect.tapError(() => Effect.andThen(Effect.forEach(parts, (part) => Effect.ignore(files.remove(file + part)), { discard: true }), move(aside, file))),
      Effect.mapError(() => error),
    )
    yield* Effect.logWarning(`${file} can't be used, so an empty one takes its place. It is kept as ${aside}.`, error.cause)
    return store
  })))

/** The file of the domain, beside the threads folder. */
export const domainFile = (threads: string) => join(dirname(threads), "domain.db")

/** One name for `file`, whose folder can have two through a link. */
export const realFile = (file: string) =>
  Effect.gen(function* () {
    const files = yield* FileSystem.FileSystem
    return yield* files.makeDirectory(dirname(file), { recursive: true }).pipe(
      Effect.andThen(files.realPath(dirname(file))),
      Effect.map((folder) => join(folder, basename(file))),
      Effect.mapError((cause) => new DomainFileError({ file, reason: "unusable", cause })),
    )
  })
