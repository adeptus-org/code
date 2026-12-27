import { expect, it } from "@effect/vitest"
import { foldedOf, groupsOf, heldReason, isShown, spentBy, tabsOf, tabState, tokenWords, took, untilNext, workedBy, workTime } from "./groups"
import type { ThreadSummary } from "./threads"
import { thread } from "../testing/threads.fake"

const row = (id: string, more: Partial<ThreadSummary> = {}) => ({ thread: { ...thread, id, ...more } })
const held = { branch: "builder/x", state: "held" as const }
const ask = { question: "Which?", recommended: "A", others: [] }
/** Each group as `name: lead(helpers)`, with the thread that asks for the crew, if any. */
const drawn = (...rows: ReadonlyArray<ReturnType<typeof row>>) =>
  groupsOf(rows).map(({ name, crews }) =>
    `${name}: ` + crews.map(({ lead, helpers, need, from }) => `${lead.thread.id}(${helpers.map(({ thread }) => thread.id).join()})${need ? "!" + from.id : ""}`).join(" "))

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
    const { listed, done } = foldedOf(Array.from(names) as Array<keyof typeof health>, (name) => health[name], (name) => name === shown)
    return [listed.join(""), done.join("")]
  }
  expect(fold("abcde")).toEqual(["abcde", ""])
  // Waiting and steady are both fine, so those keep the order they were started in.
  expect(fold("abcdef")).toEqual(["cae", "bdf"])
  expect(fold("abcdef", "b")).toEqual(["caeb", "df"])
})

it("says in a thread's tab what its crew needs from the person first, then the worst health, then how many work", () => {
  const tab = (health: Record<string, "Steady" | "In circles">, ...rows: ReadonlyArray<ReturnType<typeof row>>) =>
    groupsOf(rows).flatMap(({ crews }) => crews).map((crew) => {
      const { need, words } = tabState(crew, ({ id }) => health[id])
      return [crew.lead.thread.id, need ?? words]
    })
  const crew = [row("lead", { state: "running" }), row("a", { parent: "lead", state: "running" }), row("b", { parent: "lead", state: "running" })]
  // Each has its own state.
  expect(tab({ a: "In circles" }, ...crew, row("asks", { ask }))).toEqual([["asks", "question"], ["lead", "1 in circles"]])
  expect(tab({ a: "In circles" }, ...crew, row("c", { parent: "lead", ask }))).toEqual([["lead", "question"]])
  expect(tab({ a: "Steady", b: "Steady" }, ...crew)).toEqual([["lead", "2 helpers"]])
  expect(tab({}, row("quiet"))).toEqual([["quiet", ""]])
})

it("gives every conversation a tab, in the order they were started", () => {
  const rows = [row("new", { created: 9 }), row("lead", { created: 3 }), row("help", { parent: "lead", created: 4 }), row("old", { created: 1, inactive: true }), row("left", { parent: "gone", created: 5 })]
  const tabs = (rows: Parameters<typeof tabsOf>[0]) => tabsOf(rows).map(({ lead }) => lead.thread.id).join(" ")
  // A helper has none, unless its commander was deleted.
  expect(tabs(rows)).toBe("old lead left new")
  // The list is by activity and by what needs the person. Neither moves a tab.
  expect(tabs([row("old", { created: 1, ask, askedAt: 10 }), ...rows.slice(0, 3).reverse(), row("left", { parent: "gone", created: 5, state: "running" })])).toBe("old lead left new")
  // Two that started at once, or whose start isn't known, still have one order.
  expect([tabs([row("b"), row("a")]), tabs([row("a"), row("b")])]).toEqual(["a b", "a b"])
})

it("hides a closed tab until its conversation needs the person or is the open one", () => {
  const shown = (more: Partial<ThreadSummary>, open = false) => isShown(tabsOf([row("a", more)])[0]!, open)
  expect(shown({})).toBe(true)
  expect(shown({ closed: true })).toBe(false)
  expect(shown({ closed: true }, true)).toBe(true)
  expect(shown({ closed: true, ask })).toBe(true)
  expect(shown({ closed: true, state: "running" })).toBe(false)
})

it("tells work time from a second to many hours", () => {
  const [second, minute, hour] = [1000, 60_000, 3_600_000]
  expect([1, 59.9 * second, minute, 59.9 * minute, hour, hour + minute, 3 * hour + 10 * minute, 130 * hour].map((ms) => workTime(ms)))
    .toEqual(["1 s", "59 s", "1 min", "59 min", "1 h", "1 h 1 min", "3 h 10 min", "130 h"])
  expect([second, 61 * minute, 2 * hour + 5 * minute].map((ms) => workTime(ms, true))).toEqual(["1 second", "1 hour 1 minute", "2 hours 5 minutes"])
  // What is left until the words change.
  for (const ms of [1500, 59_999, 60_000, 90_001, hour - 1]) {
    expect(workTime(ms + untilNext(ms) - 1)).toBe(workTime(ms))
    expect(workTime(ms + untilNext(ms))).not.toBe(workTime(ms))
  }
})

it("rounds how long a turn lasted as it does its work", () => {
  expect([0.7, 59.9, 60, 200.4, 599.6, 600, 4500].map(took)).toEqual(["1 s", "59 s", "1 min", "3 min 20 s", "9 min 59 s", "10 min", "1 h 15 min"])
  expect(workTime(599_600)).toBe("9 min")
})

it("tells tokens from none to billions", () => {
  expect([0, 1, 999, 1000, 12_400, 999_499, 999_500, 1_000_000, 1_240_000, 99_940_000, 99_960_000, 148_300_000].map((tokens) => tokenWords(tokens)))
    .toEqual(["0 tokens", "1 token", "999 tokens", "1k tokens", "12k tokens", "999k tokens", "1M tokens", "1M tokens", "1.2M tokens", "99.9M tokens", "100M tokens", "148M tokens"])
  expect([999_499_999, 999_500_000, 2_451_000_000].map((tokens) => tokenWords(tokens))).toEqual(["999M tokens", "1B tokens", "2.5B tokens"])
  expect(tokenWords(2_451_000_000, true)).toBe("2.5 billion tokens")
  expect([940, 12_400, 1_240_000].map((tokens) => tokenWords(tokens, true))).toEqual(["940 tokens", "12 thousand tokens", "1.2 million tokens"])
})

it("adds up what helpers worked and used, those at work until now, and the cache only when all of them tell it", () => {
  const ended = { worked: 60_000, tokens: 1000, cached: 900 }
  const works = { worked: 5000, workingSince: 100_000, tokens: 500, cached: 400 }
  const idle = { worked: 0, tokens: 0 }
  const all = spentBy([ended, works, idle, {}])!
  expect(all).toEqual({ worked: 65_000, since: [100_000], tokens: 1500, cached: 1300 })
  expect(workedBy(all, 130_000)).toBe(95_000)
  // A clock that is behind takes nothing away.
  expect([workedBy(all, 90_000), workedBy(all, undefined)]).toEqual([65_000, 65_000])
  expect(spentBy([ended, { worked: 1, tokens: 10 }])).toMatchObject({ tokens: 1010, cached: undefined })
  // One that hasn't started has nothing to show.
  expect(spentBy([idle, {}])).toBeUndefined()
  expect(spentBy([{ worked: 0, workingSince: 1, tokens: 0 }])).toBeDefined()
})
