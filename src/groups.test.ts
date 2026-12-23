import { expect, it } from "@effect/vitest"
import { foldedOf, groupsOf, heldReason, tabOf } from "./groups"
import type { ThreadSummary } from "./threads"
import { thread } from "./threads.fake"

const row = (id: string, more: Partial<ThreadSummary> = {}) => ({ thread: { ...thread, id, ...more } })
const held = { branch: "builder/x", state: "held" as const }
const ask = { question: "Which?", recommended: "A", others: [] }
/** Each group as `name: lead(helpers)`, with the thread that asks for the crew, if any. */
const drawn = (...rows: ReadonlyArray<ReturnType<typeof row>>) =>
  groupsOf(rows).map(({ name, crews }) =>
    `${name}: ` + crews.map(({ lead, helpers, need, from }) => `${lead.thread.id}(${helpers.map(({ thread }) => thread.id)})${need ? "!" + from.id : ""}`).join(" "))

it("moves a crew as one block, to the group of its commander", () => {
  expect(drawn(
    row("solo"),
    row("tests", { parent: "lead", created: 3, state: "running" }),
    row("old", { inactive: true }),
    row("saved", { parent: "lead", created: 2, worktree: held }),
    row("busy", { state: "running" }),
    row("form", { parent: "lead", created: 1 }),
    row("lead"),
    row("asks", { ask }),
  )).toEqual(["needs: asks()!asks", "working: lead(form,saved,tests) busy()", "recent: solo()", "inactive: old()"])
})

it("counts a thread as needing the person only while they can act on it", () => {
  // Its question shows once the turn that asked it ends. A question never goes stale; a failure does.
  expect(drawn(row("a", { ask, state: "running" }), row("b", { ask, inactive: true }), row("c", { state: "failed", inactive: true })))
    .toEqual(["needs: b()!b", "working: a()", "inactive: c()"])
  // Work that was sent back is being fixed, and a person who stopped a turn knows it.
  expect(drawn(row("a", { worktree: held, state: "running" }), row("b", { worktree: held, state: "stopped" })))
    .toEqual(["working: a()", "recent: b()"])
  // A commander that waits for its helpers is still at work.
  expect(drawn(row("a", { helpers: 1 }))).toEqual(["working: a()"])
})

it("has a commander ask for its helpers, and see to their other trouble itself", () => {
  const crew = (commander: Partial<ThreadSummary>, helper: Partial<ThreadSummary>) => drawn(row("lead", commander), row("help", { parent: "lead", ...helper }))
  for (const trouble of [{ state: "failed" as const }, { worktree: held }]) {
    expect(crew({ state: "running" }, trouble)).toEqual(["working: lead(help)"])
    expect(crew({}, trouble)).toEqual(["recent: lead(help)"])
  }
  // It can't approve a command, so that never waits for it.
  const command = { ask: { ...ask, command: "npm publish" }, askedAt: 5 }
  expect(crew({ state: "running" }, command)).toEqual(["needs: lead(help)!help"])
  // The oldest request comes first, before a failure of its own.
  expect(crew({ ask, askedAt: 4 }, command)).toEqual(["needs: lead(help)!lead"])
  expect(crew({ ask, askedAt: 6 }, command)).toEqual(["needs: lead(help)!help"])
  expect(crew({ state: "failed" }, command)).toEqual(["needs: lead(help)!help"])
  expect(crew({}, { ...command, state: "running" })).toEqual(["working: lead(help)"])
})

it("lists a helper on its own once its commander is deleted", () => {
  expect(drawn(row("a", { parent: "gone", state: "failed" }))).toEqual(["needs: a()!a"])
})

it("says in a few words why work was held back", () => {
  expect(heldReason("`npm run typecheck` failed:\n> tsc --noEmit\n\nsrc/a.ts(4,7): error TS2322: No.\nsrc/b.ts(1,1): error TS1."))
    .toEqual({ why: "Type check failed", command: "npm run typecheck", line: "src/a.ts(4,7): error TS2322: No." })
  expect(heldReason("`npm test` did not finish in 10 minutes.")).toEqual({ why: "Tests did not finish", command: "npm test", line: undefined })
  expect(heldReason("It conflicts with main in src/app.ts. The conflict markers are in its worktree.")).toEqual({ why: "It conflicts with main in src/app.ts" })
})

it("folds what is done in a crew of more than five, the least healthy first, but not the one on screen", () => {
  const health = { a: "Steady", b: "Done", c: "In circles", d: "Finished", e: "Waiting", f: "Done" } as const
  const fold = (names: string, shown = "") => {
    const { listed, done } = foldedOf([...names] as Array<keyof typeof health>, (name) => health[name], (name) => name === shown)
    return [listed.join(""), done.join("")]
  }
  expect(fold("abcde")).toEqual(["abcde", ""])
  // Waiting and steady are both fine, so those keep the order they were started in.
  expect(fold("abcdef")).toEqual(["cae", "bdf"])
  expect(fold("abcdef", "b")).toEqual(["caeb", "df"])
})

it("says in the project's tab what needs the person first, then the worst health, then how many work", () => {
  const tab = (health: Record<string, "Steady" | "In circles">, ...rows: ReadonlyArray<ReturnType<typeof row>>) => {
    const { need, at, words } = tabOf(groupsOf(rows), ({ id }) => health[id])
    return [need, at?.lead.thread.id, words]
  }
  const crew = [row("lead", { state: "running" }), row("a", { parent: "lead", state: "running" }), row("b", { parent: "lead", state: "running" })]
  // The one that has waited longest.
  expect(tab({ a: "In circles" }, ...crew, row("new", { ask, askedAt: 2 }), row("old", { ask, askedAt: 1 }))).toEqual(["question", "old", ""])
  expect(tab({ a: "Steady", b: "In circles" }, ...crew)).toEqual([undefined, undefined, "1 in circles"])
  expect(tab({ a: "Steady", b: "Steady" }, ...crew)).toEqual([undefined, undefined, "2 helpers"])
  expect(tab({}, row("quiet"))).toEqual([undefined, undefined, ""])
})
