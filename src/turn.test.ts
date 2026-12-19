import { Effect, SubscriptionRef } from "effect"
import { expect, it } from "@effect/vitest"
import { Layer } from "effect"
import { makeTurn, Turn, type TurnEvent } from "./turn"

it.effect("draws a turn from its events", () =>
  Effect.gen(function* () {
    const turn = yield* Turn
    const events: Array<TurnEvent> = [
      { _tag: "start", model: "claude-opus-5-5", session: "s" },
      { _tag: "text-start" },
      { _tag: "text", text: "I'll read " },
      { _tag: "text", text: "the file." },
      { _tag: "tool", id: "a", name: "Read", detail: "src/app.ts" },
      { _tag: "tool", id: "b", name: "Bash", detail: "ls" },
      { _tag: "tool-done", id: "b", ok: false },
      { _tag: "text-start" },
      { _tag: "text", text: "Done." },
    ]
    for (const [index, event] of events.entries()) yield* turn.apply({ at: index, event })

    expect(yield* SubscriptionRef.get(turn.status)).toEqual({ _tag: "Running", model: "claude-opus-5-5" })
    expect(yield* SubscriptionRef.get(turn.reply)).toEqual(["I'll read the file.", "Done."])
    // Only the step that finished changes; the other keeps running.
    expect((yield* SubscriptionRef.get(turn.steps)).map((s) => [s.id, s.state, s.at, s.ended])).toEqual([
      ["a", "running", 4, undefined],
      ["b", "failed", 5, 6],
    ])
    expect(yield* SubscriptionRef.get(turn.model)).toBe("claude-opus-5-5")

    yield* turn.apply({ at: 9, event: { _tag: "failed", reason: "boom" } })
    expect(yield* SubscriptionRef.get(turn.status)).toEqual({ _tag: "Failed", reason: "boom" })
    // A tool still running when the turn fails ends with it instead of spinning forever.
    // It ends when the turn does; the one that had reported back keeps its own end.
    expect((yield* SubscriptionRef.get(turn.steps)).map((s) => [s.state, s.ended])).toEqual([
      ["failed", 9],
      ["failed", 6],
    ])
    expect(yield* SubscriptionRef.get(turn.elapsed)).toBe(9)
  }).pipe(Effect.provide(Layer.effect(Turn, makeTurn(Effect.void)))),
)
