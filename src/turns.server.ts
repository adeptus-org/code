import { appendFile, mkdir, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Clock, Context, Duration, Effect, Fiber, Layer, Match, Option, Schema, Semaphore, Stream, SubscriptionRef } from "effect"
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiError, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { choiceArgs, claudeCommand, claudeTurn } from "./claude.server"
import { codexTurn } from "./codex.server"
import { agentHeader, continuation } from "./history.server"
import { previewLine } from "./markdown"
import { WorkingTree } from "./tree.server"
import { feeds, tags, wire, type Choice, type Entry, type TurnEvent } from "./turn"
import { providerOf, type ThreadState, type ThreadSummary } from "./threads"

interface Log {
  readonly entries: ReadonlyArray<Entry>
  /** True once the last entry, `done` or `failed`, is in. */
  readonly over: boolean
}
type Delivery = { hops: number; senders: string[] }
/** A thread: its turns share one log, each starting with a `prompt` entry. */
interface Run {
  readonly modified?: number
  readonly log: Effect.Effect<SubscriptionRef.SubscriptionRef<Log>>
  /** How many connections are reading the log now. */
  readonly readers: SubscriptionRef.SubscriptionRef<number>
  /** The latest turn, running or ended. */
  fiber?: Fiber.Fiber<void>
  /** How many messages between threads led to the newest turn: 0 when a person asked for it. */
  hops?: number
  /** Exists only while this thread owns a turn slot. Stop and shutdown cancel pending work. */
  inbox?: Array<{ prompt: string; from: string; hops: number; mode: Choice["mode"] }>
  /** Set from the moment a turn is asked for until it ends, so two follow-ups sent at once
   * can't both start: the second sees it before either has yielded. */
  claimed?: boolean
}

/** The newest turn's reply, its parts in order, as the page draws it. */
const lastReply = ({ entries }: Log) =>
  entries
    .slice(entries.findLastIndex(({ event }) => event._tag === "prompt") + 1)
    .reduce<ReadonlyArray<string>>(
      (parts, { event }) =>
        Match.value(event).pipe(
          Match.tag("text-start", () => [...parts, ""]),
          Match.tag("text", ({ text }) => (parts.length ? [...parts.slice(0, -1), parts.at(-1) + text] : [text])),
          Match.orElse(() => parts),
        ),
      [],
    )
    .join("\n\n")
    .trim()

/** The newest entry of a turn, past any rename. */
const lastTurnEntry = (entries: ReadonlyArray<Entry>) => entries.findLast(({ event }) => event._tag !== "title")

const stateOf = ({ entries, over }: Log): ThreadState => {
  const last = lastTurnEntry(entries)?.event
  if (last?._tag === "prompt") return "running"
  if (last?._tag === "done") return last.ok ? "done" : "failed"
  if (last?._tag === "failed") return last.reason.startsWith("Stopped") ? "stopped" : "failed"
  return over ? "failed" : "running"
}

/** Limit the sidebar, never the lifetime of a bookmarked conversation. */
const recent = 50

const encodeEntry = Schema.encodeSync(wire)
const decodeEntry = Schema.decodeUnknownOption(wire)

export interface TurnsOptions {
  /** The CLI to run, for tests. */
  readonly command?: ReadonlyArray<string>
  /** How long a stopped CLI gets before SIGKILL. */
  readonly grace?: number
  /** How long a turn may run with nobody reading it before the server stops it. */
  readonly idleAfter?: Duration.Input
  /** The directory that keeps each thread's log as `<id>.jsonl`, one entry per line, so threads
   * survive a restart. Without one, threads live only in memory. */
  readonly dir?: string
  /** Gives each turn's CLI the tools to message other threads, served at `/api/mcp`. */
  readonly messages?: boolean
}

/** Where this server answers, so a turn's CLI can reach its messaging tools. Each request
 * gives its own, from its URL. */
export const ServerOrigin = Context.Reference<string>("harness/ServerOrigin", { defaultValue: () => "http://localhost:5176" })

/** How many messages agents may pass between threads before a person has to step in, so two
 * agents can't keep each other busy for ever. */
const maxHops = 3

/** The CLI flags that connect a turn to the messaging tools, as the thread holding `token`. */
const messagingArgs = (origin: string, token: string): ReadonlyArray<string> => [
  "--mcp-config",
  JSON.stringify({ mcpServers: { "adeptus-code": { type: "http", url: origin + "/api/mcp", headers: { Authorization: "Bearer " + token } } } }),
  "--allowedTools",
  "mcp__adeptus-code__send_message,mcp__adeptus-code__list_threads",
]

const fileName = /^([\w-]+)\.jsonl$/
/** How many turns may run at once, each in its own thread. */
const parallel = 2

/** Where the process keeps, for each threads directory, how to retire the services that own it. */
const ownersKey = Symbol.for("adeptus-code/turns-owners")

export const makeTurns = ({ command, grace, idleAfter = "5 minutes", dir, messages = false }: TurnsOptions = {}) =>
  Effect.gen(function* () {
    // The layer's scope owns every turn: releasing the app's services stops them.
    const scope = yield* Effect.scope
    const runs = new Map<string, Run>()
    // Each running turn's token, which its CLI sends to the messaging tools, and its thread.
    const tokens = new Map<string, string>()
    // Two turns at once, one per thread: enough for two threads side by side, without letting
    // more tabs spend the subscription many times over.
    const slot = yield* Semaphore.make(parallel)
    // Counts every start and end, so a reader of the thread list knows when to read it again.
    const version = yield* SubscriptionRef.make(0)
    const changed = SubscriptionRef.update(version, (n) => n + 1)

    // A failed write loses that line of history but never ends the turn.
    const disk = (what: string, write: (dir: string) => Promise<unknown>) =>
      dir === undefined
        ? Effect.void
        : Effect.tryPromise(() => write(dir)).pipe(
            Effect.catch((error) => Effect.logWarning(`Could not ${what}`, error)),
          )
    /** Adds one entry to thread `id`'s file. Appends run in order, as the turn reports them. */
    const save = (id: string, entry: Entry) =>
      disk("save thread " + id, (dir) => appendFile(join(dir, id + ".jsonl"), encodeEntry(entry) + "\n"))
    const forget = (id: string) => disk("delete thread " + id, (dir) => rm(join(dir, id + ".jsonl"), { force: true }))

    // In development the dev server builds new services while the old ones still answer open
    // requests, such as a live turn's events. Only one may own `dir`: a new owner retires the
    // previous one first, which stops its turns and refuses new ones, so their last entries are
    // on disk before this one reads them, and only one turn runs at a time.
    let retired = false
    if (dir !== undefined) {
      const owners: Map<string, Effect.Effect<void>> = ((globalThis as any)[ownersKey] ??= new Map())
      const previous = owners.get(dir)
      if (previous !== undefined) yield* previous
      const retire = Effect.suspend(() => {
        retired = true
        return Fiber.interruptAll([...runs.values()].flatMap(({ fiber }) => (fiber ? [fiber] : [])))
      })
      owners.set(dir, retire)
      yield* Effect.addFinalizer(() => Effect.sync(() => owners.get(dir) === retire && owners.delete(dir)))
    }

    // The threads a previous run of the server left, oldest activity first, so the newest ends up on top.
    if (dir !== undefined) {
      const found = yield* Effect.promise(async () => {
        await mkdir(dir, { recursive: true })
        const names = (await readdir(dir)).filter((name) => fileName.test(name))
        const files = await Promise.all(names.map(async (name) => {
          const file = join(dir, name)
          const { atime, mtime, mtimeMs } = await stat(file)
          return { id: name.match(fileName)![1]!, file, atime, mtime, mtimeMs }
        }))
        return files.sort((a, b) => a.mtimeMs - b.mtimeMs)
      })
      for (const { id, file, atime, mtime } of found) {
        // A deep link and its event stream share one load, even outside the recent list.
        const load = Effect.promise(async () => {
          const text = await readFile(file, "utf8")
          const entries = text.split("\n").flatMap((line) => Option.toArray(decodeEntry(line)))
          const last = lastTurnEntry(entries)
          const open = last !== undefined && last.event._tag !== "done" && last.event._tag !== "failed"
          if (open) entries.push({ at: last.at, event: { _tag: "failed", reason: "Stopped when the server restarted." } })
          // Repair an interrupted append without rewriting intact legacy logs on every read.
          if (open || !text.endsWith("\n")) {
            await writeFile(file, entries.map((entry) => encodeEntry(entry) + "\n").join(""))
            await utimes(file, atime, mtime)
          }
          return entries
        })
        runs.set(id, {
          modified: mtime.getTime(),
          log: yield* Effect.cached(Effect.flatMap(load, (entries) => SubscriptionRef.make<Log>({ entries, over: true }))),
          readers: yield* SubscriptionRef.make(0),
        })
      }
    }

    /** Write the prompt before acknowledging a start. The returned work owns the CLI, not the request. */
    const prepare = Effect.fn("Turns.prepare")(function* (
      id: string,
      run: Run,
      prompt: string,
      choice: Choice,
      delivery?: Delivery,
    ) {
      const { readers } = run
      const hops = delivery?.hops ?? 0
      const log = yield* run.log
      const provider = providerOf(choice.model)
      const { session, input } = continuation((yield* SubscriptionRef.get(log)).entries, provider, prompt)
      const began = yield* Clock.currentTimeMillis
      // Entry times count from the start of their own turn.
      const append = (event: TurnEvent) =>
        Effect.flatMap(Clock.currentTimeMillis, (now) => {
          const entry: Entry = { at: (now - began) / 1000, event }
          return Effect.andThen(save(id, entry), SubscriptionRef.update(log, (was) => ({ ...was, entries: [...was.entries, entry] })))
        })
      const asked: Entry = { at: 0, began, event: { _tag: "prompt", text: prompt, forwarded: !!delivery, ...choice } }
      yield* save(id, asked)
      yield* SubscriptionRef.update(log, (was) => ({ entries: [...was.entries, asked], over: false }))
      const until = (ready: (count: number) => boolean) =>
        SubscriptionRef.changes(readers).pipe(Stream.filter(ready), Stream.take(1), Stream.runDrain)
      // Ends once nobody has read the turn for `idleAfter`. A reader who comes back in time resets it.
      const forgotten = Effect.gen(function* () {
        while (true) {
          yield* until((count) => count === 0)
          const idle = yield* Effect.raceFirst(
            Effect.as(Effect.sleep(idleAfter), true),
            Effect.as(until((count) => count > 0), false),
          )
          if (idle) return
        }
      })
      const token = crypto.randomUUID()
      const origin = yield* ServerOrigin
      const stream = Match.value(provider).pipe(
        Match.when("codex", () => {
          const replyTo = hops > 0 && hops < maxHops ? delivery?.senders : undefined
          return codexTurn(input, choice, session, messages ? { url: origin + "/api/mcp", token, replyTo } : undefined, command, grace)
        }),
        Match.when("claude", () => {
          const tools = messages ? messagingArgs(origin, token) : []
          const resume = Option.match(session, { onNone: () => [], onSome: (id) => ["--resume", id] })
          return claudeTurn(input, process.cwd(), [...(command ?? claudeCommand), ...choiceArgs(choice), ...tools, ...resume], grace)
        }),
        Match.exhaustive,
      )
      const work = Stream.runForEach(stream, append)
      // A turn that starts just as these services are retired ends at once, as stopped.
      return Effect.suspend(() => {
        tokens.set(token, id)
        run.hops = hops
        return retired ? Effect.interrupt : Effect.raceFirst(
          Effect.as(work, Option.none<string>()),
          Effect.as(forgotten, Option.some("Stopped because nobody had this turn open.")),
        )
      }).pipe(
        // The losing side is interrupted, which stops the CLI when the turn was forgotten.
        Effect.flatMap(Option.match({ onNone: () => Effect.void, onSome: (reason) => append({ _tag: "failed", reason }) })),
        Effect.onInterrupt(() => append({ _tag: "failed", reason: "Stopped." })),
        Effect.ensuring(Effect.sync(() => tokens.delete(token))),
      )
    })

    const begin = Effect.fn("Turns.begin")(function* (
      id: string,
      run: Run,
      prompt: string,
      choice: Choice,
      delivery?: Delivery,
    ) {
      if (retired) return yield* Effect.fail("The server restarted. Reload the page and try again.")
      const claim = yield* Effect.sync(() => (run.claimed ? false : (run.claimed = true)))
      if (!claim) return yield* Effect.fail("This thread is already running a turn. Wait for it, or stop it.")
      const unclaim = Effect.sync(() => {
        run.claimed = false
      })
      const free = yield* Semaphore.take(slot, 1).pipe(Effect.timeoutOption("2 seconds"))
      if (Option.isNone(free)) return yield* Effect.andThen(unclaim, Effect.fail("Two turns are running. Wait for one, or stop it."))
      const inbox: NonNullable<Run["inbox"]> = []
      run.inbox = inbox
      const first = yield* prepare(id, run, prompt, choice, delivery)
      // Drain in the same fiber and slot. Two agents can send at once without waiting on each other.
      run.fiber = yield* Effect.gen(function* () {
        yield* first
        while (inbox.length > 0) {
          const log = yield* SubscriptionRef.get(yield* run.log)
          if (stateOf(log) === "stopped") return
          const batch = inbox.splice(0)
          // Finish recording the next prompt before Stop can interrupt its CLI.
          yield* Effect.uninterruptibleMask((restore) => Effect.gen(function* () {
            const next = yield* prepare(
              id,
              run,
              batch.map(({ prompt }) => prompt).join("\n\n"),
              { model: choice.model, mode: batch.some((m) => m.mode === "plan") ? "plan" : choice.mode },
              { hops: Math.max(...batch.map(({ hops }) => hops)), senders: [...new Set(batch.map(({ from }) => from))] },
            )
            yield* changed
            yield* restore(next)
          }))
        }
        run.inbox = undefined
      }).pipe(
        Effect.ensuring(Effect.gen(function* () {
          run.inbox = undefined
          yield* SubscriptionRef.updateEffect(yield* run.log, (was) => Effect.as(unclaim, { ...was, over: true }))
          yield* Semaphore.release(slot, 1)
          yield* changed
        })),
        Effect.forkIn(scope),
      )
      // The thread with the latest turn goes to the top of the list.
      runs.delete(id)
      runs.set(id, run)
      yield* changed
    })

    /** Starts a thread with its first turn, and answers with its ID. */
    const start = Effect.fn("Turns.start")(function* (prompt: string, choice: Choice) {
      const id = crypto.randomUUID()
      const run: Run = {
        log: Effect.succeed(yield* SubscriptionRef.make<Log>({ entries: [], over: true })),
        readers: yield* SubscriptionRef.make(0),
      }
      yield* begin(id, run, prompt, choice)
      return id
    })

    /** A follow-up can recover even when the first CLI never established a session. */
    const reply = Effect.fn("Turns.reply")(function* (id: string, prompt: string, choice: Choice, delivery?: Delivery) {
      const run = runs.get(id)
      if (run === undefined) return yield* Effect.fail("This thread is not on the server any more.")
      const current = yield* SubscriptionRef.get(yield* run.log)
      if (stateOf(current) === "running") return yield* Effect.fail("This thread is already running a turn. Wait for it, or stop it.")
      yield* begin(id, run, prompt, choice, delivery)
      return id
    })

    const find = (id: string) => Option.fromUndefinedOr(runs.get(id))

    /** Turn `id`'s log after the first `after` entries, numbered from 1, ending with its last entry. */
    const read = (id: string, after: number) =>
      Option.map(find(id), ({ log, readers }) => {
        let sent = after
        const counted = Effect.acquireRelease(SubscriptionRef.update(readers, (n) => n + 1), () =>
          SubscriptionRef.update(readers, (n) => n - 1),
        )
        const entries = Stream.unwrap(Effect.map(log, SubscriptionRef.changes)).pipe(
          Stream.takeUntil((state) => state.over),
          // The CLI can still be flushing its session after reporting a result. Publish
          // that result once the slot is closing or the next queued prompt is recorded.
          Stream.filter(state => state.over || stateOf(state) === "running"),
          Stream.flatMap((state) => {
            const fresh = state.entries.slice(sent).map((entry, i) => ({ id: String(sent + i + 1), entry }))
            sent = Math.max(sent, state.entries.length)
            return Stream.fromIterable(fresh)
          }),
        )
        // Counts as a reader while the connection is open, so a watched turn is never idle.
        return Stream.unwrap(Effect.as(counted, entries))
      })

    const stop = (id: string) =>
      Option.match(find(id), {
        onNone: () => Effect.fail("This turn is not on the server any more."),
        onSome: ({ fiber }) => (fiber ? Effect.asVoid(Fiber.interrupt(fiber)) : Effect.void),
      })

    /** Names thread `id`. The name is an entry of its log, so it survives a restart. */
    const rename = Effect.fn("Turns.rename")(function* (id: string, title: string) {
      const run = runs.get(id)
      if (run === undefined) return yield* Effect.fail("This thread is not on the server any more.")
      const entry: Entry = { at: 0, event: { _tag: "title", text: title } }
      const log = yield* run.log
      // A rename isn't activity: the file keeps its time, so the thread keeps its place after a restart.
      yield* disk("rename thread " + id, async (dir) => {
        const file = join(dir, id + ".jsonl")
        const { atime, mtime } = await stat(file)
        await appendFile(file, encodeEntry(entry) + "\n")
        await utimes(file, atime, mtime)
      })
      yield* SubscriptionRef.update(log, (was) => ({ ...was, entries: [...was.entries, entry] }))
      yield* changed
      return title
    })

    /** Deletes thread `id` and its file, stopping its turn first if one is running. */
    const remove = Effect.fn("Turns.remove")(function* (id: string) {
      const run = runs.get(id)
      if (run === undefined) return
      // Finish any log repair and the turn's last write before removing its file.
      yield* run.log
      if (run.fiber) yield* Fiber.interrupt(run.fiber)
      runs.delete(id)
      yield* forget(id)
      yield* changed
    })

    const summary = (id: string, run: Run) =>
      Effect.gen(function* (): Effect.fn.Return<ThreadSummary> {
        const log = yield* Effect.flatMap(run.log, SubscriptionRef.get)
        const prompts = log.entries.flatMap(({ event }) => (event._tag === "prompt" ? [event] : []))
        const latest = prompts.at(-1)
        const named = log.entries.flatMap(({ event }) => (event._tag === "title" ? [event.text] : [])).at(-1)
        const index = log.entries.findLastIndex(({ event }) => event._tag === "prompt")
        const began = log.entries[index]?.began ?? run.modified
        const state = stateOf(log)
        const last = lastTurnEntry(log.entries)
        const updated = began === undefined ? undefined : began + (last?.at ?? 0) * 1000
        const now = yield* Clock.currentTimeMillis
        const reply = log.entries.slice(index + 1).map(({ event }) =>
          event._tag === "text" ? event.text : event._tag === "text-start" ? "\n" : "",
        ).join("")
        return {
          id,
          prompt: prompts[0]?.text ?? "",
          title: named ?? prompts[0]?.text ?? "",
          latest: latest?.text ?? "",
          preview: previewLine(reply),
          inactive: state !== "running" && updated !== undefined && now - updated >= 72 * 3600_000,
          began,
          turns: prompts.length,
          state,
          mode: latest?.mode ?? "plan",
          model: latest?.model ?? "default",
        }
      })

    const list = Effect.suspend(() => Effect.forEach([...runs].slice(-recent).reverse(), ([id, run]) => summary(id, run)))
    const get = (id: string) => Option.map(find(id), (run) => summary(id, run))

    /** Sends `text` from thread `from` to thread `to`, where it arrives as a follow-up, in the
     * mode and on the model `to` last ran with. A person sends a reply as it is; an agent's
     * message is one more hop in a conversation between threads. */
    const send = Effect.fn("Turns.send")(function* (from: string, to: string, text: string, by: "person" | "agent" = "person") {
      if (from === to) return yield* Effect.fail("A thread can't send a message to itself.")
      const summaryOf = (id: string) =>
        Option.match(get(id), { onNone: () => Effect.fail("That thread is not on the server any more."), onSome: (read) => read })
      const sender = yield* summaryOf(from)
      const receiver = yield* summaryOf(to)
      const name = sender.title.split("\n")[0]!.trim()
      const hops = Match.value(by).pipe(
        Match.when("person", () => 0),
        Match.when("agent", () => (runs.get(from)?.hops ?? 0) + 1),
        Match.exhaustive,
      )
      const prompt = Match.value(by).pipe(
        Match.when("person", () => `A message from the thread "${name}", which is open beside this one:\n\n${text}`),
        Match.when(
          "agent",
          () =>
            `${agentHeader}${from}\nIf asked to reply, use send_message with thread set to the sender ID.\n\n${text}`,
        ),
        Match.exhaustive,
      )
      const mode = by === "agent" && sender.mode === "plan" ? "plan" : receiver.mode
      const inbox = runs.get(to)?.inbox
      if (by === "agent" && inbox) {
        inbox.push({ prompt, from, hops, mode })
        return "Queued for the next turn. Stop or server restart cancels queued messages."
      }
      const id = yield* reply(to, prompt, { mode, model: receiver.model }, { hops, senders: [from] })
      return by === "person" ? id : "Sent. The thread answers it in a turn of its own."
    })

    /** The thread whose running turn holds `token`. */
    const caller = (token: string) =>
      Option.match(Option.fromUndefinedOr(tokens.get(token)), {
        onNone: () => Effect.fail("This turn has ended, so it can't reach other threads."),
        onSome: Effect.succeed,
      })

    /** What the agent of a running turn, holding `token`, sends to thread `to`. */
    const message = Effect.fn("Turns.message")(function* (token: string, to: string, text: string) {
      const from = yield* caller(token)
      if ((runs.get(from)?.hops ?? 0) >= maxHops)
        return yield* Effect.fail(
          `This conversation has already passed ${maxHops} messages between threads. Tell the user what you need instead; they can carry it on.`,
        )
      return yield* send(from, to, text, "agent")
    })

    /** The other threads an agent holding `token` can message, newest first. */
    const others = Effect.fn("Turns.others")(function* (token: string) {
      const from = yield* caller(token)
      const all = yield* list
      return all.filter(({ id }) => id !== from)
    })

    /** Sends the newest reply of thread `from` to thread `to`. */
    const forward = Effect.fn("Turns.forward")(function* (from: string, to: string) {
      const run = runs.get(from)
      if (run === undefined) return yield* Effect.fail("That thread is not on the server any more.")
      const log = yield* SubscriptionRef.get(yield* run.log)
      // Only a finished reply: one still being written, or cut short by Stop, is half a message.
      const refusal = Match.value(stateOf(log)).pipe(
        Match.when("running", () => Option.some("This thread is still writing its reply.")),
        Match.when("done", () => Option.none<string>()),
        Match.orElse(() => Option.some("This thread's last turn didn't finish, so it has no reply to send.")),
      )
      if (Option.isSome(refusal)) return yield* Effect.fail(refusal.value)
      const text = lastReply(log)
      if (text === "") return yield* Effect.fail("This thread has no reply to send yet.")
      return yield* send(from, to, text)
    })

    /** The list's version now, then each time a turn starts or ends. */
    const changes = SubscriptionRef.changes(version)

    /** Runs `work` while no turn runs, holding every turn slot so none starts meanwhile. A turn
     * that just reported its result gets a moment for its CLI to exit, as a follow-up does.
     * Answers none when a turn is still running after that. */
    const whileIdle = <A, E, R>(work: Effect.Effect<A, E, R>) =>
      Effect.flatMap(
        Semaphore.take(slot, parallel).pipe(Effect.timeoutOption("2 seconds")),
        Option.match({
          onNone: () => Effect.succeed(Option.none<A>()),
          onSome: () => work.pipe(Effect.map(Option.some), Effect.ensuring(Semaphore.release(slot, parallel))),
        }),
      )

    return { start, reply, read, stop, rename, remove, send, forward, message, others, list, get, version: SubscriptionRef.get(version), changes, whileIdle }
  })

/** The turns this server is running or has run, built once for the server in `appLayer`. */
export class Turns extends Context.Service<Turns, Effect.Success<ReturnType<typeof makeTurns>>>()("harness/Turns") {
  // Threads are kept in the repository they work on, which .gitignore leaves out.
  static readonly layer = Layer.effect(Turns, makeTurns({ dir: join(process.cwd(), ".adeptus-code", "threads"), messages: true }))
}

const cursor = Schema.decodeUnknownOption(Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)))

const events = HttpApiEndpoint.get("events", "/api/turns/:id/events", {
  params: { id: Schema.String },
  // A page that already drew the first entries asks for the rest: `?after=12`.
  query: { after: Schema.optional(Schema.String) },
  success: HttpApiSchema.StreamSse({
    events: Schema.Struct({ id: Schema.String, event: Schema.Literals(tags), data: wire }),
    keepAlive: "15 seconds",
  }),
  error: HttpApiError.NotFound,
})
// Says only that the thread list or the working tree changed, with a count of each; the browser
// reads them again itself. One feed for both keeps to one connection per tab.
const changes = HttpApiEndpoint.get("changes", "/api/events", {
  success: HttpApiSchema.StreamSse({
    events: Schema.Struct({ id: Schema.String, event: Schema.Literals(feeds), data: Schema.NumberFromString }),
    keepAlive: "15 seconds",
  }),
})
const api = HttpApi.make("harness").add(HttpApiGroup.make("turns").add(events).add(changes))

// Turns comes from appLayer, read on each request, so every reader sees the same turns.
const handlers = HttpApiBuilder.group(api, "turns", (group) =>
  group.handle("events", ({ params, query, request }) =>
    Effect.gen(function* () {
      const turns = yield* Turns
      // A browser that lost the connection resumes after the last event it saw, which is never
      // before where it asked to start.
      const after = cursor(request.headers["last-event-id"]).pipe(
        Option.orElse(() => cursor(query.after)),
        Option.getOrElse(() => 0),
      )
      const log = turns.read(params.id, after)
      if (Option.isNone(log)) return yield* new HttpApiError.NotFound()
      return Stream.map(log.value, ({ id, entry }) => ({ id, event: entry.event._tag, data: entry }))
    }),
  ).handle("changes", () =>
    Effect.gen(function* () {
      const turns = yield* Turns
      const tree = yield* WorkingTree
      const counted = (event: (typeof feeds)[number]) => (version: number) => ({ id: event + "-" + version, event, data: version })
      return Stream.merge(Stream.map(turns.changes, counted("threads")), Stream.map(tree.changes, counted("tree")))
    }),
  ),
)

// There is no sign-in yet, so this server must only listen on this machine. Reading a turn
// needs its random ID, which only the start form returns. These checks keep other sites
// out: a page on another name that resolves here (DNS rebinding) still sends its own Host,
// and a cross-site request says so in Sec-Fetch-Site or Origin.
// HARNESS_HOSTS adds exact hosts to trust, such as "192.168.1.20:5176" to open the app from
// a phone on the same network. Anyone who can reach such a host can start turns.
const loopback = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/
const extraHosts = new Set((process.env.HARNESS_HOSTS ?? "").split(",").map((host) => host.trim()).filter(Boolean))
const sameApp = HttpRouter.middleware((app) =>
  Effect.gen(function* () {
    const { headers } = yield* HttpServerRequest.HttpServerRequest
    const host = headers.host ?? ""
    const site = headers["sec-fetch-site"]
    // Browsers send Sec-Fetch-Site only to secure origins, so plain http to a LAN address has
    // none. A cross-origin EventSource or fetch still sends Origin, which must match.
    const trusted =
      (loopback.test(host) ? site === "same-origin" : extraHosts.has(host) && (site === undefined || site === "same-origin")) &&
      (headers.origin === undefined || (URL.canParse(headers.origin) && new URL(headers.origin).host === host))
    if (!trusted) return HttpServerResponse.text("Turns are read only from this app.", { status: 403 })
    return yield* Effect.map(app, HttpServerResponse.setHeaders({ "cache-control": "no-store, no-transform" }))
  }),
).layer

/** GET /api/turns/:id/events: a turn's log as server-sent events, then what follows live.
 * GET /api/events: a `threads` event each time a turn starts or ends, for the thread list, and a
 * `tree` event each time the working tree changes, for the Changes panel. */
export const routes = HttpApiBuilder.layer(api).pipe(
  Layer.provide(handlers),
  Layer.provide(HttpServer.layerServices),
  Layer.provide(sameApp),
)
