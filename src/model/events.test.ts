import { expect, it } from "@effect/vitest"
import { eventsOf, railOf, type Standing, tallyOf } from "./events"
import type { Message } from "./prompt"
import type { CrewEvent } from "./threads"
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
  // In a conversation with a branch of its own, a helper's work is only done, and the person's merge is the commander's.
  const merging = { _tag: "merge", head: "h", main: "m", commit: "0123456789" } as const
  const branched = eventsOf([
    { id: "lead", entries: turn(0, "Go", [[1, child("a")], [200, done], [240, { ...merging, state: "started" }], [240, { ...merging, state: "done" }]], { conversation: "go" }) },
    { id: "a", entries: turn(1, "Job", [[30, said("Built it.")], [30, done], [60, landed({ commit: "abc" })]], { ...tree, conversation: "go" }) },
  ])
  expect(branched.map(({ kind, by, commit, text }) => [kind, by, commit ?? text])).toEqual([["asked", undefined, "Go"], ["started", "lead", undefined], ["finished", "a", "Built it."], ["merged", "lead", "0123456"]])
  expect(lineIn(railOf(branched, "lead", []), "lead").at(-1)).toContain("end")
  expect(railOf(branched, "lead", []).rows.at(-1)?.cells.find(({ thread }) => thread === "lead")?.mark).toBe("done")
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

/** An event `minute` minutes after the first. Its turn is the one it starts in who gets it, or else that of `by`. */
const did = (minute: number, kind: CrewEvent["kind"], by: string | undefined, to: ReadonlyArray<string> = [], turn = 1): CrewEvent =>
  ({ kind, by, to, at: minute, open: { thread: kind === "started" || to.length === 0 ? by! : to[0]!, turn } })
const works = (id: string, began?: number): Standing => ({ id, waits: false, began })
const waits = (id: string): Standing => ({ id, waits: true })
/** What a helper's line has in each row, oldest first: the line up to the next row, and its mark. */
const lineIn = ({ rows }: ReturnType<typeof railOf>, thread: string) => rows.map(({ cells }) => {
  const cell = cells.find((cell) => cell.thread === thread)
  return cell && [...(cell.leaves ? ["leaves"] : []), cell.mark ?? "", ...(cell.returns ? ["returns"] : []), cell.up ?? "end"].join(" ").trim()
})

it("draws what is over in grey, with its outcome at the end of its line", () => {
  const rail = railOf([did(0, "asked", undefined, ["lead"]), did(1, "started", "lead", ["a", "b"]), did(2, "merged", "a"), did(3, "started", "lead", ["c"]), did(4, "stopped", "b"), did(5, "finished", "c")], "lead", [])
  expect(lineIn(rail, "a")).toEqual([undefined, "leaves  ended", "done returns end", undefined, undefined, undefined])
  // A stop has no way back.
  expect(lineIn(rail, "b")).toEqual([undefined, "leaves  ended", "ended", "ended", "stopped end", undefined])
  // The next helper takes the column that is free again.
  expect(rail.rows.map(({ cells }) => cells.find(({ thread }) => thread === "a" || thread === "c")?.column)).toEqual([undefined, 1, 1, 1, 1, 1])
  // The commander's line ends with the last row, since nobody works.
  expect(lineIn(rail, "lead")).toEqual(["point lead", "point lead", "point lead", "point lead", "lead", "point end"])
  expect(rail.columns).toBe(3)
})

it("ends a running line at its own dot, in the color of its newest stretch only", () => {
  const back = did(3, "back", "lead", ["a"], 2)
  const rail = railOf([did(1, "started", "lead", ["a", "b"]), did(2, "held", "a"), back, did(4, "merged", "b"), did(5, "wrote", "lead", ["b"], 2)], "lead", [works("b"), works("a")])
  // The rose stays until the commander sent the work back.
  expect(lineIn(rail, "a")).toEqual(["leaves  ended", "fault fault", "works", "works", "works", "works", "works end"])
  expect(rail.rows[2]!.arrow).toBe(1)
  // Work that was over begins another line.
  expect(lineIn(rail, "b")).toEqual(["leaves  ended", "ended", "ended", "done returns end", "leaves  works", "works end", undefined])
  expect(rail.rows[4]!.arrow).toBeUndefined()
  expect(lineIn(rail, "lead").at(-1)).toBe("lead")
  expect(rail.live.map(({ id }) => id)).toEqual(["b", "a"])
  // One that nothing is known of has only its own row.
  expect(lineIn(railOf([did(1, "started", "lead", ["a"])], "lead", [works("d")]), "d")).toEqual([undefined, "works end"])
})

it("keeps a failure rose until the work is taken up again, or to the top", () => {
  const held = [did(1, "started", "lead", ["a", "b"]), did(2, "held", "a"), did(5, "merged", "b")]
  expect(lineIn(railOf(held, "lead", []), "a")).toEqual(["leaves  ended", "fault fault", "fault"])
  expect(lineIn(railOf(held, "lead", []), "lead").at(-1)).toBe("point lead")
  // It runs again without a message: from when its turn began, if that is known.
  expect(lineIn(railOf(held, "lead", [works("a", 4)]), "a")).toEqual(["leaves  ended", "fault fault", "works", "works end"])
  expect(lineIn(railOf(held, "lead", [works("a", 9)]), "a")).toEqual(["leaves  ended", "fault fault", "fault", "works end"])
  expect(lineIn(railOf(held, "lead", [works("a", 1)]), "a")).toEqual(["leaves  ended", "fault fault", "fault", "works end"])
  // Two failures are one stretch, and once it is over only the rose keeps a color.
  expect(lineIn(railOf([...held.slice(0, 2), did(3, "failed", "a"), did(4, "back", "lead", ["a"], 2), did(6, "merged", "a", [], 2)], "lead", []), "a"))
    .toEqual(["leaves  ended", "fault fault", "fault fault", "ended", "done returns end"])
})

it("draws a wait as dots from where it began to the top", () => {
  const asked = [did(1, "started", "lead", ["a", "b"]), did(2, "wants", "a"), did(3, "merged", "b")]
  const waiting = railOf(asked, "lead", [waits("a")])
  expect(lineIn(waiting, "a")).toEqual(["leaves  waited", "waits waits", "waits"])
  // Its own event has the ring, so it needs no other row.
  expect(waiting.live).toEqual([])
  // Neither work that is in nor work that isn't merged ends the wait.
  expect(lineIn(railOf([...asked, did(4, "held", "a"), did(5, "merged", "a")], "lead", [waits("a")]), "a")).toEqual(["leaves  waited", "waits waits", "waits", "fault waits", "done returns waits"])
  // After the answer all of it is grey, and what comes next has its own color.
  const approved = [...asked, did(4, "merged", "a"), did(5, "approved", undefined, ["a"], 2)]
  expect(lineIn(railOf(approved, "lead", [works("a")]), "a")).toEqual(["leaves  ended", "point ended", "ended", "done returns ended", "point works", "works end"])
  // So does an answer of another helper, or that none comes.
  for (const kind of ["reply", "missed"] as const) {
    const between = [did(1, "started", "lead", ["a", "b"]), { ...did(2, "question", "a", ["b"]), open: { thread: "a", turn: 1 } }]
    expect(lineIn(railOf(between, "lead", [waits("a"), works("b")]), "a")).toEqual(["leaves  waited", "waits waits", "waits"])
    // The question has no way to b yet, which reads it once it is free.
    expect(lineIn(railOf(between, "lead", [waits("a"), works("b")]), "b")).toEqual(["leaves  works", "works", "works end"])
    expect(lineIn(railOf([...between, did(3, kind, "b", ["a"], 2)], "lead", [works("a")]), "a")).toEqual(["leaves  ended", "point ended", "works", "works end"])
  }
  // A wait for the checks before a merge has no event. It gets a row, below whoever works.
  const silent = railOf(asked, "lead", [works("b"), waits("c"), waits("a")])
  expect(silent.live.map(({ id }) => id)).toEqual(["c", "b"])
  expect(lineIn(silent, "c")).toEqual([undefined, undefined, undefined, "waits waits", "waits"])
  // The commander's own question has the ring only while it waits.
  const own = [did(1, "asks", "lead")]
  expect([[waits("lead")], []].map((standing) => lineIn(railOf(own, "lead", standing), "lead"))).toEqual([["waits lead"], ["point end"]])
})

it("begins another line after a stop, whoever starts the work again", () => {
  const cut = [did(1, "started", "lead", ["a"]), did(2, "stopped", "a"), did(3, "started", "lead", ["b"])]
  const again = railOf([...cut, did(4, "back", "lead", ["a"], 2), did(5, "merged", "a", [], 2)], "lead", [works("b")])
  expect(lineIn(again, "a")).toEqual(["leaves  ended", "stopped end", undefined, "leaves  ended", "done returns end", undefined])
  expect(again.rows[3]!.arrow).toBeUndefined()
  expect(lineIn(railOf([...cut, did(4, "asked", undefined, ["a"], 2)], "lead", [works("a")]), "a")).toEqual(["leaves  ended", "stopped end", undefined, "point works", "works end"])
  // A merge that couldn't be cut short belongs to the line that was stopped.
  expect(lineIn(railOf([...cut, did(4, "merged", "a")], "lead", []), "a")).toEqual(["leaves  ended", "stopped ended", "ended", "done returns end"])
})

it("counts helpers by where they stand, and failures one by one", () => {
  const events = [did(1, "started", "lead", ["a", "b", "c", "d", "e"]), did(2, "held", "a"), did(3, "merged", "a", [], 2), { ...did(4, "held", "b"), times: 3 }, did(5, "merged", "c"), did(6, "stopped", "d"), did(7, "wants", "e")]
  // c merged once and works again, and b failed the same way three times in one row.
  expect(tallyOf(events, "lead", [works("lead"), works("c"), waits("e")])).toEqual({ works: 1, waits: 1, done: 1, fault: 2, checks: true, stopped: 1 })
  expect(tallyOf([...events, did(8, "failed", "b")], "lead", [])).toMatchObject({ works: 0, waits: 0, done: 2, fault: 3, checks: false })
})

it("keeps the rose when a helper that failed is only said not to have answered", () => {
  const fell = [did(1, "started", "lead", ["a", "b"]), did(2, "question", "a", ["b"], 2), did(3, "held", "b", [], 2)]
  for (const kind of ["missed", "reply"] as const) {
    const told = [...fell, did(4, kind, "b", ["a"], 2), did(5, "finished", "a", [], 2)]
    expect(lineIn(railOf(told, "lead", []), "b")).toEqual(["leaves  ended", "ended", "fault fault", "point fault", "fault"])
    // Once it starts again, or something else comes of it, the rose ends.
    expect(lineIn(railOf([...told, did(6, "back", "lead", ["b"], 3)], "lead", [works("b")]), "b").slice(2)).toEqual(["fault fault", "point fault", "fault", "works", "works end"])
    expect(lineIn(railOf(told, "lead", [works("b", 5)]), "b").slice(2)).toEqual(["fault fault", "point fault", "works", "works end"])
  }
  expect(lineIn(railOf([...fell, did(4, "wrote", "b", ["a"], 2), did(5, "merged", "b", [], 3)], "lead", []), "b").slice(2)).toEqual(["fault fault", "point ended", "done returns end"])
})

it("ends a stopped helper's line at its square, and shows what is said for it later on the other's line", () => {
  const stop = [did(1, "started", "lead", ["a", "b"]), did(2, "question", "a", ["b"], 2), did(3, "stopped", "b", [], 2)]
  for (const kind of ["missed", "reply"] as const) {
    const rail = railOf([...stop, did(4, kind, "b", ["a"], 2)], "lead", [works("a")])
    expect(lineIn(rail, "b")).toEqual(["leaves  ended", "ended", "stopped end", undefined, undefined])
    expect(lineIn(rail, "a").slice(3)).toEqual(["point works", "works end"])
    expect(lineIn(railOf([...stop, did(4, kind, "b", ["lead"], 2)], "lead", []), "lead").at(-1)).toBe("point end")
  }
})

it("begins each line where its turn did, so that no dot stands alone", () => {
  // b got its next job while it was busy, and began it as soon as the first was in.
  const early = [did(1, "started", "lead", ["b"]), did(2, "wrote", "lead", ["b"], 2), did(3, "merged", "b"), did(4, "started", "lead", ["c"])]
  expect(lineIn(railOf([...early, did(5, "merged", "b", [], 2)], "lead", [works("c")]), "b")).toEqual(["leaves  ended", "ended", "done returns ended", "ended", "done returns end", undefined])
  expect(lineIn(railOf(early, "lead", [works("b")]), "b")).toEqual(["leaves  ended", "ended", "done returns works", "works", "works end"])
  // The same after a failure, which was taken up at once.
  expect(lineIn(railOf([...early.slice(0, 2), did(3, "held", "b"), early[3]!, did(5, "merged", "b", [], 2)], "lead", []), "b")).toEqual(["leaves  ended", "ended", "fault fault", "ended", "done returns end"])
  // Another helper asks b after its work was in, and b fails or works on it.
  const late = [did(1, "started", "lead", ["a", "b"]), did(2, "merged", "b"), did(3, "question", "a", ["b"], 2), did(4, "started", "lead", ["c"])]
  expect(lineIn(railOf([...late, did(5, "failed", "b", [], 2)], "lead", []), "b")).toEqual(["leaves  ended", "done returns end", "point ended", "ended", "fault fault"])
  expect(lineIn(railOf(late, "lead", [works("b")]), "b")).toEqual(["leaves  ended", "done returns end", "point works", "works", "works end"])
  // As long as nothing comes of it, there is no line.
  expect(lineIn(railOf(late, "lead", []), "b")).toEqual(["leaves  ended", "done returns end", undefined, undefined])
})

it("counts a turn in the line from when it began, and ends the line of one whose work was set aside", () => {
  const lined = { ...tree, worktree: undefined, lined: true, conversation: "fix-it", parent: "lead" }
  const events = eventsOf([
    { id: "lead", entries: turn(0, "Build it.", [[1, child("a")], [2, child("b")], [10, done]], { conversation: "fix-it" }) },
    { id: "a", entries: turn(0, "Job", [[5, { _tag: "begun", head: "0" }], [65, done], [65, { _tag: "worked", from: "0", to: "1" }], [70, typeError(4)], [600, { _tag: "aside", commit: "abcdef1234" }]], lined) },
    { id: "b", entries: turn(0, "Job", [[660, { _tag: "begun", head: "1" }], [720, done], [721, landed({ commit: "def" })]], lined) },
  ])
  expect(events.map(({ kind, by, to, took, commit }) => [kind, by, to.join(), took, commit]).slice(2)).toEqual([
    ["held", "a", "", 65_000, undefined],
    ["aside", "lead", "a", undefined, "abcdef1"],
    ["finished", "b", "", 61_000, undefined],
  ])
  const { rows } = railOf(events, "lead", [])
  expect(rows[3]!.cells.find(({ thread }) => thread === "a")).toMatchObject({ mark: "stopped", up: undefined, down: "fault" })
  expect(tallyOf(events, "lead", [])).toMatchObject({ stopped: 1, done: 1, works: 0, waits: 0 })
})
