import { Effect, SubscriptionRef } from "effect"
import { expect, it } from "@effect/vitest"
import { Turn, type TurnEvent } from "./turn"

it.effect("moves only short inter-tool narration into the next step", () =>
  Effect.gen(function* () {
    const turn = yield* Turn
    const events: TurnEvent[] = []
    for (const [id, text] of ["Intro", "Look here", "x".repeat(80), "Final"].entries()) {
      events.push({ _tag: "text-start" }, { _tag: "text", text })
      if (id < 3) events.push({ _tag: "tool", id: String(id), name: "Read", detail: "file", input: "{}" })
    }
    for (const event of events) yield* turn.apply({ at: 0, event })
    expect((yield* SubscriptionRef.get(turn.steps)).map(s => s.caption)).toEqual([undefined, "Look here", undefined])
    expect(yield* SubscriptionRef.get(turn.reply)).toEqual(["Intro", "x".repeat(80), "Final"])
  }).pipe(Effect.provide(Turn.layer)),
)

it.effect("displays only the increase in Claude cost for the resumed session", () =>
  Effect.gen(function* () {
    const turn = yield* Turn
    for (const [session, cost, expected] of [["a", 0.28, 0.28], ["b", 0.09, 0.09], ["a", 0.29, 0.01]] as const) {
      yield* turn.apply({ at: 0, event: { _tag: "prompt", text: "Hi", mode: "plan", model: "opus" } })
      yield* turn.apply({ at: 1, event: { _tag: "start", provider: "claude", session, model: "opus" } })
      yield* turn.apply({ at: 2, event: { _tag: "done", ok: true, ms: 2000, cost } })
      const status = yield* SubscriptionRef.get(turn.status)
      expect(status._tag === "Done" && status.cost).toBeCloseTo(expected)
    }
  }).pipe(Effect.provide(Turn.layer)),
)

it.effect("draws a turn from its events", () =>
  Effect.gen(function* () {
    const turn = yield* Turn
    const events: Array<TurnEvent> = [
      { _tag: "prompt", text: "Read it", mode: "build", model: "sonnet" },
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
    // A step keeps its input, and once it reports back, its result, for the inspector.
    expect((yield* SubscriptionRef.get(turn.steps)).map((s) => [s.input, s.output])).toEqual([
      ["{}", undefined],
      ['{ "command": "ls" }', "ls: denied"],
    ])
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
    yield* turn.apply({ at: 0, event: { _tag: "prompt", text: "And the tests?", mode: "plan", model: "default" } })
    const [first, ...more] = yield* SubscriptionRef.get(turn.history)
    expect(more).toEqual([])
    expect(first).toMatchObject({ prompt: "Read it", mode: "build", status: { _tag: "Failed", reason: "boom" }, reply: ["I'll read the file.", "Done."], elapsed: 10 })
    expect(first!.steps).toHaveLength(2)
    expect(yield* SubscriptionRef.get(turn.prompt)).toBe("And the tests?")
    expect(yield* SubscriptionRef.get(turn.mode)).toBe("plan")
    expect(yield* SubscriptionRef.get(turn.reply)).toEqual([])
    expect(yield* SubscriptionRef.get(turn.steps)).toEqual([])
    expect(yield* SubscriptionRef.get(turn.status)).toEqual({ _tag: "Connecting" })
  }).pipe(Effect.provide(Turn.layer)),
)
