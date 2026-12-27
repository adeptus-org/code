import { Effect, Schema, SubscriptionRef } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { Turn, TurnEvent, unread } from "./turn"
import { panes } from "../testing/threads.fake"

it("leaves out the effort of a prompt logged before turns recorded one", () => {
  const decode = Schema.decodeUnknownSync(TurnEvent)
  expect(decode({ _tag: "prompt", text: "Old", mode: "build", model: "opus" })).toEqual({ _tag: "prompt", text: "Old", mode: "build", model: "opus" })
  expect(decode({ _tag: "prompt", text: "New", mode: "build", model: "claude-opus-5-6", effort: "max" })).toMatchObject({ effort: "max" })
})

it.effect("resumes after a refused reconnect without counting the failure as a log entry", () =>
  Effect.gen(function* () {
    const opened: Source[] = []
    class Source extends EventTarget {
      static readonly CLOSED = 2
      readyState = 1
      onerror?: () => void
      constructor(readonly url: string) { super(); opened.push(this) }
      close() { this.readyState = Source.CLOSED }
      emit(event: TurnEvent) {
        this.dispatchEvent(new MessageEvent(event._tag, { data: JSON.stringify({ at: 0, event }) }))
      }
    }
    yield* Effect.acquireRelease(Effect.sync(() => vi.stubGlobal("EventSource", Source)), () => Effect.sync(() => vi.unstubAllGlobals()))
    const { of, watch } = yield* Turn
    yield* watch("a", 1)
    const turn = of(unread("a"))
    yield* TestClock.adjust(0)
    const first = opened[0]!
    first.emit({ _tag: "prompt", text: "Hello", mode: "plan", model: "default", effort: "medium" })
    // It draws nothing, and still counts as an entry.
    first.emit({ _tag: "spent", tokens: 10 })
    first.emit({ _tag: "text", text: "one" })
    first.close()
    first.onerror!()
    yield* TestClock.adjust("499 millis")
    expect(opened).toHaveLength(1)
    yield* TestClock.adjust("1 milli")
    const resumed = opened[1]!
    expect(resumed.url).toBe("/api/turns/a/events?after=3")
    resumed.emit({ _tag: "text", text: " two" })
    resumed.emit({ _tag: "done", ok: true, ms: 100 })
    yield* TestClock.adjust(0)
    expect(yield* SubscriptionRef.get(turn.reply)).toEqual(["one two"])
    expect(yield* SubscriptionRef.get(turn.status)).toMatchObject({ _tag: "Done" })
    yield* watch("a", 2)
    yield* TestClock.adjust(0)
    expect(opened[2]!.url).toBe("/api/turns/a/events?after=5")
  }).pipe(Effect.provide(panes)),
)

it.effect("reads on where it was when a running turn's stream died without being closed, however often", () =>
  Effect.gen(function* () {
    const opened: Source[] = []
    class Source extends EventTarget {
      static readonly CLOSED = 2
      readyState = 1
      constructor(readonly url: string) { super(); opened.push(this) }
      close() { this.readyState = Source.CLOSED }
      emit(event: TurnEvent) {
        this.dispatchEvent(new MessageEvent(event._tag, { data: JSON.stringify({ at: 0, event }) }))
      }
    }
    yield* Effect.acquireRelease(Effect.sync(() => vi.stubGlobal("EventSource", Source)), () => Effect.sync(() => vi.unstubAllGlobals()))
    const { of, watch } = yield* Turn
    yield* watch("a", 1)
    const turn = of(unread("a"))
    yield* TestClock.adjust(0)
    opened[0]!.emit({ _tag: "prompt", text: "Hello", mode: "plan", model: "default", effort: "medium" })
    const words = ["one", " two", " three", " four", " five", " six", " seven", " eight"]
    for (const [index, text] of words.entries()) {
      const source = opened[index]!
      expect(source.url).toBe("/api/turns/a/events" + (index === 0 ? "" : "?after=" + (index + 1)))
      source.dispatchEvent(new MessageEvent("alive", { data: "yes" }))
      source.emit({ _tag: "text", text })
      yield* TestClock.adjust("34 seconds")
      expect(opened).toHaveLength(index + 1)
      yield* TestClock.adjust("2 seconds")
      expect(opened).toHaveLength(index + 2)
      // Nothing of the old connection counts any more.
      source.emit({ _tag: "text", text: "again" })
    }
    opened.at(-1)!.emit({ _tag: "done", ok: true, ms: 100 })
    yield* TestClock.adjust(0)
    expect(yield* SubscriptionRef.get(turn.reply)).toEqual([words.join("")])
    expect(yield* SubscriptionRef.get(turn.status)).toMatchObject({ _tag: "Done" })
    yield* TestClock.adjust("5 minutes")
    expect(opened).toHaveLength(words.length + 1)
  }).pipe(Effect.provide(panes)),
)

it.effect("moves only short inter-tool narration into the next step", () =>
  Effect.gen(function* () {
    const turn = (yield* Turn).of(unread("a"))
    const events: TurnEvent[] = []
    for (const [id, text] of ["Intro", "Look here", "x".repeat(80), "Final"].entries()) {
      events.push({ _tag: "text-start" }, { _tag: "text", text })
      if (id < 3) events.push({ _tag: "tool", id: String(id), name: "Read", detail: "file", input: "{}" })
    }
    for (const event of events) yield* turn.apply({ at: 0, event })
    expect((yield* SubscriptionRef.get(turn.steps)).map(s => s.caption)).toEqual([undefined, "Look here", undefined])
    expect(yield* SubscriptionRef.get(turn.reply)).toEqual(["Intro", "x".repeat(80), "Final"])
  }).pipe(Effect.provide(panes)),
)

it.effect("keeps the first words after a message that the agent read in the middle of its turn", () =>
  Effect.gen(function* () {
    const turn = (yield* Turn).of(unread("a"))
    const tool = (id: string): TurnEvent => ({ _tag: "tool", id, name: "Read", detail: "file", input: "{}" })
    const says = (text: string): ReadonlyArray<TurnEvent> => [{ _tag: "text-start" }, { _tag: "text", text }]
    for (const event of [tool("0"), ...says("Before"), { _tag: "read", id: "m", text: "Mind the tests" } as const, ...says("I will"), tool("1"), ...says("Look here"), tool("2")])
      yield* turn.apply({ at: 0, event })
    expect(yield* SubscriptionRef.get(turn.reply)).toEqual(["Before", "I will"])
    expect((yield* SubscriptionRef.get(turn.steps)).map(({ caption }) => caption)).toEqual([undefined, "I will", "Look here"])
    expect(yield* SubscriptionRef.get(turn.said)).toMatchObject([{ text: "Mind the tests", steps: 1, parts: 1 }])
  }).pipe(Effect.provide(panes)),
)

it.effect("displays only the increase in Claude cost for the resumed session", () =>
  Effect.gen(function* () {
    const turn = (yield* Turn).of(unread("a"))
    for (const [session, cost, expected] of [["a", 0.28, 0.28], ["b", 0.09, 0.09], ["a", 0.29, 0.01]] as const) {
      yield* turn.apply({ at: 0, event: { _tag: "prompt", text: "Hi", mode: "plan", model: "opus", effort: "medium" } })
      yield* turn.apply({ at: 1, event: { _tag: "start", provider: "claude", session, model: "opus" } })
      yield* turn.apply({ at: 2, event: { _tag: "done", ok: true, ms: 2000, cost } })
      const status = yield* SubscriptionRef.get(turn.status)
      expect(status._tag === "Done" && status.cost).toBeCloseTo(expected)
    }
  }).pipe(Effect.provide(panes)),
)

it.effect("draws a turn from its events", () =>
  Effect.gen(function* () {
    const turn = (yield* Turn).of(unread("a"))
    const events: Array<TurnEvent> = [
      { _tag: "prompt", text: "Read it", mode: "build", model: "sonnet", effort: "high" },
      { _tag: "start", provider: "claude", model: "claude-opus-5-5", session: "s" },
      { _tag: "text-start" },
      { _tag: "text", text: "I'll read " },
      { _tag: "text", text: "the file." },
      { _tag: "tool", id: "a", name: "Read", detail: "src/app.ts", input: "{}" },
      { _tag: "tool", id: "b", name: "Bash", detail: "ls", input: '{ "command": "ls" }' },
      { _tag: "tool-done", id: "b", ok: false, output: "ls: denied" },
      { _tag: "text-start" },
      { _tag: "text", text: "Done." },
    ]
    for (const [index, event] of events.entries()) yield* turn.apply({ at: index, event })

    expect(yield* SubscriptionRef.get(turn.status)).toEqual({ _tag: "Running", model: "claude-opus-5-5" })
    expect(yield* SubscriptionRef.get(turn.reply)).toEqual(["I'll read the file.", "Done."])
    // Only the step that finished changes; the other keeps running.
    expect((yield* SubscriptionRef.get(turn.steps)).map((s) => [s.id, s.state, s.at, s.ended])).toEqual([
      ["a", "running", 5, undefined],
      ["b", "failed", 6, 7],
    ])
    // A step says that it was answered. Its texts are read only for the inspector.
    expect((yield* SubscriptionRef.get(turn.steps)).map((s) => [s.label, s.answered])).toEqual([["src/app.ts", undefined], ["ls", {}]])
    expect(JSON.stringify(yield* SubscriptionRef.get(turn.steps))).not.toContain("denied")
    expect(yield* SubscriptionRef.get(turn.model)).toBe("claude-opus-5-5")

    yield* turn.apply({ at: 10, event: { _tag: "failed", reason: "boom" } })
    expect(yield* SubscriptionRef.get(turn.status)).toEqual({ _tag: "Failed", reason: "boom" })
    // A tool still running when the turn fails ends with it instead of spinning forever.
    // It ends when the turn does; the one that had reported back keeps its own end.
    expect((yield* SubscriptionRef.get(turn.steps)).map((s) => [s.state, s.ended])).toEqual([
      ["failed", 10],
      ["failed", 7],
    ])
    expect(yield* SubscriptionRef.get(turn.elapsed)).toBe(10)

    // A follow-up keeps the ended turn as it was and starts the newest one empty.
    yield* turn.apply({ at: 0, event: { _tag: "prompt", text: "And the tests?", mode: "plan", model: "default", effort: "low" } })
    const [first, ...more] = yield* SubscriptionRef.get(turn.history)
    expect(more).toEqual([])
    expect(yield* SubscriptionRef.get(turn.effort)).toBe("low")
    expect(first).toMatchObject({ asked: { _tag: "Words", text: "Read it" }, mode: "build", effort: "high", status: { _tag: "Failed", reason: "boom" }, reply: ["I'll read the file.", "Done."], elapsed: 10 })
    expect(first!.steps).toHaveLength(2)
    expect(yield* SubscriptionRef.get(turn.prompt)).toBe("And the tests?")
    expect(yield* SubscriptionRef.get(turn.mode)).toBe("plan")
    expect(yield* SubscriptionRef.get(turn.reply)).toEqual([])
    expect(yield* SubscriptionRef.get(turn.steps)).toEqual([])
    expect(yield* SubscriptionRef.get(turn.status)).toEqual({ _tag: "Connecting" })
  }).pipe(Effect.provide(panes)),
)
