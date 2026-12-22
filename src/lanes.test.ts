import { expect, it } from "@effect/vitest"
import { laneOf, layoutOf } from "./lanes"
import type { CrewView, Lane } from "./threads"
import type { Entry, TurnEvent } from "./turn"

const minute = 60_000
const prompt = (began: number | undefined): Entry =>
  ({ at: 0, ...(began !== undefined && { began }), event: { _tag: "prompt", text: "", mode: "build", model: "default", effort: "medium" } })
const at = (seconds: number, event: TurnEvent): Entry => ({ at: seconds, event })
const start: TurnEvent = { _tag: "start", provider: "claude", model: "m", session: "s" }
const done: TurnEvent = { _tag: "done", ok: true, ms: 1 }

it("reads when a thread worked, waited and merged from its log", () => {
  const log = [
    prompt(1000), at(1, start), at(10, { _tag: "waiting", tasks: 1 }), at(30, start), at(40, done),
    // A rename has no time of its own, and the thread waits for the checks after a turn.
    at(0, { _tag: "title", text: "New name" }), at(50, { _tag: "landed", ok: true, commit: "abc" }),
    prompt(100_000), at(5, { _tag: "failed", reason: "No." }), at(6, { _tag: "landed", ok: true }),
  ]
  const past = [
    { from: 1000, to: 11_000, waiting: false }, { from: 11_000, to: 31_000, waiting: true }, { from: 31_000, to: 41_000, waiting: false },
    { from: 41_000, to: 100_000, waiting: true }, { from: 100_000, to: 105_000, waiting: false }, { from: 105_000, to: 106_000, waiting: true },
  ]
  expect(laneOf(log)).toEqual({ spans: past, merges: [51_000] })
  expect(laneOf(log, "waiting").spans).toEqual([...past, { from: 106_000, waiting: true }])
  // Logs from before turns kept their time.
  expect(laneOf([prompt(undefined), at(1, start), at(4, done)], "working")).toEqual({ spans: [], merges: [] })
})

/** A crew that began `from` minutes after midnight. Only what the layout reads is filled in. */
const crew = (now: number, lanes: ReadonlyArray<Lane>, sent: ReadonlyArray<readonly [from: number, to: number, at: number]> = []) => {
  const threads = lanes.map((_, index) => ({ id: String(index) }))
  return {
    now: now * minute, lead: threads[0], helpers: threads.slice(1), lanes: Object.fromEntries(lanes.map((lane, index) => [index, lane])),
    messages: sent.map(([from, to, at]) => ({ from: String(from), to: String(to), at: at * minute, turn: 1, text: "" })),
  } as unknown as CrewView
}
const span = (from: number, to?: number, waiting = false) => ({ from: from * minute, ...(to !== undefined && { to: to * minute }), waiting })
const layout = (view: CrewView) => layoutOf(view, () => 0)!

it("draws a crew against the clock, with a line for now only while someone goes on", () => {
  const live = layout(crew(26, [{ spans: [span(2)], merges: [] }, { spans: [span(5, 16)], merges: [16 * minute] }]))
  const each = live.ticks[1]!.x - live.ticks[0]!.x
  expect(live.ticks.map(({ at }) => at / minute)).toEqual([0, 5, 10, 15, 20, 25])
  expect(live.now).toBeCloseTo(live.ticks[5]!.x + each / 5)
  const [lead, helper] = live.lanes
  expect([lead!.start, lead!.end, lead!.working]).toEqual([live.ticks[0]!.x + each * 0.4, live.now, true])
  // The helper's lane leaves room for the curves that leave the commander and return to it.
  expect(helper!.lines).toEqual([{ left: live.ticks[1]!.x + 12, right: helper!.merges[0]! - 12, waiting: false }])
  expect(helper!.working).toBe(false)

  const over = layout(crew(9000, [{ spans: [span(2, 9)], merges: [] }]))
  expect([over.now, over.end]).toEqual([undefined, 9 * minute])
  // A merge after the commander's last turn still ends on its lane.
  const late = layout(crew(60, [{ spans: [span(2, 9)], merges: [] }, { spans: [span(3, 20)], merges: [20 * minute] }]))
  expect(late.lanes[0]!.end).toBe(late.lanes[1]!.merges[0])
  expect(late.lanes[0]!.lines.at(-1)).toMatchObject({ right: late.lanes[1]!.merges[0], waiting: true })
  // Days fit in the same width as minutes.
  expect(layout(crew(6 * 1440, [{ spans: [span(0)], merges: [] }])).width).toBeLessThan(1100)
  expect(layoutOf(crew(5, [{ spans: [], merges: [] }]), () => 0)).toBeUndefined()
})

it("keeps the arrows of messages apart, in order and between two lanes", () => {
  const lanes = Array.from({ length: 5 }, () => ({ spans: [span(0)], merges: [] }))
  const { arrows, lanes: rows, width } = layout(crew(20, lanes, [[3, 1, 19.9], [1, 3, 19.95], [4, 0, 20]]))
  expect(arrows.map(({ number }) => number)).toEqual([1, 2, 3])
  expect(arrows[1]!.x - arrows[0]!.x).toBeGreaterThanOrEqual(22)
  expect(arrows[2]!.x - arrows[1]!.x).toBeGreaterThanOrEqual(22)
  expect(arrows[0]!.from).toBeGreaterThan(arrows[0]!.to)
  expect(arrows[1]!.from).toBeLessThan(arrows[1]!.to)
  for (const { middle } of arrows) expect(rows.every(({ y }) => Math.abs(y - middle) > 9)).toBe(true)
  // Many at once make the map wider, not unreadable.
  const many = layout(crew(20, lanes, Array.from({ length: 80 }, () => [1, 0, 0] as const)))
  expect(Math.max(...many.arrows.map(({ x }) => x))).toBeLessThan(many.width)
  expect(many.width).toBeGreaterThan(width)
})
