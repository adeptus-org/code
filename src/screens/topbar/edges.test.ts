import { expect, it } from "@effect/vitest"
import { edgesOf } from "./edges"

it("counts the tabs past each edge of the strip whose sign can't be seen, and finds the nearest", () => {
  const sign = (id: string, left: number) => ({ id, left, right: left + 24 })
  const signs = [sign("a", -300), sign("b", 20), sign("c", 500), sign("d", 960), sign("e", 1400)]
  const strip = { left: 0, right: 1000 }
  expect(edgesOf({ ...strip, before: 400, after: 600 }, signs)).toEqual({ left: { more: true, needs: 2, nearest: "b" }, right: { more: true, needs: 2, nearest: "d" } })
  // Nothing fades at an end of the strip, so a sign there is in sight. Less than a pixel is only rounding.
  expect(edgesOf({ ...strip, before: 0.5, after: 0.5 }, signs.slice(1, 4))).toEqual({ left: { more: false, needs: 0, nearest: undefined }, right: { more: false, needs: 0, nearest: undefined } })
  // Beside the button of an edge, a sign can still be read.
  expect(edgesOf({ ...strip, before: 400, after: 600 }, [sign("f", 54), sign("g", 922)])).toMatchObject({ left: { needs: 0 }, right: { needs: 0 } })
  expect(edgesOf({ ...strip, before: 400, after: 600 }, [])).toMatchObject({ left: { more: true, needs: 0 }, right: { more: true, needs: 0 } })
})
