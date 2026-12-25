import { expect, it } from "@effect/vitest"
import { describeStep, stepsSentence } from "./step"
import type { Step } from "./turn"

const step = (name: string, detail = "", state: Step["state"] = "done"): Step => ({ id: crypto.randomUUID(), name, detail, at: 0, ended: 1, state, input: "" })

it("tells a turn's steps in one sentence, counting each file once", () => {
  expect(stepsSentence([step("Read", "a.ts"), step("Read", "b.ts"), step("Read", "a.ts"), step("Grep"), step("Edit", "a.ts"), step("Write", "a.ts"), { ...step("Bash", "npm test", "failed"), output: "1 failed" }]))
    .toBe("Read 2 files, searched, edited 1, ran 1 command, 1 failed")
  // One that ended with its turn, as when someone stops it, has no result.
  expect(stepsSentence([step("Bash", "npm test", "failed")])).toBe("Ran 1 command")
  // A refused edit changed nothing, so it doesn't count as an edited file.
  const refused = { ...step("Edit", "b.ts", "failed"), output: "Adeptus Code did not change this. Another helper works here." }
  expect(stepsSentence([step("Edit", "a.ts"), refused])).toBe("Edited 1 file, 1 edit refused")
  expect(stepsSentence([refused])).toBe("1 edit refused")
  // Without files read first, "edited 2" would leave open what was edited.
  expect(stepsSentence([step("Edit", "a.ts"), step("Edit", "b.ts"), step("Read", "c.ts")])).toBe("Edited 2 files, read 1 file")
  expect(stepsSentence([step("mcp__adeptus-code__create_thread"), step("mcp__adeptus-code__create_thread"), step("mcp__adeptus-code__send_message"), step("Skill")]))
    .toBe("Started 2 helpers, sent 1 message, used 1 other tool")
})

it("names the DevTools tool that was called, and where it went, the same for both agents", () => {
  const titled = (name: string, input: object) => describeStep({ ...step(name, JSON.stringify(input)), input: JSON.stringify(input) }).title
  expect(titled("mcp__adeptus__navigate", { href: "/inbox" })).toBe("Navigate · /inbox")
  expect(titled("mcp__adeptus-code__devtools", { tool: "navigate", arguments: { href: "/inbox" } })).toBe("Navigate · /inbox")
  expect(titled("mcp__adeptus-code__devtools", { tool: "get_bottleneck" })).toBe("Get bottleneck")
  expect(titled("mcp__adeptus-code__devtools", {})).toBe("List tools")
})
