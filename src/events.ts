import { Match } from "effect"
import { heldReason } from "./groups"
import { briefOf, comparable } from "./health"
import { lastSentence } from "./markdown"
import { readPrompt } from "./prompt"
import type { CrewEvent } from "./threads"
import type { Entry } from "./turn"

// A crew's history: what happened in it, from its threads' logs, and the lines drawn beside that.

/** How far apart helpers can start and still share a row, in milliseconds. */
const together = 60_000

/** What happened in a crew, oldest first. `members` has the commander first. What logs from before
 * turns kept their time tell is left out. */
export const eventsOf = (members: ReadonlyArray<{ readonly id: string; readonly entries: ReadonlyArray<Entry> }>): ReadonlyArray<CrewEvent> => {
  const lead = members[0]?.id
  const ids = new Set(members.map(({ id }) => id))
  const read = members.map((member) => ({ ...member, prompts: member.entries.flatMap(({ event }) => event._tag === "prompt" ? [readPrompt(event)] : []) }))
  // The turns that wrote to another thread of the crew. That message says more than that they ended.
  const wrote = new Set(read.flatMap(({ prompts }) => prompts.flatMap((asked) => asked._tag === "Notes" ? asked.notes.map(({ thread, turn }) => `${thread} ${turn}`) : [])))
  /** The messages that reached a thread, each by its sender, its time and that thread. */
  const readBy = new Set(read.flatMap(({ id, prompts }) => prompts.flatMap((asked) => asked._tag === "Notes" ? asked.notes.map(({ thread, at }) => `${thread} ${at} ${id}`) : [])))
  const events = read.flatMap(({ id, entries, prompts }) => {
    const found: Array<CrewEvent> = []
    let turn = 0
    let began: number | undefined
    /** Whether the server merges what this turn did, which `landed` then tells. */
    let lands = false
    let asking = false
    /** Whether its turn asked another thread something. It goes on once that answers. */
    let waiting = false
    let text = ""
    /** Whether it did something since it last wrote to another thread. */
    let acted = false
    /** The answers it offered with its last question. */
    let offered: ReadonlyArray<string> = []
    /** Its last work came to nothing, so what the commander writes next sends it back. */
    let fell = false
    let again = false
    /** Whether someone stopped this turn, which says all of its end. */
    let halted = false
    const add = (at: number, event: Omit<CrewEvent, "at" | "open"> & { readonly open?: CrewEvent["open"] }) => {
      if (began !== undefined) found.push({ open: { thread: id, turn }, ...event, at: began + at * 1000 })
    }
    const ended = (at: number) => ({ by: id, to: [], took: at * 1000, ...(again && { more: true }) })
    const finish = (at: number) => {
      fell = false
      if (id !== lead && !halted && !asking && !waiting && (acted || !wrote.has(`${id} ${turn}`))) add(at, { kind: "finished", ...ended(at), text: lastSentence(text) })
    }
    for (const { at, began: start, event } of entries) Match.value(event).pipe(
      Match.tag("prompt", (prompt) => {
        began = start
        again = fell
        lands = prompt.worktree === true && prompt.mode === "build" && !briefOf(entries)?.testsOnly
        text = ""
        acted = false
        halted = false
        const asked = prompts[turn++]!
        Match.value(asked).pipe(
          Match.tag("Decision", ({ command, approved, text }) => add(0, { kind: approved ? "approved" : "refused", to: [id], text: approved || text === "" || offered.includes(text) ? command : text.slice(0, 400) })),
          // A helper's first message is its job, which its start already says.
          Match.tag("Words", ({ text, about }) => turn === 1 && id !== lead ? undefined
            : add(0, { kind: asking ? "answered" : "asked", to: [about ?? id], text: text.slice(0, 400) })),
          Match.tag("Notes", ({ notes }) => {
            if (turn === 1 && id !== lead) return
            for (const { thread, at = start, text, yours, asks, answers, missed } of notes)
              if (thread !== undefined && at !== undefined && ids.has(thread))
                found.push({ kind: yours ? "passed" : asks ? "question" : missed ? "missed" : answers !== undefined ? "reply" : fell && thread === lead ? "back" : "wrote", by: thread, to: [id], at, open: { thread: id, turn }, text: text.slice(0, 400) })
          }),
          Match.orElse(() => undefined),
        )
        asking = false
        waiting = false
      }),
      Match.tag("asked", ({ thread, at, text }) => {
        waiting = true
        // A busy thread reads it later, and then its own log tells of it.
        if (ids.has(thread) && !readBy.has(`${id} ${at} ${thread}`)) found.push({ kind: "question", by: id, to: [thread], at, open: { thread: id, turn }, text: text?.slice(0, 400) })
      }),
      Match.tag("child", ({ thread }) => ids.has(thread) ? add(at, { kind: "started", by: id, to: [thread] }) : undefined),
      Match.tag("text-start", () => { text = "" }),
      Match.tag("text", (part) => { text += part.text }),
      Match.tag("tool", ({ name }) => { acted = !name.endsWith("send_message") }),
      Match.tag("ask", ({ question, command, others }) => {
        asking = true
        offered = others
        add(at, { kind: command === undefined ? "asks" : "wants", ...ended(at), text: command ?? question })
      }),
      Match.tag("done", ({ ok }) => {
        if (!ok) add(at, { kind: "failed", ...ended(at) })
        else if (!lands) finish(at)
        fell ||= !ok
      }),
      Match.tag("failed", ({ reason }) => {
        fell = true
        if (halted) return
        add(at, reason.startsWith("Stopped") ? { kind: "stopped", ...ended(at) } : { kind: "failed", ...ended(at), text: reason })
      }),
      Match.tag("halted", ({ by }) => {
        if (halted) return
        halted = true
        fell = true
        add(at, { kind: "stopped", ...ended(at), text: by === "commander" ? "by the commander" : "by you" })
      }),
      Match.tag("landed", ({ ok, commit, reason = "" }) => {
        // A log that doesn't say the turn worked on its own branch had its end read as the end of the work.
        if (found.at(-1)?.kind === "finished" && found.at(-1)?.open.turn === turn) found.pop()
        if (ok && commit === undefined) return finish(at)
        if (halted && !ok) return
        fell = !ok
        if (ok) return add(at, { kind: "merged", ...ended(at), commit })
        const { why, line = "" } = heldReason(reason)
        // The same failure again takes the place of the one before.
        const last = found.findLastIndex(({ kind }) => kind === "held" || kind === "merged")
        const same = found[last]?.kind === "held" && found[last].text === why && found[last].error === comparable(line) ? found.splice(last, 1)[0] : undefined
        add(at, { kind: "held", ...ended(at), text: why, error: comparable(line), times: (same?.times ?? 0) + 1 })
      }),
      Match.orElse(() => undefined),
    )
    return found
  }).sort((a, b) => a.at - b.at)
  return events.reduce<Array<CrewEvent>>((rows, event) => {
    const last = rows.at(-1)
    if (event.kind === "started" && last?.kind === "started" && last.open.turn === event.open.turn && event.at - last.at < together)
      rows[rows.length - 1] = { ...last, to: [...last.to, ...event.to] }
    else rows.push(event)
    return rows
  }, [])
}

type Line = "solid" | "dotted"
/** What one column of the drawing has in one row. The drawing goes up with time. */
export interface Cell {
  /** The thread whose line it is. */
  readonly thread: string
  readonly column: number
  /** The line above and below the row's middle. */
  readonly up?: Line | undefined
  readonly down?: Line | undefined
  /** Whether the line leaves the commander's here, or returns to it. */
  readonly bend?: "leaves" | "returns" | undefined
  readonly dot?: "event" | "fault" | "waits" | "live" | undefined
}
export interface Row {
  readonly cells: ReadonlyArray<Cell>
  /** The column that a message from the commander goes to. */
  readonly arrow?: number | undefined
}

interface Span {
  readonly thread: string
  readonly from: number
  readonly leaves: boolean
  to: number
  returns: boolean
  readonly dots: Map<number, NonNullable<Cell["dot"]>>
}

/** Whether the helper waits below row `below`. That its work wasn't merged doesn't end the wait. */
const waits = ({ dots }: Span, below: number) => [...dots].findLast(([at, dot]) => at < below && dot !== "fault")?.[1] === "waits"

const ends = (kind: CrewEvent["kind"]) => kind === "merged" || kind === "finished"

/** The lines beside `events`, a row for each and then for each thread of `live`, which
 * works or waits now.
 * `open` are the helpers that aren't over: their lines go on to the top. */
export const railOf = (events: ReadonlyArray<CrewEvent>, lead: string, live: ReadonlyArray<{ readonly id: string; readonly waits: boolean }>, open: ReadonlySet<string>): { readonly rows: ReadonlyArray<Row>; readonly columns: number } => {
  const count = events.length + live.length
  const spans: Array<Span> = []
  const now = new Map<string, Span>()
  const own: Span = { thread: lead, from: 0, to: count - 1, leaves: false, returns: false, dots: new Map() }
  const spanOf = (thread: string, row: number, leaves: boolean) => {
    const known = now.get(thread)
    if (known) return known
    const span: Span = { thread, from: row, to: row, leaves, returns: false, dots: new Map() }
    now.set(thread, span)
    spans.push(span)
    return span
  }
  const arrows = new Map<number, Span>()
  /** Helpers whose line ended without a merge. Only a merge that couldn't be cut short comes after that. */
  const stopped = new Set<string>()
  events.forEach(({ kind, by, to }, row) => {
    const mark = Match.value(kind).pipe(
      Match.whenOr("held", "failed", () => "fault" as const),
      Match.whenOr("asks", "wants", "question", () => "waits" as const),
      Match.orElse(() => "event" as const),
    )
    // What the person writes shows on the line of the thread that gets it.
    const at = by ?? to[0]!
    const helpers = to.filter((thread) => thread !== lead)
    if (at === lead) own.dots.set(row, mark)
    else {
      const span = spanOf(at, row, false)
      span.to = row
      if (kind === "stopped") stopped.add(at)
      // A command can wait for the person after the work of its turn is in, and then the line goes on.
      if (ends(kind) && waits(span, row)) own.dots.set(row, "event")
      else if (ends(kind)) {
        span.returns = true
        own.dots.set(row, "event")
        now.delete(at)
      } else span.dots.set(row, mark)
    }
    if (by !== undefined) for (const thread of helpers) {
      if (by === lead && stopped.delete(thread)) now.delete(thread)
      const known = now.has(thread)
      // A message from another helper doesn't take up work that is over. What comes of it does.
      if (!known && by !== lead) continue
      const span = spanOf(thread, row, by === lead)
      span.to = row
      // The answer, or that none comes, ends the wait of the one that asked.
      if (kind === "reply" || kind === "missed") span.dots.set(row, "event")
      if (known && by === lead) arrows.set(row, span)
    }
  })
  live.forEach((thread, index) => spanOf(thread.id, events.length + index, false).dots.set(events.length + index, thread.waits ? "waits" : "live"))
  for (const [thread, span] of now) if (open.has(thread)) span.to = count - 1

  // A line takes the first column that is free again.
  const taken: Array<number> = []
  const placed = [{ span: own, column: 0 }, ...[...spans].sort((a, b) => a.from - b.from).map((span) => {
    const free = taken.findIndex((to) => to < span.from)
    const column = free < 0 ? taken.length : free
    taken[column] = span.to
    return { span, column: column + 1 }
  })]
  const rows = Array.from({ length: count }, (_, row): Row => {
    const arrow = arrows.get(row)
    return {
      cells: placed.flatMap(({ span, column }): ReadonlyArray<Cell> => {
        const { thread, from, to, leaves, returns, dots } = span
        if (row < from || row > to) return []
        const line = (below: number): Line => waits(span, below) ? "dotted" : "solid"
        const top = to === count - 1 && (thread === lead ? open.size > 0 : open.has(thread) && now.get(thread) === span) && dots.get(row) !== "live"
        return [{
          thread, column, dot: dots.get(row),
          up: row < to || top ? line(row + 1) : undefined,
          down: row > from ? line(row) : undefined,
          bend: row === from && leaves ? "leaves" : row === to && returns && row > from ? "returns" : undefined,
        }]
      }),
      arrow: arrow && placed.find(({ span }) => span === arrow)?.column,
    }
  })
  return { rows, columns: taken.length + 1 }
}
