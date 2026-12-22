import { expect, it } from "@effect/vitest"
import { groupsOf, heldReason } from "./groups"
import type { ThreadSummary } from "./threads"
import { thread } from "./threads.fake"

const row = (id: string, more: Partial<ThreadSummary> = {}) => ({ thread: { ...thread, id, ...more } })
const held = { branch: "builder/x", state: "held" as const }
const ask = { question: "Which?", recommended: "A", others: [] }
/** Each group as `name count: lead(helpers)!most urgent member`. */
const drawn = (...rows: ReadonlyArray<ReturnType<typeof row>>) =>
  groupsOf(rows).map(({ name, count, crews }) =>
    `${name} ${count}: ` + crews.map(({ lead, helpers, urgent }) => `${lead.thread.id}(${helpers.map(({ thread }) => thread.id)})!${urgent.thread.id}`).join(" "))

it("moves a crew as one block to the group of its most urgent member", () => {
  expect(drawn(
    row("solo"),
    row("tests", { parent: "lead", created: 3, state: "running" }),
    row("old", { inactive: true }),
    row("saved", { parent: "lead", created: 2, worktree: held }),
    row("busy", { state: "running" }),
    row("form", { parent: "lead", created: 1 }),
    row("lead"),
    row("asks", { ask }),
  )).toEqual([
    // Two threads need the person, though the group holds five.
    "needs 2: lead(form,saved,tests)!saved asks()!asks",
    "working 1: busy()!busy",
    "recent 1: solo()!solo",
    "inactive 1: old()!old",
  ])
})

it("counts a thread as needing the person only while they can act on it", () => {
  // Its question shows once the turn that asked it ends. A question never goes stale; a failure does.
  expect(drawn(row("a", { ask, state: "running" }), row("b", { ask, inactive: true }), row("c", { state: "failed", inactive: true })))
    .toEqual(["needs 1: b()!b", "working 1: a()!a", "inactive 1: c()!c"])
  // Work that was sent back is being fixed, and a person who stopped a turn knows it.
  expect(drawn(row("a", { worktree: held, state: "running" }), row("b", { worktree: held, state: "stopped" })))
    .toEqual(["working 1: a()!a", "recent 1: b()!b"])
  // A commander that waits for its helpers is still at work.
  expect(drawn(row("a", { helpers: 1 }))).toEqual(["working 1: a()!a"])
})

it("leaves a helper's trouble to its commander until the commander has stopped", () => {
  const crew = (commander: Partial<ThreadSummary>, helper: Partial<ThreadSummary>) => drawn(row("lead", commander), row("help", { parent: "lead", ...helper }))
  const working = ["working 1: lead(help)!lead"]
  const needs = ["needs 1: lead(help)!help"]
  for (const trouble of [{ state: "failed" as const }, { worktree: held }]) {
    expect(crew({ state: "running" }, trouble)).toEqual(working)
    // The commander continues when its other helpers end, so it may still see to this one.
    expect(crew({ helpers: 1 }, trouble)).toEqual(working)
    expect(crew({}, trouble)).toEqual(needs)
    // A commander that failed or was stopped won't see to anything.
    expect(crew({ state: "stopped" }, trouble)).toEqual(needs)
  }
  // Its commander can't approve a command, so that never waits.
  expect(crew({ state: "running" }, { ask: { ...ask, command: "npm publish" } })).toEqual(needs)
})

it("lists a helper on its own once its commander is deleted", () => {
  expect(drawn(row("a", { parent: "gone", state: "failed" }))).toEqual(["needs 1: a()!a"])
})

it("says in a few words why work was held back", () => {
  expect(heldReason("`npm run typecheck` failed:\n> tsc --noEmit\n\nsrc/a.ts(4,7): error TS2322: No.\nsrc/b.ts(1,1): error TS1."))
    .toEqual({ why: "Type check failed", command: "npm run typecheck", line: "src/a.ts(4,7): error TS2322: No." })
  expect(heldReason("`npm test` did not finish in 10 minutes.")).toEqual({ why: "Tests did not finish", command: "npm test", line: undefined })
  expect(heldReason("It conflicts with main in src/app.ts. The conflict markers are in its worktree.")).toEqual({ why: "It conflicts with main in src/app.ts" })
})
