import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Clock, Effect, Option } from "effect"
import { expect } from "@effect/vitest"
import { builtInJobs } from "../../model/crew"
import { live } from "../../testing/live.fake"
import type { Jobs, PlanStates, ThreadSummary } from "../../model/threads"
import { build, commits, conversing, reach, rests, stands, type Turns } from "../../testing/worktree.fake"

// What happens when a Claude or ChatGPT plan ran out, or isn't connected.

const of = (turns: Turns, id: string) => Effect.suspend(() => Option.getOrThrow(turns.get(id)))
const inSeconds = (seconds: number) => Effect.map(Clock.currentTimeMillis, (now) => Math.ceil(now / 1000) + seconds)
const status = (cwd: string) => execFileSync("git", ["status", "--porcelain"], { cwd, encoding: "utf8" }).trim()
const isCut = ({ state, limit }: ThreadSummary) => state === "failed" && limit !== undefined
const done = ({ state }: ThreadSummary) => state === "done"

live("cuts a builder off without a loss when its plan runs out, and has it go on by itself once that is back", () =>
  Effect.gen(function* () {
    const { start, call, received, release, runOut, mend } = yield* conversing
    yield* Effect.promise(() => writeFile(mend, "git add -A; git commit -qm half"))
    const { turns, shutdown } = yield* start()
    const lead = yield* turns.start("Lead it\nHOLD", build)
    const leading = yield* call("Lead it")
    const until = yield* inSeconds(14)
    yield* runOut(["sonnet"], until)
    const one = yield* turns.create(leading.token, { title: "One", job: "builder", model: "sonnet", brief: `${commits("one.txt")}\nSH echo half > half.txt\nBuild one` })
    const two = yield* turns.create(leading.token, { title: "Two", job: "builder", brief: commits("two.txt") + "\nBuild two" })
    const cut = yield* reach(turns, one.id, isCut)
    expect(cut).toMatchObject({ failure: "Your Claude plan ran out.", stuck: true, limit: { provider: "claude", until: until * 1000 }, pulse: { health: { word: "Waiting", reason: "For the Claude plan" } } })
    expect(yield* turns.limits).toMatchObject([{ provider: "claude", until: until * 1000 }])
    // What it did stays, committed or not, and nobody else starts in the worktree.
    expect([existsSync(join(leading.cwd, "one.txt")), status(leading.cwd)]).toEqual([true, "?? half.txt"])
    expect(yield* of(turns, two.id)).toMatchObject({ inLine: { place: 1, thread: one.id, why: "stuck" } })
    // The commander can't pick another model by itself.
    expect((yield* Effect.flip(turns.changeModel(leading.token, one.id, "gpt-6.2-sol"))).message).toContain("the user decides this")

    // Its commander's plan is the same, and says so when its own turn comes.
    yield* release(leading)
    expect(yield* reach(turns, lead, (thread) => isCut(thread) && stands("held")(thread))).toMatchObject({ failure: "Your Claude plan ran out.", conversation: { state: "held", why: "The Claude plan ran out.", limit: { until: until * 1000 } } })
    expect((yield* received).some(({ prompt }) => prompt.includes("Results from"))).toBe(false)

    // A restart forgets nothing of this.
    yield* shutdown
    const again = (yield* start()).turns
    expect(yield* again.limits).toMatchObject([{ provider: "claude", until: until * 1000 }])
    yield* runOut()
    yield* reach(again, one.id, ({ turns }) => turns > 1)
    expect(yield* Clock.currentTimeMillis).toBeGreaterThanOrEqual(until * 1000)
    yield* reach(again, two.id, done)
    expect((yield* received).some(({ prompt }) => prompt.includes("your plan ran out and is back now") && prompt.includes("Build one"))).toBe(true)
    // It left a file, so it got its work back, which was its first try.
    const prompts = (yield* received).map(({ prompt }) => prompt)
    expect(prompts.some((prompt) => prompt.includes("try 1 of 3"))).toBe(true)
    expect(yield* again.limits).toEqual([])
  }), 120_000)

live("tells the commander once of a helper that can't start, and starts it on the model that the person picks", () =>
  Effect.gen(function* () {
    const { start, call, received, release, runOut } = yield* conversing
    const { turns } = yield* start()
    const lead = yield* turns.start("Lead it\nHOLD", build)
    const leading = yield* call("Lead it")
    // Nobody knows until when, and only for this one model.
    yield* runOut(["haiku"], undefined, "seven_day_new")
    const one = yield* turns.create(leading.token, { title: "One", job: "builder", model: "haiku", mode: "plan", brief: "Read one" })
    yield* reach(turns, one.id, isCut)
    expect(yield* turns.limits).toMatchObject([{ provider: "claude", models: ["haiku"] }])
    const two = yield* turns.create(leading.token, { title: "Two", job: "builder", model: "haiku", brief: commits("two.txt") + "\nBuild two" })
    expect(two.note).toContain("NOT at work")
    expect(two.note).toContain("Claude plan ran out of Haiku. Nobody knows when it is back.")
    expect(two.note).toContain("ask_user")
    expect(yield* of(turns, two.id)).toMatchObject({ state: "running", inLine: { place: 1, why: "plan" }, limit: { models: ["haiku"] }, pulse: { health: { word: "Waiting", reason: "For the Claude plan" } } })
    // One that needs no place in the line isn't started either.
    const three = yield* turns.create(leading.token, { title: "Three", job: "builder", model: "haiku", mode: "plan", brief: "Read three" })
    expect(three.note).toContain("NOT at work")
    yield* reach(turns, three.id, isCut)
    expect((yield* received).filter(({ prompt }) => /Build two|Read three/.test(prompt))).toEqual([])

    yield* release(leading)
    const told = yield* call("Results from the threads")
    expect(told.prompt).toContain(`"One" (thread ${one.id}) was cut off`)
    expect(told.prompt).not.toContain('"Three"')
    yield* reach(turns, lead, stands("held"))
    expect((yield* of(turns, lead)).conversation).toMatchObject({ why: "The Claude plan ran out of Haiku.", limit: { models: ["haiku"] } })
    yield* Effect.sleep("2500 millis")
    expect((yield* received).filter(({ prompt }) => prompt.includes("can't start"))).toEqual([])

    yield* turns.reply(lead, "Use Codex\nHOLD", build)
    const answered = yield* call("Use Codex")
    expect(yield* turns.changeModel(answered.token, two.id, "gpt-6.2-sol", "high")).toContain('"Two" goes on with gpt-6.2-sol')
    expect((yield* call("The user has you go on with the model")).prompt).toContain("Build two")
    expect(yield* reach(turns, two.id, rests)).toMatchObject({ model: "gpt-6.2-sol", effort: "high", limit: undefined })
    // The model that it has tries again, and what works is known to work.
    yield* runOut()
    yield* turns.changeModel(answered.token, one.id, "haiku")
    yield* reach(turns, one.id, done)
    expect(yield* turns.limits).toEqual([])
    yield* reach(turns, three.id, done)
    yield* release(answered)
  }), 120_000)

live("holds a helper in the line until its plan is back, and tells a commander that is at rest", () =>
  Effect.gen(function* () {
    const { start, call, received, release, runOut } = yield* conversing
    const { turns } = yield* start()
    const lead = yield* turns.start("Lead it\nHOLD", build)
    const leading = yield* call("Lead it")
    const first = yield* turns.create(leading.token, { title: "First", job: "builder", brief: commits("first.txt") + "\nBuild first\nHOLD" })
    const working = yield* call("Build first")
    const next = yield* turns.create(leading.token, { title: "Next", job: "builder", model: "gpt-6.3-astra", brief: "Build next" })
    const until = yield* inSeconds(12)
    yield* runOut(["gpt-6.3-astra"], until)
    const probe = yield* turns.create(leading.token, { title: "Probe", job: "builder", model: "gpt-6.3-astra", mode: "plan", brief: "Probe" })
    yield* reach(turns, probe.id, isCut)
    yield* runOut()
    yield* release(leading)
    yield* reach(turns, lead, done)
    yield* release(working)
    const told = yield* call("is next in the line and can't start")
    expect(told.prompt).toContain("ChatGPT plan ran out. It is back at ")
    expect(yield* of(turns, next.id)).toMatchObject({ inLine: { place: 1, why: "plan", limit: { until: until * 1000 } } })
    yield* reach(turns, next.id, done)
    expect(yield* Clock.currentTimeMillis).toBeGreaterThanOrEqual(until * 1000)
    yield* reach(turns, probe.id, done)
    expect((yield* received).filter(({ prompt }) => prompt.includes("is next in the line"))).toHaveLength(1)
    expect((yield* of(turns, first.id)).state).toBe("done")
  }), 120_000)

live("counts no fail when the plan of a tester runs out, and can stop one that waits", () =>
  Effect.gen(function* () {
    const { start, call, release, runOut } = yield* conversing
    const { turns } = yield* start(true, undefined, builtInJobs)
    const lead = yield* turns.start("Lead it\nHOLD", build)
    const leading = yield* call("Lead it")
    yield* turns.create(leading.token, { title: "One", job: "builder", brief: commits("one.txt") + "\nBuild one" })
    const until = yield* inSeconds(9)
    yield* runOut(["claude-sonnet-5-6"], until, "seven_day_sonnet")
    const test = yield* turns.create(leading.token, { title: "Test", job: "tester", brief: "Test one\nHOLD AGAIN" })
    yield* reach(turns, test.id, isCut)
    yield* runOut()
    yield* release(leading)
    // Nobody is told to start another test, and none failed.
    yield* reach(turns, lead, ({ conversation }) => conversation?.limit !== undefined)
    expect((yield* of(turns, lead)).conversation).toMatchObject({ state: "held", why: "The Claude plan ran out of Sonnet." })
    const testing = yield* call("your plan ran out and is back now")
    yield* turns.verdict(testing.token, true, "It works")
    yield* release(testing)
    yield* reach(turns, test.id, done)
    yield* reach(turns, lead, stands("ready"))

    yield* runOut(["claude-sonnet-5-6"], yield* inSeconds(60))
    yield* turns.reply(lead, "One more\nHOLD", build)
    const more = yield* call("One more")
    yield* turns.message(more.token, test.id, "Test again")
    yield* reach(turns, test.id, isCut)
    expect(yield* turns.stopHelper(more.token, test.id)).toContain("is stopped")
    expect(yield* of(turns, test.id)).toMatchObject({ state: "stopped" })
    yield* release(more)
  }), 120_000)

live("lets the commander decide when the plan of a job isn't connected, and asks for a model for the Tester", () =>
  Effect.gen(function* () {
    const { start, call, release } = yield* conversing
    const jobs: Jobs = builtInJobs.map((job) => job.id === "builder" ? { ...job, runs: { model: "gpt-6.3-astra", effort: "high" } } : { ...job, on: true })
    const plans: { -readonly [P in keyof PlanStates]: PlanStates[P] } = { claude: "connected", codex: "disconnected" }
    const { turns } = yield* start(true, undefined, jobs, plans)
    yield* turns.start("Lead it\nHOLD", build)
    const leading = yield* call("Lead it")
    const one = yield* turns.create(leading.token, { title: "One", job: "builder", brief: "Build one" })
    expect(one.note).toContain("until it is you decide")
    expect(yield* of(turns, one.id)).toMatchObject({ model: "default" })
    expect((yield* Effect.flip(turns.create(leading.token, { title: "Two", job: "builder", model: "gpt-6.2-sol", brief: "Build two" }))).message).toContain("ChatGPT plan isn't connected")
    // One that only gave no answer resets nothing.
    delete plans.codex
    const three = yield* turns.create(leading.token, { title: "Three", job: "builder", model: "haiku", brief: "Build three" })
    expect(yield* of(turns, three.id)).toMatchObject({ model: "gpt-6.3-astra", effort: "high" })
    yield* reach(turns, three.id, rests)
    plans.claude = "disconnected"
    expect((yield* Effect.flip(turns.create(leading.token, { title: "Test", job: "tester", brief: "Test it" }))).message).toMatch(/set claude-sonnet-5-6 for the job Tester.*ask_user.*in Crew/)
    yield* release(leading)
  }), 120_000)

live("takes the question about a plan back once the plan is back and the helper goes on, and no other question", () =>
  Effect.gen(function* () {
    const { start, call, release, runOut } = yield* conversing
    const { turns, shutdown } = yield* start()
    const lead = yield* turns.start("Lead it\nHOLD", build)
    const leading = yield* call("Lead it")
    yield* runOut(["sonnet"], yield* inSeconds(12), "seven_day_sonnet")
    const one = yield* turns.create(leading.token, { title: "One", job: "builder", model: "sonnet", brief: commits("one.txt") + "\nBuild one" })
    yield* reach(turns, one.id, isCut)
    const two = yield* turns.create(leading.token, { title: "Two", job: "builder", model: "sonnet", brief: commits("two.txt") + "\nBuild two" })
    expect(two.note).toContain("ask_user")
    yield* turns.ask(leading.token, { question: "The Claude plan ran out. How do they go on?", recommended: "Wait until it is back", others: ["Use Haiku"] })
    expect((yield* of(turns, lead)).ask?.question).toContain("ran out")
    yield* release(leading)
    yield* reach(turns, lead, done)
    // Also when the server restarts in between.
    yield* shutdown
    yield* runOut()
    const again = (yield* start()).turns
    expect((yield* of(again, lead)).ask).toBeDefined()
    yield* reach(again, one.id, done)
    yield* reach(again, lead, ({ ask }) => ask === undefined)
    yield* reach(again, two.id, done)
    yield* reach(again, lead, stands("ready"))

    // One about something else stays, though a helper waits for a plan.
    yield* again.reply(lead, "One more\nHOLD", build)
    const more = yield* call("One more")
    yield* runOut(["sonnet"], yield* inSeconds(6), "seven_day_sonnet")
    const three = yield* again.create(more.token, { title: "Three", job: "builder", model: "sonnet", mode: "plan", brief: "Read three" })
    yield* reach(again, three.id, isCut)
    yield* runOut()
    yield* again.ask(more.token, { question: "Which color?", recommended: "Green", others: [] })
    yield* release(more)
    yield* reach(again, three.id, done)
    yield* Effect.sleep("2500 millis")
    expect((yield* of(again, lead)).ask?.question).toBe("Which color?")
  }), 120_000)
