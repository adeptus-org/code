import { expect, it } from "@effect/vitest"
import { actionsOf, circlesIn, healthOf, pulseOf } from "./health"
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
  expect(health({ state: "done", ...tree("held") }, read)).toBe("Not merged")
  expect(health({ state: "done" }, read)).toBe("Finished")
})

it("runs low once most of what its model can hold is used, as far as anyone told", () => {
  const using = (used: number, limit?: number) => at(3, { _tag: "tool", id: "u", name: "Read", detail: "", input: "", used, ...(limit && { limit }) })
  const health = (entries: ReadonlyArray<Entry>, limits = new Map<string, number>(), more: Partial<ThreadSummary> = {}) =>
    healthOf({ state: "running", ...more }, [prompt, start, ...entries], began + 4000, limits)
  expect(health([using(81, 100)])).toEqual({ word: "Running low", reason: "81% of memory used" })
  expect(health([using(79, 100)]).word).toBe("Steady")
  expect(health([using(81)]).word).toBe("Steady")
  expect(health([using(81)], new Map([["opus", 100]])).word).toBe("Running low")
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
