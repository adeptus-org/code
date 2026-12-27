import { readdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { expect, it } from "@effect/vitest"
import { Effect, Option } from "effect"
import { CrewId } from "../domain/Crew/Crew.id"
import { builtInJobs } from "./crew"
import { gatesOf, gateWords, looksOf, type Crewed, type Look } from "./gates"
import { live } from "../testing/live.fake"
import type { Job, Jobs, ThreadSummary } from "./threads"
import type { Entry, TurnEvent } from "./turn"
import { build, commits, conversing, press, reach, rests, stands, type Called, type Turns } from "../testing/worktree.fake"

// What the jobs that only read and run say of the work, and what has to pass before a conversation goes on.

const of = (turns: Turns, id: string) => Effect.suspend(() => Option.getOrThrow(turns.get(id)))
const why = (part: string) => ({ conversation }: ThreadSummary) => conversation?.state === "held" && conversation.why?.includes(part) === true
const withReviewer: Jobs = builtInJobs.map((job) => ({ ...job, on: true }))
const [, tester, reviewer] = builtInJobs as unknown as readonly [Job, Job, Job]

// ---------------------------------------------------------------- From the logs alone

const entry = (at: number, event: TurnEvent, began?: number): Entry => ({ at, event, ...(began !== undefined && { began }) })
const ask = (job: Job): TurnEvent => ({ _tag: "prompt", text: "", mode: "build", model: "sonnet", lined: true, from: [{ thread: "lead", turn: 1, at: 0, text: "", job }] })
const ends: TurnEvent = { _tag: "done", ok: true, ms: 1 }

it("reads a pass, a fail and a missing verdict from a log, and nothing from a turn that was cut short", () => {
  const says = (ok: boolean, text: string): TurnEvent => ({ _tag: "verdict", ok, text, head: "a" })
  expect(looksOf([
    entry(0, ask(tester), 1000), entry(1, { _tag: "begun", head: "a" }), entry(2, says(true, "Fine")), entry(3, says(false, "No")), entry(4, ends),
    entry(0, ask(tester), 9000), entry(1, { _tag: "begun", head: "b" }), entry(4, ends),
    entry(0, ask(tester), 19_000), entry(1, { _tag: "begun", head: "c" }), entry(2, says(true, "Fine")), entry(4, { _tag: "failed", reason: "Stopped." }),
  ])).toEqual([{ at: 2000, ended: 5000, head: "a", outcome: "fail", text: "No" }, { at: 10_000, ended: 13_000, head: "b", outcome: "silent" }])
  // An answer to a question about the same commit takes no verdict back, and one that was missing can still come.
  const turn = (began: number, ...said: ReadonlyArray<TurnEvent>) => [entry(0, ask(tester), began), entry(1, { _tag: "begun", head: "a" }), ...said.map((event) => entry(2, event)), entry(3, ends)]
  expect(looksOf([...turn(0, says(true, "Fine")), ...turn(9000)])).toMatchObject([{ outcome: "pass", ended: 3000 }])
  expect(looksOf([...turn(0), ...turn(9000, says(true, "Fine"))])).toMatchObject([{ outcome: "silent" }, { outcome: "pass" }])
  // One that changes code has no verdict. It passes once its work is finished.
  const writer: Job = { ...tester, id: "docs", may: "change" }
  expect(looksOf([
    entry(0, ask(writer), 0), entry(1, { _tag: "begun", head: "a" }), entry(2, ends), entry(2, { _tag: "worked", from: "a", to: "b" }), entry(3, { _tag: "landed", ok: false }),
    entry(0, ask(writer), 9000), entry(1, { _tag: "begun", head: "b" }), entry(2, ends), entry(2, { _tag: "worked", from: "b", to: "c" }), entry(3, { _tag: "landed", ok: true }),
  ])).toEqual([{ at: 10_000, ended: 12_000, head: "c", outcome: "pass" }])
})

it("knows a job by when it starts and what it may do, never by its name", () => {
  const own: Job = { id: "axe", name: "Accessibility", does: "", on: true, may: "read", starts: "builders" }
  const docs: Job = { id: "docs", name: "Docs", does: "", on: true, may: "change", starts: "merge" }
  const helper = (id: string, job: Job, more: Partial<Crewed> = {}): Crewed => ({ id, name: id, job, busy: false, barred: false, works: [], looks: [], ...more })
  const builder = helper("b", { ...builtInJobs[0]! }, { works: [{ from: "0", to: "1", at: 10 }] })
  const look = (at: number, outcome: Look["outcome"], head = "1"): Look => ({ at, ended: at + 1, head, outcome, text: "why" })
  const at = (crew: ReadonlyArray<Crewed>, more: Partial<Parameters<typeof gatesOf>[2]> = {}) => gatesOf([own, docs], [builder, ...crew], { since: 0, written: 0, reviews: true, still: (commit) => commit === "1", settled: (commit) => commit === "1", ...more })
  expect(at([]).builders).toMatchObject([{ state: "missing", fails: 0 }])
  expect([...at([]).untested]).toEqual(["b"])
  // A look from before the work doesn't count.
  expect(at([helper("t", own, { looks: [look(5, "pass")] })]).builders).toMatchObject([{ state: "missing" }])
  expect(at([helper("t", own, { looks: [look(11, "pass")] })])).toMatchObject({ builders: [{ state: "passed" }], untested: new Set() })
  expect(at([helper("t", own, { looks: [look(11, "fail"), look(13, "silent"), look(15, "fail")] })]).builders).toMatchObject([{ state: "failed", fails: 2 }])
  // What the person wrote starts the count again, and what is merged is over.
  expect(at([helper("t", own, { looks: [look(11, "fail"), look(15, "fail")] })], { written: 14 }).builders).toMatchObject([{ fails: 1 }])
  expect(at([], { since: 20 }).builders).toEqual([])
  expect(at([helper("d", docs, { looks: [look(11, "pass")] })]).merge).toMatchObject([{ state: "passed" }])
  expect(at([helper("d", docs, { looks: [look(11, "pass", "2")] })]).merge).toMatchObject([{ state: "missing" }])
  expect(at([], { reviews: false }).merge).toEqual([])
  expect(gateWords(at([]).builders[0]!)).toBe("Not tested yet. To go on without it, turn off Accessibility in Crew.")
  expect(gateWords(at([]).merge[0]!)).toBe("Docs hasn't done its part yet. To go on without it, turn off Docs in Crew.")
  expect(gateWords({ job: tester, state: "failed", fails: 1, text: "It leaks." })).toMatch(/^Its test failed\. /)
  // The person's own is known by its name.
  expect(gateWords({ job: own, state: "failed", fails: 1, text: "It leaks." })).toBe("Accessibility failed. It leaks. To go on without it, turn off Accessibility in Crew.")
  expect(gateWords({ job: reviewer, state: "failed", fails: 3, text: "It leaks." })).toBe("Its review failed 3 times in a row. It leaks. To go on without it, turn off Reviewer in Crew.")
})

it("has what changes code go once and first, and what reads look after it, so that neither calls for the other forever", () => {
  const job = (id: string, may: Job["may"], starts: Job["starts"]): Job => ({ id, name: id, does: "", on: true, may, starts })
  const [reads, writes, notes, log] = [job("reads", "read", "builders"), job("writes", "change", "builders"), job("notes", "change", "merge"), job("log", "change", "merge")]
  const helper = (job: Job, more: Partial<Crewed>): Crewed => ({ id: job.id, name: job.id, job, busy: false, barred: false, works: [], looks: [], ...more })
  const pass = (at: number, head: string): Look => ({ at, ended: at + 1, head, outcome: "pass" })
  const at = (crew: ReadonlyArray<Crewed>, still = (_head: string) => true) => gatesOf([reads, writes, notes, log], [helper(builtInJobs[0]!, { works: [{ from: "0", to: "1", at: 10 }] }), ...crew], { since: 0, written: 0, reviews: true, still, settled: () => true })
  const states = (gates: ReturnType<typeof at>["builders"]) => gates.map(({ job, state }) => [job.id, state])
  expect(states(at([]).builders)).toEqual([["writes", "missing"], ["reads", "missing"]])
  // Its own commit asks for a look, and not for itself again.
  const done = helper(writes, { works: [{ from: "1", to: "2", at: 20 }], looks: [pass(15, "2")] })
  const early = at([done, helper(reads, { looks: [pass(12, "1")] })])
  expect(states(early.builders)).toEqual([["writes", "passed"], ["reads", "missing"]])
  expect(early.work).toBe("2")
  expect(states(at([done, helper(reads, { looks: [pass(25, "2")] })]).builders)).toEqual([["writes", "passed"], ["reads", "passed"]])
  // Before the merge, the commit of one doesn't call for the other again.
  expect(states(at([helper(notes, { looks: [pass(30, "3")] }), helper(log, { looks: [pass(40, "4")] })], (commit) => commit === "4").merge)).toEqual([["notes", "passed"], ["log", "passed"]])
})

// ---------------------------------------------------------------- With a server

/** Starts a conversation whose commander holds, and has builders make `files`. Answers once they are done and the commander was told. */
const built = Effect.fnUntraced(function* (kit: Effect.Success<typeof conversing>, turns: Turns, files: ReadonlyArray<string>) {
  const lead = yield* turns.start("Lead it\nHOLD", build)
  const leading = yield* kit.call("Lead it")
  const builders = yield* Effect.forEach(files, (file) => turns.create(leading.token, { title: "Build " + file, job: "builder", brief: commits(file) }))
  yield* Effect.forEach(builders, ({ id }) => reach(turns, id, rests))
  return { lead, leading, builders: builders.map(({ id }) => id) }
})
/** Has the person write, and answers with the commander's turn, which holds. */
const write = Effect.fnUntraced(function* ({ call }: Effect.Success<typeof conversing>, turns: Turns, lead: string, words: string) {
  yield* turns.reply(lead, words + "\nHOLD", build)
  return yield* call(words)
})
/** Has a helper that holds say `ok`, and waits until its turn is over. */
const say = Effect.fnUntraced(function* ({ release }: Effect.Success<typeof conversing>, turns: Turns, id: string, called: Called, ok: boolean, text = "Seen it") {
  yield* turns.verdict(called.token, ok, text)
  yield* release(called)
  yield* reach(turns, id, rests)
})
const dues = (calls: ReadonlyArray<Called>) => calls.filter(({ prompt }) => prompt.includes("The server says this once.")).length

live("keeps a tester's verdict with the commit it looked at, and tells the commander when there is none", () =>
  Effect.gen(function* () {
    const { git, start, call, release } = yield* conversing
    const { turns } = yield* start(true, undefined, builtInJobs)
    const lead = yield* turns.start("Lead it\nHOLD", build)
    const leading = yield* call("Lead it")
    const says = yield* turns.create(leading.token, { title: "Says", job: "tester", brief: "Test it\nHOLD" })
    const testing = yield* call("Test it")
    expect(testing.prompt).toContain("call verdict once")
    expect(testing.args.join(" ")).toContain("mcp__adeptus-code__verdict")
    expect((yield* Effect.flip(turns.verdict(leading.token, true, "Fine"))).message).toContain("Only a helper that tests")
    yield* turns.verdict(testing.token, true, "All fine")
    yield* turns.verdict(testing.token, false, "The title overlaps")
    yield* release(testing)
    yield* reach(turns, says.id, rests)
    const silent = yield* turns.create(leading.token, { title: "Silent", job: "tester", brief: "Look only" })
    yield* reach(turns, silent.id, rests)
    const log = yield* Effect.promise(() => readFile(join(leading.cwd, "../../threads", says.id + ".jsonl"), "utf8"))
    expect(log).toContain(`"_tag":"verdict","ok":false,"text":"The title overlaps","head":"${git(leading.cwd, "rev-parse", "HEAD")}"`)
    expect((yield* of(turns, says.id)).pulse?.health).toMatchObject({ word: "Finished", reason: "It doesn't pass" })
    yield* release(leading)
    const { prompt } = yield* call("Results from the threads")
    expect(prompt).toContain("it does NOT pass. The title overlaps")
    expect(prompt).toContain("It gave NO verdict")
    // Nothing was built, so nothing waits for a test.
    yield* reach(turns, lead, stands("unchanged"))
    expect((yield* turns.open(lead).pipe(Option.getOrThrow)).asked).toMatchObject({ _tag: "Results", results: [{ verdict: { ok: false, text: "The title overlaps" } }, { verdict: {} }] })
  }), 120_000)

live("has the builders' work wait for a test, tells the commander once, and has a fix tested again", () =>
  Effect.gen(function* () {
    const kit = yield* conversing
    const { start, call, received, release, git, ran } = kit
    const one = yield* start(true, undefined, builtInJobs)
    const { lead, leading, builders: [first, second] } = yield* built(kit, one.turns, ["one.txt", "two.txt"])
    expect((yield* of(one.turns, first!)).pulse?.health).toMatchObject({ word: "Built", reason: "Waits for the test" })
    yield* release(leading)
    // It comes with the results, not in a turn of its own.
    const results = yield* call("Results from the threads")
    expect(results.prompt).toContain('create_thread with job "tester"')
    yield* reach(one.turns, lead, why("Not tested yet."))
    expect(yield* ran).toBe("types\ntests\ntypes\ntests\n")
    expect((yield* Effect.flip(press(one.turns, lead))).message).toContain("Not tested yet.")
    yield* one.shutdown

    // Nobody is told twice, also after a restart.
    const { turns } = yield* start()
    yield* reach(turns, lead, why("Not tested yet."))
    yield* Effect.sleep("1 second")
    expect(dues(yield* received)).toBe(1)

    const again = yield* write(kit, turns, lead, "Test it now")
    const test = yield* turns.create(again.token, { title: "Test all", job: "tester", brief: "Try both\nHOLD" })
    yield* say(kit, turns, test.id, yield* call("Try both"), false, "Two is wrong")
    // The fix and its test in one go: the test waits for the fix.
    yield* turns.message(again.token, test.id, "Check the fix\nHOLD")
    const early = yield* call("Check the fix")
    yield* say(kit, turns, test.id, early, false, "Still wrong")
    yield* turns.message(again.token, second!, commits("fix.txt") + "\nFix two\nHOLD")
    const fixing = yield* call("Fix two")
    expect(yield* turns.message(again.token, test.id, "Check it once more\nHOLD")).toContain("waits in line")
    yield* release(fixing)
    const checking = yield* call("Check it once more")
    expect(git(leading.cwd, "log", "-1", "--format=%s")).toBe("fix.txt")
    yield* say(kit, turns, test.id, checking, true)
    expect((yield* of(turns, first!)).pulse?.health.word).toBe("Finished")
    expect((yield* of(turns, second!)).pulse?.health.word).toBe("Finished")
    yield* release(again)
    yield* reach(turns, lead, stands("ready"))
    // The commander started each of these by itself, so it was told of none.
    expect(dues(yield* received)).toBe(1)

    // What it changes itself needs no test.
    yield* turns.reply(lead, commits("own.txt"), build)
    yield* reach(turns, lead, ({ turns: count, conversation }) => count === 5 && conversation?.state === "ready")
    expect(yield* press(turns, lead)).toMatch(/^[0-9a-f]{40}$/)
    yield* reach(turns, lead, stands("merged"))
  }), 180_000)

live("has the branch reviewed before the merge, once its test and its checks passed", () =>
  Effect.gen(function* () {
    const kit = yield* conversing
    const { start, call, received, release, git, write: put, dir } = kit
    const { turns, person } = yield* start(true, undefined, withReviewer)
    const { lead, leading, builders: [builder] } = yield* built(kit, turns, ["one.txt"])
    expect((yield* Effect.flip(turns.create(leading.token, { title: "Review", job: "reviewer", brief: "Review it" }))).message).toContain("Too early: Reviewer comes last, and Tester hasn't passed yet")
    const test = yield* turns.create(leading.token, { title: "Test", job: "tester", brief: "Try it\nHOLD" })
    yield* say(kit, turns, test.id, yield* call("Try it"), true)
    yield* release(leading)
    // Told after the checks, in a turn of its own.
    const told = yield* call("All of the work is in and passes")
    expect(told.prompt).toContain('create_thread with job "reviewer"')
    yield* reach(turns, lead, why("Not reviewed yet."))
    expect((yield* turns.open(lead).pipe(Option.getOrThrow)).asked).toMatchObject({ _tag: "Due", moment: "merge", jobs: [{ id: "reviewer", name: "Reviewer" }] })
    expect((yield* Effect.flip(press(turns, lead))).message).toContain("Not reviewed yet.")

    const again = yield* write(kit, turns, lead, "Review it now")
    const review = yield* turns.create(again.token, { title: "Review", job: "reviewer", brief: "Read it all\nHOLD" })
    yield* say(kit, turns, review.id, yield* call("Read it all"), true)
    yield* release(again)
    yield* reach(turns, lead, stands("ready"))
    // The main branch goes on. Bringing that in is nothing new to review.
    yield* Effect.promise(() => put(dir, "main.txt", "x"))
    yield* turns.reply(lead, "SH git merge -q --no-edit main", build)
    yield* reach(turns, lead, ({ turns: count, conversation }) => count === 6 && conversation?.state === "ready")
    expect(git(leading.cwd, "ls-files")).toContain("main.txt")
    // Anything else is.
    yield* turns.reply(lead, commits("own.txt"), build)
    yield* reach(turns, lead, why("Not reviewed yet."))
    expect((yield* received).filter(({ prompt }) => prompt.includes("All of the work is in and passes"))).toHaveLength(2)
    expect((yield* received).at(-1)!.prompt).toContain(`(thread ${review.id}), which did it before`)
    // Off, it holds nothing back any more.
    yield* person.SetJob({ crew: CrewId.make(lead), job: "reviewer", on: false })
    yield* reach(turns, lead, stands("ready"))
    expect((yield* of(turns, builder!)).pulse?.health.word).toBe("Finished")
  }), 180_000)

live("asks the person after three fails of the same work, and turning the job off goes on without it", () =>
  Effect.gen(function* () {
    const kit = yield* conversing
    const { start, call, received, release } = kit
    const { turns, person } = yield* start(true, undefined, builtInJobs)
    const { lead, leading } = yield* built(kit, turns, ["one.txt"])
    const test = yield* turns.create(leading.token, { title: "Test", job: "tester", brief: "Try 1\nHOLD" })
    yield* say(kit, turns, test.id, yield* call("Try 1"), false)
    for (const n of [2, 3]) {
      yield* turns.message(leading.token, test.id, `Try ${n}\nHOLD`)
      yield* say(kit, turns, test.id, yield* call(`Try ${n}`), false, "The title overlaps")
    }
    expect((yield* Effect.flip(turns.message(leading.token, test.id, "Try 4"))).message).toContain("Tester failed this 3 times in a row")
    yield* release(leading)
    expect((yield* call("Results from the threads")).prompt).toContain("Call ask_user in this turn")
    // Its commander didn't, so the server does.
    const asking = yield* reach(turns, lead, ({ ask }) => ask !== undefined)
    expect(asking.ask?.question).toContain("Tester failed the same work 3 times in a row. The last time: The title overlaps")
    yield* Effect.sleep("1 second")
    const count = (yield* received).length
    // Turning it off also takes the question back.
    yield* person.SetJob({ crew: CrewId.make(lead), job: "tester", on: false })
    expect((yield* reach(turns, lead, stands("ready"))).ask).toBeUndefined()
    expect((yield* received).length).toBe(count)
  }), 120_000)

live("starts a job of the person's own with their words, holds the merge for it, and lets go once it is deleted", () =>
  Effect.gen(function* () {
    const kit = yield* conversing
    const { start, call, received, release, git } = kit
    const { turns, person } = yield* start(true, undefined, builtInJobs.map((job) => ({ ...job, on: job.id === "builder" })))
    const { lead, leading } = yield* built(kit, turns, ["one.txt"])
    const crew = CrewId.make(lead)
    const jobs = Effect.map(person.CrewJobs.get(crew), (known) => known!.jobs.slice(3))
    const words = { name: " Design  check ", does: "Compare each screen.\r\n\r\n- In \"dark\" too", may: "read", starts: "builders" } as const
    expect(yield* Effect.flip(person.SaveJob({ crew, ...words, name: "TESTER", does: " ", model: "commander" }))).toMatchObject({ aboutName: "This crew already has a job called Tester.", aboutDoes: expect.stringContaining("Say what the job does") })
    yield* person.SaveJob({ crew, ...words, model: "haiku", effort: "low" })
    yield* person.SaveJob({ crew, name: "Changelog", does: "Write it down.", may: "change", starts: "merge", model: "commander" })
    yield* person.SaveJob({ crew, name: "Licenses", does: "Add the headers.", may: "change", starts: "merge", model: "commander" })
    const [own, log, licenses] = yield* jobs
    expect(own).toMatchObject({ id: expect.stringMatching(/^design-check-\w{6}$/), name: "Design check", does: 'Compare each screen.\n\n- In "dark" too', on: true, runs: { model: "haiku", effort: "low" } })
    expect(yield* Effect.flip(person.SaveJob({ crew, job: "gone-1", ...words, model: "commander" }))).toMatchObject({ message: expect.stringContaining("no such job") })

    const check = yield* turns.create(leading.token, { title: "Check", job: own!.id, brief: "Only the title\nHOLD", model: "sonnet" })
    const checking = yield* call("Only the title")
    expect(checking.prompt).toContain('<users_own_words>\nCompare each screen.\n\n- In "dark" too\n</users_own_words>')
    expect(checking.prompt).toContain("call verdict once")
    expect(checking.args.join(" ")).toContain("haiku")
    // It is renamed while it works. The helper goes on as it began, and its pass counts.
    yield* person.SaveJob({ crew, job: own!.id, ...words, name: "Look check", does: "Compare the phone.", model: "commander" })
    yield* say(kit, turns, check.id, checking, true)
    expect((yield* of(turns, check.id)).job).toEqual({ id: own!.id, name: "Design check" })
    yield* release(leading)
    const due = yield* call("All of the work is in and passes")
    expect(due.prompt).toContain(`create_thread with job "${log!.id}"`)
    expect(due.args.join(" ") + due.prompt).toContain("<users_own_words>\nCompare the phone.\n</users_own_words>")

    // Both change code before the merge. Neither has to run again for what the other commits.
    const again = yield* write(kit, turns, lead, "Do them now")
    for (const [job, file] of [[log!, "log.txt"], [licenses!, "license.txt"]] as const) yield* reach(turns, (yield* turns.create(again.token, { title: job.name, job: job.id, brief: commits(file) })).id, rests)
    expect(git(leading.cwd, "ls-files")).toContain("license.txt")
    yield* release(again)
    yield* reach(turns, lead, stands("ready"))
    yield* Effect.sleep("1 second")
    expect(dues(yield* received)).toBe(1)

    // New work asks for all of them. The first helper of the changed job has the old words, so another one is to start.
    const more = yield* write(kit, turns, lead, "Build more")
    const second = yield* turns.create(more.token, { title: "More", job: "builder", brief: commits("two.txt") })
    yield* reach(turns, second.id, rests)
    yield* release(more)
    yield* reach(turns, lead, why("Not tested yet."))
    expect((yield* received).some(({ prompt }) => prompt.includes("The server says this once.") && prompt.includes(`- Look check: create_thread with job "${own!.id}"`))).toBe(true)
    // Deleted, it holds nothing back, and what comes next is the turn of the others.
    yield* person.DropJob({ crew, job: own!.id })
    yield* reach(turns, lead, why("Changelog hasn't done its part yet."))
    yield* person.DropJob({ crew, job: log!.id })
    yield* person.SetJob({ crew, job: licenses!.id, on: false })
    yield* reach(turns, lead, stands("ready"))
    expect((yield* Effect.flip(person.DropJob({ crew, job: "builder" }))).message).toContain("belongs to every crew")
  }), 180_000)

live("asks nothing of a conversation from before this", () =>
  Effect.gen(function* () {
    const kit = yield* conversing
    const { start, dir, release } = kit
    const one = yield* start(true, undefined, withReviewer)
    const { lead, leading, builders: [builder] } = yield* built(kit, one.turns, ["one.txt"])
    yield* release(leading)
    yield* reach(one.turns, lead, why("Not tested yet."))
    yield* one.shutdown
    const threads = join(dir, ".adeptus-code/threads")
    yield* Effect.promise(async () => {
      for (const name of await readdir(threads)) await writeFile(join(threads, name), (await readFile(join(threads, name), "utf8")).replaceAll(',"starts":"commander"}}]', "}}]").replaceAll(',"starts":"commander"},', "},").replaceAll(',"gated":true', ""))
    })
    const { turns } = yield* start()
    yield* reach(turns, lead, stands("ready"))
    expect((yield* of(turns, builder!)).pulse?.health.word).toBe("Finished")
  }), 120_000)

live("shows in a Codex thread which edit was refused, and why", () =>
  Effect.gen(function* () {
    const { start, call, release } = yield* conversing
    const { turns } = yield* start()
    const lead = yield* turns.start("Lead it\nHOLD", { ...build, model: "gpt-6.3-astra" })
    const leading = yield* call("Lead it")
    yield* turns.create(leading.token, { title: "One", job: "builder", brief: commits("one.txt") + "\nBuild one\nHOLD", model: "sonnet" })
    const building = yield* call("Build one")
    expect((yield* Effect.flip(turns.guardEdit(leading.token, [join(leading.cwd, "src/a.ts"), "b.ts"]))).message).toContain(`"One" works in this worktree now`)
    const log = yield* Effect.promise(() => readFile(join(leading.cwd, "../../threads", lead + ".jsonl"), "utf8"))
    expect(log).toMatch(/"_tag":"tool","id":"([^"]+)","name":"Edit","detail":"src\/a\.ts, b\.ts"[^\n]*\n[^\n]*"_tag":"tool-done","id":"\1","ok":false,"output":"Adeptus Code did not change this\. \\"One\\" works/)
    yield* release(building)
    yield* release(leading)
  }), 120_000)
