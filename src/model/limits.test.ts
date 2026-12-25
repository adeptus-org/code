import { expect, it } from "@effect/vitest"
import { backNote, limitFor, planOut, whenBack, withBack, withLimit, withoutLimit } from "./limits"
import type { Limit } from "./threads"

const at = (day: number, hours: number, minutes: number, seconds = 0) => new Date(2026, 11, day, hours, minutes, seconds).getTime()
const now = at(24, 14, 0)

it("says when a plan is back, with the day when that isn't today", () => {
  expect(whenBack({ until: at(24, 16, 40) }, now)).toBe("back at 16:40")
  // Never too early.
  expect(whenBack({ until: at(24, 16, 39, 5) }, now)).toBe("back at 16:40")
  expect(whenBack({ until: at(25, 0, 5) }, now)).toBe("back tomorrow at 00:05")
  expect(whenBack({ until: at(27, 9, 0) }, now)).toBe("back on 27 Dec at 09:00")
  expect(backNote({}, now)).toBe("plan ran out")
  expect(withBack("Your Claude plan ran out.", { until: at(24, 16, 40) }, now)).toBe("Your Claude plan ran out, back at 16:40.")
  expect(withBack("Your Claude plan ran out.", {}, now)).toBe("Your Claude plan ran out.")
  expect(withBack("Your Claude plan ran out.", { until: now }, now)).toBe("Your Claude plan ran out. It is back now.")
  expect(planOut({ provider: "claude", models: ["claude-opus-5-6"] })).toBe("Claude plan ran out of Opus")
})

it("holds the models of a plan until its time, or until a turn that began later works", () => {
  const plan: Limit = { provider: "claude", since: now, until: at(24, 16, 40) }
  const opus: Limit = { provider: "claude", models: ["claude-opus-5-6"], since: now, until: at(27, 9, 0) }
  const limits = withLimit([plan], opus)
  // The one that lasts longer.
  expect(limitFor("default", limits, now)).toBe(opus)
  expect(limitFor("sonnet", limits, now)).toBe(plan)
  expect(limitFor("gpt-6.2-sol", limits, now)).toBeUndefined()
  expect(limitFor("sonnet", limits, at(24, 16, 40))).toBeUndefined()
  expect(limitFor("sonnet", [{ provider: "claude", since: now }], at(30, 0, 0))).toBeDefined()
  expect(withLimit(limits, { ...plan, until: at(25, 1, 0) })).toHaveLength(2)
  // What works on Sonnet says nothing of Opus, and nothing when it began before.
  expect(withoutLimit(limits, "sonnet", now)).toEqual([opus])
  expect(withoutLimit(limits, "sonnet", now - 1)).toEqual(limits)
  expect(withoutLimit(limits, "opus", now)).toEqual([])
})
