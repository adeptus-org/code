import { expect, it } from "@effect/vitest"
import { answeredOf, calledOf, describeStep, editsOf, type Step, stepsSentence } from "./step"

const step = (name: string, detail = "", state: Step["state"] = "done", input = "", output?: string): Step =>
  ({ id: crypto.randomUUID(), name, at: 0, ended: 1, state, ...calledOf({ name, detail, input }), answered: output === undefined ? undefined : answeredOf(output) })

it("tells a turn's steps in one sentence, counting each file once", () => {
  expect(stepsSentence([step("Read", "a.ts"), step("Read", "b.ts"), step("Read", "a.ts"), step("Grep"), step("Edit", "a.ts"), step("Write", "a.ts"), step("Bash", "npm test", "failed", "", "1 failed")]))
    .toBe("Read 2 files, searched, edited 1, ran 1 command, 1 failed")
  // One that ended with its turn, as when someone stops it, has no result.
  expect(stepsSentence([step("Bash", "npm test", "failed")])).toBe("Ran 1 command")
  // A refused edit changed nothing, so it doesn't count as an edited file.
  const refused = step("Edit", "b.ts", "failed", "", "Adeptus Code did not change this. Another helper works here.")
  expect(stepsSentence([step("Edit", "a.ts"), refused])).toBe("Edited 1 file, 1 edit refused")
  expect(stepsSentence([refused])).toBe("1 edit refused")
  // Without files read first, "edited 2" would leave open what was edited.
  expect(stepsSentence([step("Edit", "a.ts"), step("Edit", "b.ts"), step("Read", "c.ts")])).toBe("Edited 2 files, read 1 file")
  expect(stepsSentence([step("mcp__adeptus-code__create_thread"), step("mcp__adeptus-code__create_thread"), step("mcp__adeptus-code__send_message"), step("Skill")]))
    .toBe("Started 2 helpers, sent 1 message, used 1 other tool")
})

it("names the DevTools tool that was called, and where it went, the same for both agents", () => {
  const titled = (name: string, input: object) => describeStep({ name, detail: JSON.stringify(input), state: "done", input: JSON.stringify(input) }).title
  expect(titled("mcp__adeptus__navigate", { href: "/inbox" })).toBe("Navigate · /inbox")
  expect(titled("mcp__adeptus-code__devtools", { tool: "navigate", arguments: { href: "/inbox" } })).toBe("Navigate · /inbox")
  expect(titled("mcp__adeptus-code__devtools", { tool: "get_bottleneck" })).toBe("Get bottleneck")
  expect(titled("mcp__adeptus-code__devtools", {})).toBe("List tools")
})

it("counts what an edit changed from its input, or from an answer that lists patches", () => {
  const input = JSON.stringify({ file_path: "/w/a.ts", old_string: "one\ntwo\n", new_string: "1\n2\n3" })
  expect(editsOf(step("Edit", "a.ts", "done", input, "The file was updated."))).toEqual([{ path: "a.ts", added: 3, removed: 2 }])
  // One that failed or still runs changed nothing.
  expect(editsOf(step("Edit", "a.ts", "failed", input, "No match"))).toEqual([])
  expect(editsOf(step("Edit", "a.ts", "running", input))).toEqual([])
  const patches = (...diffs: ReadonlyArray<string>) => JSON.stringify(diffs.map((diff, at) => ({ path: "p" + at, diff })))
  // What it did in the end counts, not what it set out to do.
  expect(editsOf(step("Edit", "[", "done", patches("+a"), patches("--- p0\n+++ p0\n+a\n+b\n-c", " same", "-d"))))
    .toEqual([{ path: "p0", added: 2, removed: 1 }, { path: "p2", added: 0, removed: 1 }])
  expect(editsOf(step("Edit", "[", "done", patches("+a"), patches()))).toEqual([])
})

it("counts the numbered lines of an answer, and says when it was cut short", () => {
  expect(answeredOf("  9\ta\n 10\tb\n")).toEqual({ lines: 2 })
  expect(answeredOf("1\ta\n… cut short")).toEqual({ lines: 1, more: true })
  expect(answeredOf("")).toEqual({})
})
