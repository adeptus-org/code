import { expect, it } from "@effect/vitest"
import { toolsFor } from "../server/agents/agent.server"
import { aboutJob, alsoOf, builtInJobs, changeJob, completeJobs, isAway, issuesOf, jobLimits, newJobId, sameJobs, withChanges } from "./crew"
import { standingInstructions } from "../server/agents/instructions.server"
import type { Jobs } from "./threads"

const told = (jobs: Jobs) => standingInstructions(toolsFor("build", false), undefined, jobs)
const turned = (...off: ReadonlyArray<string>) => builtInJobs.map((job) => ({ ...job, on: !off.includes(job.id) }))

it("keeps what a person set of the built-in jobs, and always has a model for the tester", () => {
  const [builder, tester] = builtInJobs
  const own = { id: "mine", name: "Mine", does: "Something else.", on: true, may: "read", starts: "merge" } as const
  const { runs: _, ...bare } = tester!
  const jobs = completeJobs([own, { ...bare, on: false, may: "change" }, { ...builder!, name: "Old name", runs: { model: "opus", effort: "low" } }])
  expect(jobs.map(({ id }) => id)).toEqual(["builder", "tester", "reviewer", "mine"])
  expect(jobs[0]).toMatchObject({ name: "Builder", runs: { model: "claude-opus-5-6", effort: "low" } })
  expect(jobs[1]).toEqual({ ...tester, on: false })
  expect(completeJobs([])).toEqual(builtInJobs)
})

it("says whose model another one is, by the jobs that are on", () => {
  const set = (id: string, model: Jobs[number]["runs"]) => (job: Jobs[number]) => job.id === id ? { ...job, runs: model } : job
  const jobs = builtInJobs.map(set("builder", { model: "opus", effort: "high" }))
  expect(alsoOf("claude-opus-5-6", "tester", jobs, "sonnet")).toBe("your builder")
  expect(alsoOf("claude-opus-5-6", "tester", jobs, "default")).toBe("commander, builder")
  expect(alsoOf("claude-opus-5-6", "commander", jobs, "default")).toBe("your builder")
  expect(alsoOf("claude-opus-5-6", "tester", jobs.map((job) => ({ ...job, on: false })), "sonnet")).toBe("")
  expect(alsoOf("haiku", "builder", jobs, "sonnet")).toBe("")
})

it("knows a model that can't be used by its plan, and says what a job of the person's own does", () => {
  const providers = { claude: true, codex: true }
  expect(isAway("gpt-6.3-astra", { providers: { claude: true, codex: false } })).toBe(true)
  expect(isAway("gpt-6.3-astra", { providers, plans: { codex: "disconnected" } })).toBe(true)
  expect(isAway("sonnet", { providers, plans: { codex: "disconnected" } })).toBe(false)
  // A plan that doesn't answer, or hasn't yet, may still work.
  expect([isAway("sonnet", { providers }), isAway("sonnet", { providers, plans: { claude: "unanswered" } })]).toEqual([false, false])
  expect(builtInJobs.map(aboutJob)).not.toEqual(builtInJobs.map(({ does }) => does))
  expect(aboutJob({ id: "mine", does: "Translates." })).toBe("Translates.")
})

it("changes only what is given of a job", () => {
  const set = changeJob(builtInJobs, "tester", { model: "gpt-6.2-sol" })
  const jobs = "jobs" in set ? set.jobs : []
  expect(jobs[1]).toMatchObject({ on: true, runs: { model: "gpt-6.2-sol", effort: "medium" } })
  expect(sameJobs(jobs, builtInJobs)).toBe(false)
  const back = changeJob(jobs, "tester", { model: "claude-sonnet-5-6" })
  expect("jobs" in back && sameJobs(back.jobs, builtInJobs)).toBe(true)
  expect(changeJob(builtInJobs, "gone", { on: true })).toHaveProperty("refused")
})

it("tells a commander which jobs are on, and what to do without a builder or a tester", () => {
  const usual = told(builtInJobs)
  expect(usual).toContain('"builder" (Builder)')
  expect(usual).toContain("The user set its model: claude-sonnet-5-6 at medium effort.")
  expect(usual).toContain("These jobs are off: Reviewer.")
  expect(usual).toContain("Start it once, when all the builders are done")
  expect(usual).toContain("go to one builder each, at the same time")
  const home = { cwd: "/w", root: "/r", branch: "mine", target: "main" } as Parameters<typeof standingInstructions>[1]
  const branched = standingInstructions(toolsFor("build", false), home, builtInJobs)
  expect(branched).toContain("Several builders work one after another, in the order of your plan")
  expect(branched).not.toContain("at the same time.")
  expect(usual).toContain("Keep a test as small as the change")
  expect(told(turned("builder"))).toContain("There is no builder, so make larger changes yourself too")
  expect(told(turned("builder"))).toContain("Fix what the test finds yourself")
  expect(told(turned("tester"))).toContain("There is no tester")
  expect(told(turned())).toContain('"reviewer" (Reviewer)')
  const none = told(turned("builder", "tester", "reviewer"))
  expect(none).toContain("turned off every job")
  expect(none).not.toContain("start one tester")
})

it("adds, changes and deletes a job of the person's own, and only that", () => {
  const words = { name: "Design check", does: "Compare it.", may: "read", starts: "merge" } as const
  const added = withChanges(builtInJobs, { "own-1": { words, model: "sonnet", effort: "high", on: false } })
  expect(added.at(-1)).toEqual({ id: "own-1", ...words, on: false, runs: { model: "sonnet", effort: "high" } })
  const saved = completeJobs(added)
  expect(sameJobs(saved, added)).toBe(true)
  // A change of its words keeps its switch and its model.
  expect(withChanges(saved, { "own-1": { words: { ...words, name: "DESIGN check" } } }).at(-1)).toMatchObject({ name: "DESIGN check", on: false, runs: { model: "sonnet" } })
  expect(withChanges(saved, { "own-1": { words, gone: true } })).toEqual(builtInJobs)
  expect(changeJob(saved, "tester", { gone: true })).toHaveProperty("refused")
  expect(changeJob(saved, "tester", { words })).toHaveProperty("refused")
  expect(issuesOf(saved, undefined, { name: " design  CHECK", does: "x" })).toEqual({ name: "This crew already has a job called Design check." })
  expect(issuesOf(saved, "own-1", words)).toEqual({})
  expect(issuesOf(saved, undefined, { name: "commander", does: "x" }).name).toContain("Commander")
  expect(issuesOf(saved, undefined, { name: "a".repeat(jobLimits.name + 1), does: "x".repeat(jobLimits.does + 1) })).toEqual({ name: expect.stringContaining("It has 41."), does: expect.stringContaining("It has 2001.") })
  expect([newJobId("Übersicht & Läufe"), newJobId("日本")]).toEqual([expect.stringMatching(/^ubersicht-laufe-\w{6}$/), expect.stringMatching(/^job-\w{6}$/)])
  expect(told(added.map((job) => ({ ...job, on: true })))).toContain("<users_own_words>\nCompare it.\n</users_own_words>")
})

it("puts what a person changed over the usual crew, also when that is another one by then", () => {
  const changes = { reviewer: { on: true }, builder: { model: "sonnet", effort: "high" }, tester: { model: "commander" }, gone: { on: true } } as const
  const jobs = withChanges(builtInJobs, changes)
  expect(jobs.map(({ id, on, runs }) => [id, on, runs])).toEqual([
    ["builder", true, { model: "sonnet", effort: "high" }],
    // A tester's model is always set, so that change can't be.
    ["tester", true, { model: "claude-sonnet-5-6", effort: "medium" }],
    ["reviewer", true, undefined],
  ])
  const other = withChanges(builtInJobs, { builder: { on: false, model: "haiku", effort: "low" }, reviewer: { model: "haiku", effort: "low" } })
  expect(withChanges(other, changes).map(({ on, runs }) => [on, runs?.model])).toEqual([[false, "sonnet"], [true, "claude-sonnet-5-6"], [true, "haiku"]])
  expect(withChanges(other, {})).toEqual(other)
})
