import { Match } from "effect"
import { onlyReads } from "./crew"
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
    /** When it had its turn in the line, in seconds since the turn's start. Waiting isn't work. */
    let opened = 0
    const branched = entries.some(({ event }) => event._tag === "prompt" && event.conversation !== undefined)
    /** Whether the server merges what this turn did, which `landed` then tells. */
    let lands = false
    let asking = false
    /** Whether that is a command to approve. */
    let holds = false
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
    const ended = (at: number) => ({ by: id, to: [], took: (at - opened) * 1000, ...(again && { more: true }) })
    const finish = (at: number) => {
      fell = false
      if (id !== lead && !halted && !asking && !waiting && (acted || !wrote.has(`${id} ${turn}`))) add(at, { kind: "finished", ...ended(at), text: lastSentence(text) })
    }
    for (const [index, { at, began: start, event }] of entries.entries()) Match.value(event).pipe(
      Match.tag("prompt", (prompt) => {
        began = start
        opened = 0
        again = fell
        lands = (prompt.worktree === true || prompt.lined === true) && prompt.mode === "build" && !onlyReads(briefOf(entries))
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
      Match.tag("read", ({ text, about }) => {
        const answers = asking && !holds && about === undefined
        add(at, { kind: answers ? "answered" : "asked", to: [about ?? id], text: text.slice(0, 400) })
        if (answers) asking = false
      }),
      Match.tag("heard", ({ from: { thread, at, text, yours } }) => {
        if (ids.has(thread)) found.push({ kind: yours ? "passed" : "wrote", by: thread, to: [id], at, open: { thread: id, turn }, text: text.slice(0, 400) })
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
        holds = command !== undefined
        offered = others
        add(at, { kind: command === undefined ? "asks" : "wants", ...ended(at), text: command ?? question })
      }),
      Match.tag("unasked", () => {
        asking = false
        found.splice(found.findLastIndex(({ kind }) => kind === "asks"), 1)
      }),
      Match.tag("done", ({ ok }) => {
        if (!ok) add(at, { kind: "failed", ...ended(at) })
        else if (!lands) finish(at)
        fell ||= !ok
      }),
      Match.tag("failed", ({ reason }) => {
        // Cut off by a restart, it goes on in its next turn.
        const next = entries.slice(index).find(({ event }) => event._tag === "prompt")?.event
        if (next?._tag === "prompt" && next.resumes?.restart) return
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
        // In a conversation with a branch of its own, only the person merges into the main branch.
        if (ok) return add(at, branched ? { kind: "finished", ...ended(at), text: lastSentence(text) } : { kind: "merged", ...ended(at), commit })
        const { why, line = "" } = heldReason(reason)
        // The same failure again takes the place of the one before.
        const last = found.findLastIndex(({ kind }) => kind === "held" || kind === "merged")
        const same = found[last]?.kind === "held" && found[last].text === why && found[last].error === comparable(line) ? found.splice(last, 1)[0] : undefined
        add(at, { kind: "held", ...ended(at), text: why, error: comparable(line), times: (same?.times ?? 0) + 1 })
      }),
      Match.tag("begun", () => { opened = at }),
      Match.tag("aside", ({ commit }) => {
        fell = true
        add(at, { kind: "aside", by: lead, to: [id], commit: commit?.slice(0, 7) })
      }),
      Match.tag("merge", ({ state, commit }) => state === "done" ? add(at, { kind: "merged", by: id, to: [], commit: commit?.slice(0, 7) }) : undefined),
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

/** How a stretch of a line is drawn. It is the state of the work then, never whose it is:
 * - `works`: it works now
 * - `waited`: up to where the wait of now began, and `waits` from there on
 * - `fault`: its work came to nothing, until someone takes it up again
 * - `ended`: over
 * - `lead`: the commander's own line */
export type Line = "works" | "waited" | "waits" | "fault" | "ended" | "lead"
/** What stands on a line in a row. A `point` is something that happened. The others say how a stretch ended. */
export type Mark = "point" | "works" | "waits" | "fault" | "done" | "stopped"
/** What one column of the drawing has in one row. The drawing goes up with time. */
export interface Cell {
  /** The thread whose line it is. */
  readonly thread: string
  readonly column: number
  /** The line above and below the row's middle. */
  readonly up?: Line | undefined
  readonly down?: Line | undefined
  /** Whether the line leaves the commander's here, and whether what came of it goes back there. */
  readonly leaves?: boolean
  readonly returns?: boolean
  readonly mark?: Mark | undefined
}
export interface Row {
  readonly cells: ReadonlyArray<Cell>
  /** The column that a message from the commander goes to. */
  readonly arrow?: number | undefined
}
/** A thread that isn't over: it works, or it waits for anything. */
export interface Standing {
  readonly id: string
  readonly waits: boolean
  /** When its newest turn began. */
  readonly began?: number | undefined
}

interface Span {
  readonly thread: string
  readonly from: number
  readonly leaves: boolean
  to: number
  /** The row where its newest stretch began. All before that is over. */
  begun: number
  /** The row of a wait that nothing has ended. */
  wait: number | undefined
  /** From each failure to where the work was taken up again, if it was. */
  readonly faults: Array<{ readonly from: number; to?: number }>
  readonly returns: Set<number>
  readonly marks: Map<number, Mark>
}

const failed = (kind: CrewEvent["kind"]) => kind === "held" || kind === "failed"
const ends = (kind: CrewEvent["kind"]) => kind === "merged" || kind === "finished"

/** The lines beside `events`: a row for each, and then one for each thread of `live`. Those are the
 * helpers of `standing` that work, last, and before them the ones whose wait has no event of its own. */
export const railOf = (events: ReadonlyArray<CrewEvent>, lead: string, standing: ReadonlyArray<Standing>): { readonly rows: ReadonlyArray<Row>; readonly columns: number; readonly live: ReadonlyArray<Standing> } => {
  const spans: Array<Span> = []
  const now = new Map<string, Span>()
  /** Where a helper whose work was over got a message from another one. */
  const asked = new Map<string, number>()
  const spanOf = (thread: string, row: number, leaves: boolean) => {
    const known = now.get(thread)
    if (known) return known
    // What comes of a message begins where that came.
    const from = leaves ? row : asked.get(thread) ?? row
    asked.delete(thread)
    const span: Span = { thread, from, to: row, leaves, begun: from, wait: undefined, faults: [], returns: new Set(), marks: new Map(from < row ? [[from, "point"]] : []) }
    now.set(thread, span)
    spans.push(span)
    return span
  }
  /** Ends the rose of work that came to nothing. */
  const mend = (span: Span, row: number) => { for (const fault of span.faults) fault.to ??= row }
  const own = new Map<number, Mark>()
  let ownWait: number | undefined
  const arrows = new Map<number, Span>()
  /** Helpers whose line ended without a way back, by the turn that was stopped. Only a merge that
   * couldn't be cut short comes after that. */
  const stopped = new Map<string, number>()
  const leave = (thread: string) => { if (stopped.delete(thread)) now.delete(thread) }
  /** The newest turn that a message of an earlier row started. A message that came while the helper was
   * busy starts one as soon as the turn before it ends. */
  const turns = new Map<string, number>()

  events.forEach(({ kind, by, to, open }, row) => {
    if (kind === "aside") {
      // Its work was taken back, so nothing of it waits for anyone. The line ends here.
      const span = now.get(to[0]!)
      if (span) {
        span.to = row
        span.wait = undefined
        span.marks.set(row, "stopped")
        mend(span, row)
        stopped.set(to[0]!, open.turn)
      }
      return
    }
    for (const thread of to) {
      if (thread === lead) continue
      // A question that only the asker's log has was not read yet, so nothing starts with it.
      const starts = open.thread === thread || kind === "reply" || kind === "missed" || (by === lead && kind !== "question")
      if (starts) leave(thread)
      if (open.thread === thread) turns.set(thread, Math.max(open.turn, turns.get(thread) ?? 0))
      const known = now.has(thread)
      // A message from another helper doesn't take up work that is over. What comes of it does.
      if (!known && by !== lead) {
        if (starts) asked.set(thread, row)
        continue
      }
      const span = spanOf(thread, row, by === lead)
      span.to = row
      if (starts) {
        mend(span, row)
        span.wait = undefined
        span.begun = row
      }
      if (known && by === lead) arrows.set(row, span)
    }
    // What the person writes shows on the line of the thread that gets it.
    const at = by ?? to[0]!
    const waits = kind === "asks" || kind === "wants" || kind === "question"
    const mark: Mark = failed(kind) ? "fault" : kind === "stopped" ? "stopped" : "point"
    if (at === lead) {
      // The person merged the conversation.
      own.set(row, kind === "merged" ? "done" : mark)
      ownWait = waits ? row : undefined
      return
    }
    // The server writes these too, for a helper that ended without an answer. So they don't tell that
    // it works again: only a turn that started does.
    const settles = kind === "reply" || kind === "missed"
    if (settles && stopped.has(at)) {
      // Its line ended at the stop, so this shows on the line of the one that hears it.
      const heard = to[0]!
      if (heard === lead) own.set(row, "point")
      else now.get(heard)?.marks.set(row, "point")
      return
    }
    if (by !== undefined && (open.thread !== at || open.turn > (stopped.get(at) ?? Infinity))) leave(at)
    const span = spanOf(at, row, false)
    span.to = row
    span.marks.set(row, ends(kind) ? "done" : mark)
    const goesOn = open.thread === at && (turns.get(at) ?? 0) > open.turn
    if (failed(kind)) {
      span.faults.push({ from: row, ...(goesOn && { to: row + 1 }) })
      if (goesOn) span.begun = row + 1
    } else if (by !== undefined && !settles) mend(span, row)
    if (waits) span.wait = row
    if (kind === "stopped") {
      span.wait = undefined
      stopped.set(at, open.turn)
    }
    if (!ends(kind)) return
    own.set(row, "point")
    span.returns.add(row)
    // A command can wait for the person after the work of its turn is in, and then the line goes on.
    if (span.wait !== undefined) return
    // So it does when a message already waited for the end of that turn.
    if (goesOn) span.begun = row
    else now.delete(at)
  })

  const alone = standing.filter(({ id, waits }) => id !== lead && !(waits && now.get(id)?.wait !== undefined))
  const live = [...alone.filter(({ waits }) => waits), ...alone.filter(({ waits }) => !waits)]
  const count = events.length + live.length
  live.forEach(({ id, waits, began }, index) => {
    const row = events.length + index
    leave(id)
    const span = spanOf(id, row, false)
    span.to = row
    span.marks.set(row, waits ? "waits" : "works")
    if (waits) span.wait = row
    // It started again without a message, or with one from before its work came to nothing.
    const failure = span.faults.find(({ to }) => to === undefined)?.from
    if (failure === undefined) return
    const after = events.findIndex(({ at }) => began !== undefined && at >= began)
    const again = after < 0 && began !== undefined ? events.length : after
    span.begun = again > failure ? again : row
    mend(span, span.begun)
  })
  const states = new Map(standing.map(({ id, waits }) => [id, waits]))
  if (states.get(lead) && ownWait !== undefined) own.set(ownWait, "waits")
  /** Whether a line's thread waits now, or works. One that is over does neither. */
  const waitsNow = (span: Span) => now.get(span.thread) === span ? states.get(span.thread) : undefined
  const rises = new Set(spans.filter((span) => waitsNow(span) || (now.get(span.thread) === span && span.faults.some(({ to }) => to === undefined))))
  for (const span of rises) {
    if (waitsNow(span)) span.marks.set(span.wait!, "waits")
    span.to = count - 1
  }
  /** The line of `span` from row `row` to the one above. */
  const lineOf = (span: Span, row: number): Line => {
    const waits = waitsNow(span)
    if (waits && row >= span.wait!) return "waits"
    if (span.faults.some(({ from, to = count }) => row >= from && row < to)) return "fault"
    return waits === undefined || row < span.begun ? "ended" : waits ? "waited" : "works"
  }

  // A line takes the first column that is free again.
  const taken: Array<number> = []
  const placed = [...spans].sort((a, b) => a.from - b.from).map((span) => {
    const free = taken.findIndex((to) => to < span.from)
    const column = free < 0 ? taken.length : free
    taken[column] = span.to
    return { span, column: column + 1 }
  })
  const rows = Array.from({ length: count }, (_, row): Row => {
    const arrow = arrows.get(row)
    return {
      cells: [
        { thread: lead, column: 0, mark: own.get(row) ?? (events[row]?.by === lead ? "point" : undefined), up: row < count - 1 || standing.length > 0 || rises.size > 0 ? "lead" : undefined, down: row > 0 ? "lead" : undefined },
        ...placed.flatMap(({ span, column }): ReadonlyArray<Cell> => row < span.from || row > span.to ? [] : [{
          thread: span.thread, column, mark: span.marks.get(row),
          up: row < span.to || rises.has(span) ? lineOf(span, row) : undefined,
          down: row > span.from ? lineOf(span, row - 1) : undefined,
          ...(row === span.from && span.leaves && { leaves: true }),
          ...(span.returns.has(row) && { returns: true }),
        }]),
      ],
      arrow: arrow && placed.find(({ span }) => span === arrow)?.column,
    }
  })
  return { rows, columns: taken.length + 1, live }
}

/** How many helpers are in each state, as the newest mark of each says. What failed counts each time,
 * and the same failure several times in a row once, since it has one row. `checks` tells whether all
 * of those were work that wasn't merged. */
export const tallyOf = (events: ReadonlyArray<CrewEvent>, lead: string, standing: ReadonlyArray<Standing>) => {
  const helpers = standing.filter(({ id }) => id !== lead)
  const over = new Map(events.flatMap(({ kind, by, to }) => kind === "aside" ? [[to[0]!, "stopped" as const] as const] : by !== undefined && by !== lead && (ends(kind) || failed(kind) || kind === "stopped") ? [[by, kind] as const] : []))
  for (const { id } of helpers) over.delete(id)
  const last = [...over.values()]
  const failures = events.filter(({ kind }) => failed(kind))
  return {
    works: helpers.filter(({ waits }) => !waits).length,
    waits: helpers.filter(({ waits }) => waits).length,
    done: last.filter(ends).length,
    fault: failures.length,
    checks: failures.every(({ kind }) => kind === "held"),
    stopped: last.filter((kind) => kind === "stopped").length,
  }
}
