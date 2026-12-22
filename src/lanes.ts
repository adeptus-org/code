import { Match } from "effect"
import type { CrewView, Lane } from "./threads"
import type { Entry } from "./turn"

// The crew map: when each thread worked and waited, and where that goes in the drawing.

/** When a thread worked, waited and merged, from its log. `now` says what it does since the last
 * entry, if it isn't over. Turns from before logs kept the time are left out. */
export const laneOf = (entries: ReadonlyArray<Entry>, now?: "working" | "waiting"): Lane => {
  const spans: Array<Lane["spans"][number]> = []
  const merges: Array<number> = []
  let began: number | undefined
  let from: number | undefined
  /** Ends what the thread did since `from`. The same thing twice in a row is one span. */
  const until = (to: number, waiting: boolean) => {
    const last = spans.at(-1)
    if (from !== undefined && to > from) {
      if (last?.to === from && last.waiting === waiting) spans[spans.length - 1] = { ...last, to }
      else spans.push({ from, to, waiting })
    }
    from = to
  }
  let waiting = false
  for (const { at, began: start, event } of entries) {
    const time = began === undefined ? undefined : began + at * 1000
    Match.value(event).pipe(
      Match.tag("prompt", () => {
        if (start === undefined) from = undefined
        else until(start, true)
        began = start
        waiting = false
      }),
      Match.tag("waiting", "start", "done", "failed", ({ _tag }) => {
        if (time !== undefined) until(time, waiting)
        waiting = _tag === "waiting"
      }),
      // Between the end of a turn and its merge the thread waits: for the checks, or for a server that
      // was off.
      Match.tag("landed", (landed) => {
        if (time === undefined) return
        until(time, true)
        if (landed.commit) merges.push(time)
      }),
      Match.orElse(() => undefined),
    )
  }
  return { spans: now === undefined || from === undefined ? spans : [...spans, { from, waiting: now === "waiting" }], merges }
}

const minute = 60_000
const steps = [1, 2, 5, 10, 20, 30, 60, 120, 240, 720, 1440].map((count) => count * minute)
/** The drawing's sizes, in px, from the design's board. */
const row = { first: 34, height: 70, below: 42 }
const edge = { left: 20, right: 116 }
const pitch = { least: 110, most: 152.5, plot: 760 }
const bend = 12
/** How far apart two arrows are at least, so that their numbers don't touch. */
const apart = 22

export const laneY = (index: number) => row.first + index * row.height

/** Where the crew's threads, commander first, and its messages go. `midnight` is the start of a day,
 * from which the times under the drawing are counted. */
export const layoutOf = ({ lead, helpers, lanes, messages, now }: Pick<CrewView, "lead" | "helpers" | "lanes" | "messages" | "now">, midnight: (at: number) => number) => {
  const ids = [lead.id, ...helpers.map(({ id }) => id)]
  const [own = { spans: [], merges: [] }, ...others] = ids.map((id): Lane => lanes[id] ?? { spans: [], merges: [] })
  // Work that a helper merges after the commander's last turn still arrives on its lane.
  const last = own.spans.at(-1)
  const latest = Math.max(...others.flatMap(({ merges }) => merges))
  const known = [last?.to !== undefined && latest > last.to ? { ...own, spans: [...own.spans, { from: last.to, to: latest, waiting: true }] } : own, ...others]
  const spans = known.flatMap((lane) => lane.spans)
  if (spans.length === 0) return undefined
  const live = spans.some(({ to }) => to === undefined)
  const first = Math.min(...spans.map(({ from }) => from))
  const end = live ? now : Math.max(...spans.map(({ to = now }) => to))
  // The smallest step that shows the crew in eight or less. A crew of many days gets more.
  const day = midnight(first)
  const startAt = (step: number) => day + Math.floor((first - day) / step) * step
  const step = steps.find((step) => (end - startAt(step)) / step <= 8) ?? steps.at(-1)!
  const start = startAt(step)
  const count = Math.max((end - start) / step, 0.5)
  const sent = messages.flatMap(({ from, to, at }, index) => at === undefined ? [] : [{ number: index + 1, from: ids.indexOf(from), to: ids.indexOf(to), at }])
  const across = Math.max(pitch.least, Math.min(pitch.most, pitch.plot / count), (sent.length + 1) * apart / count)
  const x = (at: number) => edge.left + (Math.min(Math.max(at, start), end) - start) / step * across

  // Messages sent at almost the same time stand side by side, and stay in order.
  const places = sent.map(({ at }) => x(at))
  for (let i = places.length - 2; i >= 0; i--) places[i] = Math.min(places[i]!, places[i + 1]! - apart)
  for (let i = 0; i < places.length; i++) places[i] = Math.max(places[i]!, i ? places[i - 1]! + apart : edge.left + bend)

  return {
    width: x(end) + edge.right,
    height: laneY(ids.length - 1) + row.below,
    now: live ? x(now) : undefined,
    start: first,
    end,
    ticks: Array.from({ length: Math.floor(count) + 1 }, (_, i) => ({ at: start + i * step, x: x(start + i * step) })),
    lanes: known.map((lane, index) => {
      const from = lane.spans[0]?.from
      const last = lane.spans.at(-1)
      return {
        y: laneY(index),
        start: from === undefined ? undefined : x(from),
        // A helper's lane starts past the curve that leaves the commander, and stops before one that returns.
        lines: lane.spans.map(({ from, to = now, waiting }) => {
          const left = x(from) + (index > 0 && from === lane.spans[0]!.from ? bend : 0)
          return { left, right: Math.max(left, x(to) - (lane.merges.includes(to) ? bend : 0)), waiting }
        }),
        merges: lane.merges.map(x),
        end: last === undefined ? undefined : x(last.to ?? now),
        working: last !== undefined && last.to === undefined && !last.waiting,
      }
    }),
    arrows: sent.map(({ number, from, to }, index) => {
      const [top, bottom] = [Math.min(from, to), Math.max(from, to)]
      const away = Math.sign(to - from) * 7
      return { number, x: places[index]!, from: laneY(from) + away, to: laneY(to) - away, middle: laneY(top + Math.floor((bottom - top) / 2)) + row.height / 2 }
    }),
  }
}
