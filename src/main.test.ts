import { expect, it } from "@effect/vitest"
import { changedBy, distance, holdOf, mergeWords } from "./main"
import type { Conversation } from "./threads"

const conversation = (more: Partial<Conversation> = {}): Conversation => ({ branch: "a-branch", target: "main", state: "ready", head: "h", ahead: 6, behind: 1, tries: 0, merges: [], left: [], ...more })

it("says how far a branch is from the main one", () => {
  expect(distance({ ahead: 6, behind: 1 }, "main")).toBe("6 commits ahead of main, 1 behind")
  expect(distance({ ahead: 1, behind: 0 }, "trunk")).toBe("1 commit ahead of trunk")
  expect(distance({ ahead: 0, behind: 0 }, "main")).toBe("Even with main")
  expect(distance({ ahead: 0, behind: 2 }, "main")).toBe("0 commits ahead of main, 2 behind")
  expect(distance({}, "main")).toBe("")
})

it("says in a few words why work is held back", () => {
  expect(holdOf("It conflicts with main in src/diff.ts. The conflict markers are in its worktree: resolve them.")).toEqual({ why: "Conflict with main in src/diff.ts" })
  expect(holdOf("It conflicts with main in a.ts, b.ts.")).toEqual({ why: "Conflict with main in a.ts, b.ts" })
  expect(holdOf("`npm test` failed:\n> x\nerror TS1: No.")).toEqual({ why: "Tests failed", line: "error TS1: No." })
  expect(holdOf("It was stopped.")).toEqual({ why: "It was stopped", line: undefined })
})

it("says why a conversation can't be merged, or what the merge does", () => {
  const words = (more: Partial<Conversation>, files = 5, crewed = true, left: ReadonlyArray<string> = []) => mergeWords(conversation(more), "main", { files, crewed, left })
  expect(words({ state: "working" })).toBe("5 files changed by this conversation. You can merge once the crew is done.")
  expect(words({ state: "working" }, 1, false)).toBe("1 file changed by this conversation. You can merge once it is done.")
  expect(words({ state: "working", ahead: undefined }, 0)).toBe("Reading its branch…")
  expect(words({ state: "ready" }, 5, true, ["One", "Two", "Three"])).toBe("5 files changed by this conversation. The checks passed on its branch. Not in it: the work of One, Two and Three.")
  expect(words({ state: "held", why: "It conflicts with main in src/diff.ts." })).toContain("You can't merge it yet. Conflict with main in src/diff.ts.")
  expect(words({ state: "merged" }, 0)).toBe("Everything it changed is on main.")
  expect(words({ state: "unchanged" }, 0)).toBe("There is nothing to merge.")
  expect(words({ state: "ready", away: true })).toContain("You put it away.")
})

it("names the helper that changed a file, or how many did", () => {
  expect([changedBy([]), changedBy(["Form"]), changedBy(["Form", "Tests"])]).toEqual(["", "Form", "2 helpers"])
})
