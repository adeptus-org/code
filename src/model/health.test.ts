import { expect, it } from "@effect/vitest"
import { actionsOf, actsOf, circlesIn, goalsOf, healthOf, pulseOf, strayedIn, limitIn, troublesIn } from "./health"
import type { ThreadSummary } from "./threads"
import type { Entry, TurnEvent } from "./turn"

const began = 1_000_000
const minute = 60
const at = (at: number, event: TurnEvent): Entry => ({ at, event })
const prompt: Entry = { at: 0, began, event: { _tag: "prompt", text: "Go", mode: "build", model: "default" } }
const start = at(1, { _tag: "start", provider: "claude", model: "opus", session: "s" })
let calls = 0
const call = (seconds: number, name: string, input: object, ok?: boolean, output = ""): ReadonlyArray<Entry> => {
  const id = String(++calls)
  return [
    at(seconds, { _tag: "tool", id, name, detail: "", input: JSON.stringify(input) }),
    ...(ok === undefined ? [] : [at(seconds + 1, { _tag: "tool-done", id, ok, output })]),
  ]
}
const bash = (seconds: number, command: string, ok?: boolean, output?: string) => call(seconds, "Bash", { command }, ok, output)
const typeError = (line: number, text = "Type 'string' is not assignable to type 'Theme'.") => `> tsc --noEmit\n\nsrc/a.ts(${line},7): error TS2322: ${text}`
const failing = (seconds: number, line: number, text?: string) => bash(seconds, "npm run typecheck", false, typeError(line, text))

it("reads one action per tool call, and trusts a check only when its result tells", () => {
  const kinds = (...entries: ReadonlyArray<ReadonlyArray<Entry>>) => actionsOf([prompt, ...entries.flat()]).map(({ kind, ok, check }) => [kind, ok, check])
  expect(kinds(call(2, "Read", {}, true), call(4, "Edit", {}, true), call(6, "mcp__adeptus-code__send_message", {}, true), bash(8, "git status", true)))
    .toEqual([["read", true, undefined], ["change", true, undefined], ["other", true, undefined], ["other", true, undefined]])
  expect(kinds(
    bash(2, "npm run typecheck 2>&1", true), bash(4, "CI=1 npm test -- -t 'a|b; c'", false), bash(6, `/bin/zsh -lc "npm run typecheck && npm test"`, true), bash(8, "npm test"),
  )).toEqual([["check", true, "npm run typecheck"], ["check", false, "npm test"], ["check", true, "npm run typecheck && npm test"], ["check", undefined, "npm test"]])
  // One that was cut short for a message says nothing of how the tests are.
  const slow = bash(2, "npm test")
  expect(kinds(slow, [at(9, { _tag: "cut", id: "m", steps: slow.flatMap(({ event }) => event._tag === "tool" ? [event.id] : []) })], call(10, "Read", {}, true))).toEqual([["other", false, undefined], ["read", true, undefined]])
  // Each of these succeeds even if its tests fail, or only mentions them.
  for (const command of ["npm test 2>&1 | tail -5", "npm test; echo done", "npm test || true", "npm test &", "rg 'npm test' docs", "npm run dev"])
    expect(kinds(bash(2, command, true))).toEqual([["other", true, undefined]])
})

it("goes in circles only on the same error of the same check, with nothing better between", () => {
  const count = (...entries: ReadonlyArray<ReadonlyArray<Entry>>) => circlesIn(actionsOf([prompt, ...entries.flat()]))?.count
  // An edit above the error moves it to another line.
  expect(count(failing(2, 41), call(4, "Edit", {}, true), failing(6, 44), bash(8, "npm test", true), failing(10, 47))).toBe(3)
  expect(count(failing(2, 41), failing(4, 41))).toBeUndefined()
  expect(count(failing(2, 41), failing(4, 41), bash(6, "npm run typecheck", true), failing(8, 41))).toBeUndefined()
  expect(count(failing(2, 41), failing(4, 41), failing(6, 41, "Another."), failing(8, 41))).toBeUndefined()
  // One that was cut short for a message is neither a pass nor another error.
  const slow = bash(6, "npm test")
  expect(count(failing(2, 41), failing(4, 41), slow, [at(7, { _tag: "cut", id: "m", steps: slow.flatMap(({ event }) => event._tag === "tool" ? [event.id] : []) })], failing(8, 41))).toBe(3)
  // Failures that name no error can't be compared.
  expect(count(...[2, 4, 6].map((seconds) => bash(seconds, "npm test", false, "Killed")))).toBeUndefined()
  // The checks before a merge run the same command.
  const landed = at(9, { _tag: "landed", ok: false, reason: "", checks: [{ command: "npm run typecheck", ok: false, error: typeError(50).split("\n").at(-1) }] })
  expect(count(failing(2, 41), failing(4, 41), [landed])).toBe(3)
})

it("names a helper's health by the first thing that applies", () => {
  const health = (thread: Partial<ThreadSummary>, entries: ReadonlyArray<Entry>, minutes = 0) =>
    healthOf({ state: "running", ...thread }, [prompt, ...entries], began + minutes * 60_000).word
  const tree = (state: "working" | "merging" | "merged" | "held") => ({ worktree: { branch: "b", state } })
  const circles = [2, 4, 6].flatMap((seconds) => failing(seconds, 41))
  const read = call(2, "Read", {}, true)
  expect(health({ state: "done", ...tree("merged") }, circles)).toBe("Done")
  expect(health({ state: "done", ...tree("merged"), ask: { question: "This deploys.", command: "deploy", recommended: "Yes", others: [] } }, read)).toBe("Waiting")
  expect(health({}, circles, 60)).toBe("In circles")
  expect(health({}, [start, ...read], 6)).toBe("Quiet")
  expect(health({}, [start, ...read], 5)).toBe("Steady")
  // Neither a long command nor a reply being written is quiet.
  expect(health({}, [start, ...bash(2, "npm run build")], 60)).toBe("Steady")
  expect(health({}, [start, ...read, at(9 * minute, { _tag: "text", text: "So" })], 10)).toBe("Steady")
  expect(health({ waiting: true }, [start, ...read, at(5, { _tag: "waiting", tasks: 1 })], 60)).toBe("Waiting")
  expect(health(tree("merging"), [start, ...read], 60)).toBe("Waiting")
  expect(health({}, [], 60)).toBe("Waiting")
  expect(health({ state: "failed" }, read)).toBe("Failed")
  expect(health({ state: "failed" }, circles)).toBe("Failed")
  expect(health({ state: "stopped" }, read)).toBe("Stopped")
  expect(healthOf({ state: "stopped" }, [prompt, ...read, at(5, { _tag: "failed", reason: "Stopped when the server restarted." })], began).reason).toBe("By a server restart")
  expect(health({ state: "done", ...tree("held") }, read)).toBe("Not merged")
  expect(health({ state: "done" }, read)).toBe("Finished")
})

it("is off its brief once it changed a file that the brief doesn't name, until its commander writes again", () => {
  const from = (text: string, files?: ReadonlyArray<string>) => [{ thread: "lead", turn: 1, at: began, text, ...(files && { files }) }]
  const asked = (more: Partial<Extract<TurnEvent, { _tag: "prompt" }>>): Entry => ({ at: 0, began, event: { _tag: "prompt", text: "Go", mode: "build", model: "default", ...more } })
  const edit = (path: string, ok = true): ReadonlyArray<Entry> => [
    at(2, { _tag: "tool", id: String(++calls), name: "Edit", detail: path, input: JSON.stringify({ file_path: path }) }), at(3, { _tag: "tool-done", id: String(calls), ok, output: "" })]
  const outside = (files: ReadonlyArray<string>, ...paths: ReadonlyArray<string>) => strayedIn([asked({ from: from("Job", files) }), ...paths.flatMap((path) => edit(path))])
  expect(outside(["src/theme.ts", "docs/", "test/*.ts"], "src/theme.ts", "docs/a/b.md", "test/a.ts", "/x/.adeptus-code/worktrees/f0/src/theme.ts")).toEqual([])
  expect(outside(["src/theme", "test/*.ts"], "src/theme.ts", "test/a/b.ts", "src/app.ts", "src/app.ts")).toEqual(["src/theme.ts", "test/a/b.ts", "src/app.ts"])
  // Without a list nothing is outside it. Nor is a file outside the project, such as a scratch note.
  expect([outside([], "src/app.ts"), outside(["."], "src/app.ts"), outside(["src/a.ts"], "/tmp/note")]).toEqual([[], [], []])
  const brief = asked({ from: from("Job", ["src/a.ts"]) })
  expect(strayedIn([brief, ...edit("src/b.ts", false)])).toEqual([])
  const strayed = [brief, start, ...edit("src/b.ts")]
  expect(pulseOf({ state: "running" }, strayed, began, new Map(), undefined)).toMatchObject({ bars: "o", health: { word: "Off its brief", reason: "Changed src/b.ts" } })
  // The bar stays, and the job still limits what it may change.
  const told = [...strayed, asked({ from: from("That one is fine.") }), ...edit("src/a.ts")]
  expect(pulseOf({ state: "running" }, told, began, new Map(), undefined)).toMatchObject({ bars: "oc", health: { word: "Steady" } })
  expect(strayedIn([...told, ...edit("src/c.ts")])).toEqual(["src/c.ts"])
})

it("keeps when each goal was last marked, and forgets one that was undone", () => {
  const brief: Entry = { at: 0, began, event: { _tag: "prompt", text: "Go", mode: "build", model: "default", from: [{ thread: "lead", turn: 1, at: began, text: "Job", goals: ["a", "b"] }] } }
  const mark = (seconds: number, goal: number, done: boolean) => at(seconds, { _tag: "goal", goal, done })
  expect(goalsOf([brief, mark(5, 1, true), mark(6, 2, true), mark(8, 1, false)])).toEqual([{ text: "a" }, { text: "b", done: began + 6000 }])
  expect(goalsOf([prompt])).toBeUndefined()
})

it("runs low once most of what its model can hold is used, as far as anyone told", () => {
  const using = (used: number, limit?: number) => at(3, { _tag: "tool", id: "u", name: "Read", detail: "", input: "", used, ...(limit && { limit }) })
  const health = (entries: ReadonlyArray<Entry>, limits = new Map<string, number>(), more: Partial<ThreadSummary> = {}) =>
    healthOf({ state: "running", ...more }, [prompt, start, ...entries], began + 4000, limits)
  expect(health([using(81, 100)])).toEqual({ word: "Running low", reason: "81% of memory used" })
  expect(health([using(79, 100)]).word).toBe("Steady")
  expect(health([using(81)]).word).toBe("Steady")
  expect(health([using(81)], new Map([["opus", 100]])).word).toBe("Running low")
  // Its commander hears of each trouble, also of those that its health doesn't name.
  const strayed = at(2, { _tag: "tool", id: "s", name: "Edit", detail: "src/b.ts", input: "" })
  const brief: Entry = { at: 0, began, event: { _tag: "prompt", text: "Go", mode: "build", model: "default", from: [{ thread: "lead", turn: 1, at: began, text: "Job", files: ["src/a.ts"] }] } }
  expect(troublesIn({ state: "running" }, [brief, start, strayed, using(85, 100)], began + 4000).map(({ word }) => word)).toEqual(["Off its brief", "Running low"])
  // What a turn said counts for the model it ran on, not for the one that runs since.
  const ended = at(4, { _tag: "done", ok: true, ms: 1, limit: 200 })
  expect(limitIn([prompt, start, ended, prompt, at(0, { _tag: "start", provider: "claude", model: "haiku", session: "s" })])).toEqual({ model: "opus", limit: 200 })
  // Its context was summed up since.
  expect(health([using(90, 100), using(20, 100)]).word).toBe("Steady")
  expect(health([using(90, 100)], new Map(), { state: "done" }).word).toBe("Finished")
})

it("draws a letter per action, and waits for the person while a question is open", () => {
  const entries = [prompt, start, ...call(2, "Read", {}, true), ...call(3, "Edit", {}, true), ...bash(4, "npm test", true), ...failing(5, 1), ...bash(6, "npm test")]
  const ask = { question: "Which?", recommended: "A", others: [] }
  expect(pulseOf({ state: "running" }, entries, began, new Map(), undefined)).toMatchObject({ bars: "rcpfr", count: 5 })
  expect(pulseOf({ state: "done", ask }, entries, began, new Map(), undefined).health).toMatchObject({ word: "Waiting", reason: "For an answer" })
  const many = pulseOf({ state: "running" }, [prompt, start, ...Array.from({ length: 50 }, (_, i) => call(i + 2, i < 49 ? "Read" : "Edit", {}, true)).flat()], began, new Map(), undefined)
  expect([many.count, many.bars.length, many.bars.at(-1)]).toEqual([50, 40, "c"])
  // The first failure counts, and what was done between them. What came before doesn't.
  const circling = [prompt, start, ...call(2, "Read", {}, true), ...failing(3, 1), ...call(4, "Edit", {}, true), ...failing(5, 2), ...failing(6, 3)]
  expect(pulseOf({ state: "running" }, circling, began, new Map(), undefined)).toMatchObject({ bars: "rfcff", circles: 4 })
  expect(pulseOf({ state: "running" }, circling.slice(0, -2), began, new Map(), undefined).circles).toBeUndefined()
})

it("says what each bar was, from the log alone", () => {
  const edit = (seconds: number, path: string, ok: boolean): ReadonlyArray<Entry> => [
    at(seconds, { _tag: "tool", id: String(++calls), name: "Edit", detail: path, input: JSON.stringify({ file_path: path, old_string: "a", new_string: "a\nb\nc" }) }),
    at(seconds + 2, { _tag: "tool-done", id: String(calls), ok, output: "" })]
  const brief: Entry = { at: 0, began, event: { _tag: "prompt", text: "Go", mode: "build", model: "default", from: [{ thread: "lead", turn: 1, at: began, text: "Job", files: ["src/a.ts"] }] } }
  const landed = at(40, { _tag: "landed", ok: false, reason: "", checks: [{ command: "npm run typecheck", ok: false, error: typeError(9).split("\n").at(-1) }] })
  const acts = actsOf([
    brief, start, ...edit(2, "src/a.ts", true), ...edit(5, "src/b.ts", false),
    ...failing(10, 1), ...failing(12, 2), ...bash(14, "npm run typecheck", true), ...failing(16, 3), ...failing(18, 4, "Another."), ...failing(20, 5, "Another."),
    ...bash(22, `/bin/zsh -lc "git status"`, true), at(30, { _tag: "done", ok: true, ms: 1 }), landed,
    { ...prompt, began: began + 60_000 }, ...bash(1, "npm test"),
  ])
  expect(acts[0]).toMatchObject({ verb: "Changed", code: "src/a.ts", at: began + 2000, took: 2, added: 3, removed: 1, turn: 1 })
  expect(acts[0]).not.toHaveProperty("outside")
  // An edit that failed changed no lines.
  expect(acts[1]).toMatchObject({ verb: "Tried to change", code: "src/b.ts", outside: 1 })
  expect(acts[1]).not.toHaveProperty("added")
  // A pass or another error starts the count again. The error keeps its place in the file.
  expect(acts.slice(2, 8).map(({ times }) => times)).toEqual([1, 2, undefined, 1, 1, 2])
  expect(acts[3]).toMatchObject({ code: "npm run typecheck", error: "src/a.ts(2,7): error TS2322: Type 'string' is not assignable to type 'Theme'." })
  expect([acts[8]!.verb, acts[8]!.code]).toEqual([undefined, "git status"])
  // The server ran this check, so no step of the thread shows it.
  expect(acts[9]).toMatchObject({ kind: "check", code: "npm run typecheck", ok: false, times: 1, turn: 1, step: undefined })
  expect(acts[10]).toMatchObject({ verb: "Running", code: "npm test", ok: undefined, at: began + 61_000, turn: 2 })
  // The numbers count everything, so a bar keeps its number as it moves left.
  // They reach past the 40 bars, since the strip on screen can be a little older.
  const many = actsOf([prompt, ...Array.from({ length: 70 }, (_, i) => call(i + 2, "Read", {}, true)).flat()])
  expect([many.length, many[0]!.number, many.at(-1)!.number]).toEqual([60, 10, 69])
})
