import { expect, it } from "@effect/vitest"
import { leftOf } from "./drafts"

it("drops New thread's draft only for the thread that it started", () => {
  const draft = { text: "Build it\n", submitted: "Build it\n" }
  expect(leftOf(draft, { turns: 1, latest: "Build it" })).toBe("")
  // Typed on while the thread started.
  expect(leftOf({ ...draft, text: "Build it\nThen test it" }, { turns: 1, latest: "Build it" })).toBe("Then test it")
  expect(leftOf(draft, { turns: 1, latest: "Something else" })).toBeUndefined()
  expect(leftOf(draft, { turns: 2, latest: "Build it" })).toBeUndefined()
  // Never sent, or refused.
  expect(leftOf({ text: "Build it", submitted: undefined }, { turns: 1, latest: "Build it" })).toBeUndefined()
})
