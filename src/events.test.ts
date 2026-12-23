import { expect, it } from "@effect/vitest"
import { eventsOf, railOf } from "./events"
import type { Message } from "./prompt"
import type { Entry, TurnEvent } from "./turn"

const minute = 60_000
type Prompt = Extract<TurnEvent, { _tag: "prompt" }>
/** A turn that began `from` minutes after the first. Each other entry has its seconds into the turn. */
const turn = (from: number, text: string, entries: ReadonlyArray<readonly [seconds: number, event: TurnEvent]>, more: Partial<Prompt> = {}): ReadonlyArray<Entry> => [
  { at: 0, began: from * minute, event: { _tag: "prompt", text, mode: "build", model: "default", ...more } },
  ...entries.map(([at, event]) => ({ at, event })),
]
const done: TurnEvent = { _tag: "done", ok: true, ms: 1 }
const said = (text: string): TurnEvent => ({ _tag: "text", text })
const child = (thread: string): TurnEvent => ({ _tag: "child", thread })
const landed = (more: object): TurnEvent => ({ _tag: "landed", ok: true, ...more })
const typeError = (line: number) => landed({ ok: false, reason: `\`npm run typecheck\` failed:\nsrc/a.ts(${line},7): error TS2322: Wrong type.` })
const from = (thread: string, turn: number, at: number, text: string): Partial<Prompt> => ({ forwarded: true, worktree: true, from: [{ thread, turn, at: at * minute, text } satisfies Message] })
const tree = { worktree: true, forwarded: true }

const crew = [
  { id: "lead", entries: [
    ...turn(0, "Build it.", [[60, child("a")], [70, child("b")], [300, child("c")], [310, done]]),
    ...turn(20, "How is a?", [[5, done]], { about: "a" }),
  ] },
  { id: "a", entries: [
    ...turn(1, "Job", [[120, done], [120, typeError(4)]], tree),
    ...turn(5, "Again", [[60, done], [60, typeError(9)]], from("lead", 1, 4, "Use the type.")),
    ...turn(8, "Again", [[180, done], [180, landed({ commit: "abc" })]], from("lead", 1, 7, "It is in b.")),
  ] },
  // It asked c, which says more than that its turn ended.
  { id: "b", entries: turn(1, "Job", [[60, done], [60, landed({})]], tree) },
  { id: "c", entries: [
    ...turn(5, "Job", [[30, { _tag: "ask", question: "This deploys.", command: "deploy", recommended: "Yes", others: [] }], [40, done], [40, landed({})]], tree),
    ...turn(9, "Approved", [[60, said("It is live. All of it.")], [60, done], [60, landed({})]], { decision: { command: "deploy", approved: true, text: "" } }),
    ...turn(12, "Hi", [[10, done], [10, landed({})]], from("b", 1, 2, "What is it called?")),
    ...turn(13, "Try", [[10, { _tag: "failed", reason: "Stopped." }]], from("else", 1, 13, "From outside the crew.")),
  ] },
]
const shortOf = () => eventsOf(crew).map(({ kind, by, to, at, times, more }) => [at / minute, by ?? "you", kind, to.join(), ...(times ? [times] : []), ...(more ? ["more"] : [])])

it("tells what happened in a crew from its threads' logs", () => {
  expect(shortOf()).toEqual([
    [0, "you", "asked", "lead"],
    [1, "lead", "started", "a,b"],
    [2, "b", "wrote", "c"],
    [4, "lead", "back", "a"],
    [5, "lead", "started", "c"],
    [5.5, "c", "wants", ""],
    // The same error on another line is the same failure, so the first one's row is gone.
    [6, "a", "held", "", 2, "more"],
    [7, "lead", "back", "a"],
    [9, "you", "approved", "c"],
    [10, "c", "finished", ""],
    [11, "a", "merged", "", "more"],
    [12 + 1 / 6, "c", "finished", ""],
    [13 + 1 / 6, "c", "stopped", ""],
    [20, "you", "asked", "a"],
  ])
  const events = eventsOf(crew)
  expect(events.find(({ kind }) => kind === "finished")).toMatchObject({ text: "All of it.", took: 60_000, open: { thread: "c", turn: 2 } })
  // A message opens the turn it started.
  expect(events.find(({ kind }) => kind === "wrote")!.open).toEqual({ thread: "c", turn: 3 })
  // Work after a message has an end of its own, and an answer in the person's words is quoted.
  const edit: TurnEvent = { _tag: "tool", id: "1", name: "Edit", detail: "", input: "" }
  const asks: TurnEvent = { _tag: "ask", question: "This deploys.", command: "deploy", recommended: "Yes", others: ["No"] }
  const more = eventsOf([
    { id: "lead", entries: turn(0, "Go", [[1, child("a")], [1, child("b")]]) },
    { id: "a", entries: [...turn(1, "Job", [[5, { ...edit, name: "mcp__adeptus-code__send_message" }], [6, edit], [9, done]], { forwarded: true }), ...turn(3, "Job", [[5, asks], [6, done]], { forwarded: true }),
      ...turn(4, "Refused", [[5, asks], [6, done]], { decision: { command: "deploy", approved: false, text: "Push a branch" } }), ...turn(5, "Refused", [], { decision: { command: "deploy", approved: false, text: "No" } })] },
    { id: "b", entries: [...turn(1, "Job", [], { forwarded: true }), ...turn(2, "Hi", [], from("a", 1, 1.1, "Hi"))] },
  ])
  expect(more.filter(({ kind }) => kind === "finished")).toMatchObject([{ by: "a", open: { turn: 1 } }])
  expect(more.filter(({ kind }) => kind === "refused").map(({ text }) => text)).toEqual(["Push a branch", "deploy"])
  // Nothing of a helper that only tests is merged, so each of its turns ends by itself.
  const tests = { ...tree, from: [{ thread: "lead", turn: 1, at: 0, text: "Test it", testsOnly: true }] }
  expect(eventsOf([
    { id: "lead", entries: turn(0, "Go", [[1, child("t")]]) },
    { id: "t", entries: [...turn(1, "Job", [[30, done]], tests), ...turn(3, "Again", [[30, done]], from("lead", 1, 2, "Again"))] },
  ]).filter(({ kind }) => kind === "finished").map(({ open }) => open.turn)).toEqual([1, 2])
  // A question isn't the end of the work, and its answer goes to who asked.
  const asked = (thread: string, more: object): Partial<Prompt> => ({ forwarded: true, from: [{ thread, turn: 1, at: 2 * minute, text: "The field?", ...more }] })
  const questions = eventsOf([
    { id: "lead", entries: turn(0, "Go", [[1, child("a")], [1, child("b")]]) },
    { id: "a", entries: [...turn(1, "Job", [[5, edit], [60, { _tag: "asked", thread: "b", at: 2 * minute }], [70, edit], [80, done]], { forwarded: true }), ...turn(4, "It is theme", [[9, done]], asked("b", { turn: 2, answers: 2 * minute, at: 3 * minute, text: "It is theme" }))] },
    { id: "b", entries: [...turn(1, "Job", [[9, done]], { forwarded: true }), ...turn(2.5, "The field?", [[30, done]], asked("a", { asks: true }))] },
  ])
  expect(questions.filter(({ by }) => by === "a" || by === "b").map(({ kind, by, to }) => [kind, by, ...to])).toEqual([["finished", "b"], ["question", "a", "b"], ["reply", "b", "a"], ["finished", "a"]])
  // While b is busy, only a's log has the question. That no answer comes ends the wait too.
  const unread = eventsOf([
    { id: "lead", entries: turn(0, "Go", [[1, child("a")], [1, child("b")]]) },
    { id: "a", entries: [...turn(1, "Job", [[60, { _tag: "asked", thread: "b", at: 2 * minute, text: "The field?" }], [80, done]], { forwarded: true }), ...turn(4, "None", [[9, done]], asked("b", { answers: 2 * minute, at: 4 * minute, text: "It was stopped.", missed: true }))] },
    { id: "b", entries: turn(1, "Job", [[9, done]], { forwarded: true }) },
  ]).filter(({ kind }) => kind === "question" || kind === "missed")
  expect(unread).toMatchObject([{ kind: "question", by: "a", to: ["b"], at: 2 * minute, text: "The field?" }, { kind: "missed", by: "b", to: ["a"], text: "It was stopped." }])
  // Without the time a turn began, nobody knows when anything in it happened.
  expect(eventsOf([{ id: "lead", entries: [{ at: 0, event: { _tag: "prompt", text: "Old", mode: "build", model: "default" } }, { at: 3, event: child("lead") }] }])).toEqual([])
})

it("draws a line per helper that leaves the commander's and returns to it", () => {
  const open = (kind: "started" | "merged" | "back" | "wants" | "approved" | "stopped", by: string | undefined, ...to: ReadonlyArray<string>) => ({ kind, by, to, at: 0, open: { thread: "lead", turn: 1 } })
  const { rows, columns } = railOf([open("started", "lead", "a", "b"), open("back", "lead", "b"), open("merged", "a"), open("started", "lead", "c"), open("wants", "c"), open("wants", "b")], "lead", [{ id: "d", waits: false }], new Set(["lead", "c", "d"]))
  const cell = (row: number, thread: string) => { const found = rows[row]!.cells.find((cell) => cell.thread === thread); return found && [found.column, found.down ?? "", found.up ?? "", found.bend ?? "", found.dot ?? ""] }
  expect(cell(0, "a")).toEqual([1, "", "solid", "leaves", ""])
  expect(cell(0, "b")).toEqual([2, "", "solid", "leaves", ""])
  expect([rows[0]!.arrow, rows[1]!.arrow]).toEqual([undefined, 2])
  expect(cell(2, "a")).toEqual([1, "solid", "", "returns", ""])
  expect(cell(2, "lead")).toEqual([0, "solid", "solid", "", "event"])
  // The next helper takes the column that is free again, and waits up to the top.
  expect(cell(3, "c")).toEqual([1, "", "solid", "leaves", ""])
  expect([cell(4, "c"), cell(5, "c"), cell(6, "c")]).toEqual([[1, "solid", "dotted", "", "waits"], [1, "dotted", "dotted", "", ""], [1, "dotted", "dotted", "", ""]])
  // One that rests ends where it last did something, and one that works begins its own row.
  expect([cell(5, "b"), cell(6, "b")]).toEqual([[2, "solid", "", "", "waits"], undefined])
  expect(cell(6, "d")).toEqual([2, "", "", "", "live"])
  expect(columns).toBe(3)

  // Work that isn't merged doesn't end the wait for an answer, and a message after the end draws nothing.
  const held = { kind: "held", by: "c", to: [], at: 0, open: { thread: "c", turn: 1 } } as const
  const wrote = { kind: "wrote", by: "c", to: ["a"], at: 0, open: { thread: "a", turn: 2 } } as const
  const later = railOf([open("started", "lead", "a", "c"), open("merged", "a"), open("wants", "c"), held, open("merged", "c"), open("approved", undefined, "c"), wrote], "lead", [], new Set(["c"]))
  const lineOf = (row: number, thread: string) => later.rows[row]!.cells.find((cell) => cell.thread === thread)
  expect([lineOf(3, "c")?.up, lineOf(6, "a")]).toEqual(["dotted", undefined])
  // A stop ends the line without a way back, and the next job begins another.
  const cut = railOf([open("started", "lead", "a"), open("stopped", "a"), open("started", "lead", "b"), open("back", "lead", "a"), open("merged", "a")], "lead", [], new Set(["lead", "b"]))
  expect(cut.rows.map(({ cells, arrow }) => { const cell = cells.find(({ thread }) => thread === "a"); return cell && [cell.up, cell.down, cell.bend, cell.dot, arrow] })).toEqual([
    ["solid", undefined, "leaves", undefined, undefined], [undefined, "solid", undefined, "event", undefined], undefined,
    ["solid", undefined, "leaves", undefined, undefined], [undefined, "solid", "returns", undefined, undefined]])
  // Whoever asked another thread waits from its question to the answer.
  const between = railOf([open("started", "lead", "a", "b"), { ...held, kind: "question", by: "a", to: ["b"] }, open("back", "lead", "b"), { ...held, kind: "reply", by: "b", to: ["a"] }], "lead", [], new Set(["a", "b"]))
  const askerAt = (row: number) => { const cell = between.rows[row]!.cells.find(({ thread }) => thread === "a"); return [cell?.up, cell?.dot] }
  expect([0, 1, 2, 3].map(askerAt)).toEqual([["solid", undefined], ["dotted", "waits"], ["dotted", undefined], ["solid", "event"]])
  // Nor does work that is in.
  expect([lineOf(4, "c"), lineOf(5, "c")]).toMatchObject([{ up: "dotted", bend: undefined }, { down: "dotted", up: "solid", dot: "event" }])
})
