import { appendFile, mkdtemp, readFile, rename, rm, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Clock, Effect, Exit, Fiber, Option, Scope, Stream, type Duration } from "effect"
import { expect, it } from "@effect/vitest"
import { builtInJobs } from "../../model/crew"
import { live } from "../../testing/live.fake"
import { needsYou } from "../../model/threads"
import { makeTurns } from "./turns.server"
import type { Worktrees } from "../git/worktree.server"

// Threads that an agent creates to work for it. The stand-in CLI records each turn it is given,
// then stays busy until the test ends that turn with a reply or an error.
interface Call {
  readonly token: string
  readonly prompt: string
}
const build = { mode: "build", model: "default", effort: "medium" } as const

/** With `land`, builders have worktrees in name only, and that is what merges their work. With `steers`, the CLI takes
 * messages while it works, reads one for each tool that `act` has it use, and exits at its result without reading more. Once
 * its step is cut, it reads the next one at once. */
const setup = (idleAfter: Duration.Input = "5 minutes", land?: Worktrees["land"], steers = false) => Effect.gen(function* () {
  const dir = yield* Effect.acquireRelease(
    Effect.promise(() => mkdtemp(join(tmpdir(), "helpers-"))),
    (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
  )
  const calls = join(dir, "calls")
  yield* Effect.promise(() => writeFile(calls, ""))
  const script = `
    const fs = require("node:fs"), dir = ${JSON.stringify(dir)}
    const token = JSON.parse(process.argv[process.argv.indexOf("--mcp-config") + 1]).mcpServers["adeptus-code"].headers.Authorization.slice(7)
    const say = (line) => console.log(JSON.stringify(line))
    const steers = ${steers}, letters = []
    let prompt = "", cut = false
    if (steers) require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
      const { type, uuid, message } = JSON.parse(line)
      if (type === "control_request") return cut = true, say({ type: "result", is_error: true, duration_ms: 1, num_turns: 1 })
      if (prompt) return letters.push({ uuid, message })
      prompt = message.content[0].text
      begin()
    })
    else process.stdin.on("data", (c) => (prompt += c)).on("end", () => begin())
    const begin = () => {
      say({ type: "system", subtype: "init", model: "m", session_id: "s" })
      fs.appendFileSync(dir + "/calls", JSON.stringify({ token, prompt }) + "\\n")
      let shown = 0, reads = 0
      const timer = setInterval(() => {
        const acts = fs.existsSync(dir + "/" + token + ".acts") ? fs.readFileSync(dir + "/" + token + ".acts", "utf8").split("\\n").slice(0, -1) : []
        for (const line of acts.slice(shown)) console.log(line)
        reads += acts.slice(shown).filter((line) => line.includes("tool_result")).length
        if (cut && letters.length > 0) cut = false, reads++
        for (; reads > 0 && letters.length > 0; reads--) {
          const letter = letters.shift()
          say({ type: "user", isReplay: true, ...letter })
          fs.appendFileSync(dir + "/letters", letter.message.content[0].text + "\\n")
        }
        shown = acts.length
        if (!fs.existsSync(dir + "/" + token)) return
        clearInterval(timer)
        const { reply, ok } = JSON.parse(fs.readFileSync(dir + "/" + token, "utf8"))
        say({ type: "stream_event", event: { type: "content_block_start", content_block: { type: "text" } } })
        say({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: reply } } })
        say({ type: "result", is_error: !ok, duration_ms: 1, num_turns: 1 })
        if (steers) process.exit()
      }, 10)
    }`
  const worktrees: Worktrees | undefined = land && {
    checks: [], land, path: () => dir, modules: () => [], open: () => Effect.succeed(dir), unfinishedMerge: () => Effect.succeedNone,
    remove: () => Effect.void, still: (use) => use, target: () => Effect.succeed("main"),
  }
  const server = makeTurns({ command: [process.execPath, "-e", script, "--", ...(steers ? ["--input-format", "stream-json", "--replay-user-messages"] : [])], grace: 0, dir, messages: true, idleAfter, worktrees })
  const received = Effect.promise(async () =>
    (await readFile(calls, "utf8")).trim().split("\n").filter(Boolean).map((line): Call => JSON.parse(line)))
  /** The turn a CLI got whose prompt has `text`, waiting for the `nth` one. */
  const turn = (text: string, nth = 1) =>
    received.pipe(
      Effect.map((all) => all.filter(({ prompt }) => prompt.includes(text))[nth - 1]),
      Effect.delay("10 millis"),
      Effect.repeat({ until: (call) => call !== undefined }),
      Effect.timeout("30 seconds"),
      Effect.map((call) => call!),
    )
  const finish = ({ token }: Call, reply: string, ok = true) =>
    // Written whole before the CLI can see it.
    Effect.promise(async () => {
      await writeFile(join(dir, token + ".part"), JSON.stringify({ reply, ok }))
      await rename(join(dir, token + ".part"), join(dir, token))
    })
  let acts = 0
  /** Has the CLI of a turn use a tool, which works unless it returns an error. */
  const act = ({ token }: Call, name: string, input: object, error?: string) =>
    Effect.promise(() => appendFile(join(dir, token + ".acts"), [
      { type: "assistant", message: { content: [{ type: "tool_use", id: "act" + ++acts, name, input }] } },
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "act" + acts, is_error: error !== undefined, content: error ?? "ok" }] } },
    ].map((line) => JSON.stringify(line) + "\n").join("")))
  /** Has the CLI of a turn write `lines`. */
  const write = ({ token }: Call, ...lines: ReadonlyArray<object>) =>
    Effect.promise(() => appendFile(join(dir, token + ".acts"), lines.map((line) => JSON.stringify(line) + "\n").join("")))
  return { dir, server, received, turn, finish, act, write }
})
type Turns = Effect.Success<ReturnType<typeof makeTurns>>

const state = (turns: Turns, id: string) => Effect.map(Option.getOrThrow(turns.get(id)), ({ state }) => state)
const settled = (turns: Turns, id: string, expected: string) =>
  state(turns, id).pipe(Effect.delay("10 millis"), Effect.repeat({ until: (now) => now === expected }), Effect.timeout("30 seconds"))
const results = "Results from the threads"

live("returns each helper's result once, to a busy or an idle thread, for as many rounds as it takes", () =>
  Effect.gen(function* () {
    // Nobody reads these turns, so without its exemption each would stop after a second.
    const { server, received, turn, finish } = yield* setup("1 second")
    const turns = yield* server
    const lead = yield* turns.start("Ship the board", build)
    // The lead is exempt once it has given out work, so it is read until then: its CLI can take
    // longer than the limit to start.
    const reader = yield* Effect.forkScoped(Stream.runDrain(Option.getOrThrow(turns.read(lead, 0))))
    const first = yield* turn("Ship the board")
    const planner = yield* turns.create(first.token, { title: "Plan it", job: "builder", brief: "Write the plan", model: "haiku" })
    yield* Fiber.interrupt(reader)
    const builder = yield* turns.create(first.token, { title: "Build it", job: "builder", brief: "Write the code" })

    // They belong to the lead, on the model asked for or its own.
    const listed = yield* turns.list
    expect(listed.find(({ id }) => id === planner.id)).toMatchObject({ parent: lead, title: "Plan it", model: "haiku", mode: "build" })
    expect(listed.find(({ id }) => id === lead)).toMatchObject({ helpers: 2, parent: undefined })

    // The lead is busy when the plan is ready, so it gets the plan as its turn ends.
    yield* finish(yield* turn("Write the plan"), "Three columns")
    yield* settled(turns, planner.id, "done")
    expect((yield* received).filter(({ prompt }) => prompt.includes(results))).toEqual([])
    yield* finish(first, "Waiting for both")
    const second = yield* turn(results)
    expect(second.prompt).toContain(`"Plan it" (thread ${planner.id}) finished\n\nThree columns`)
    expect(second.prompt).not.toContain("Build it")
    yield* finish(second, "Plan is good")
    yield* settled(turns, lead, "done")

    // Idle now, and past the limit for a turn nobody reads: the builder's end wakes it. Then more
    // rounds with the same builder than messages between threads may take.
    yield* Effect.sleep("1200 millis")
    yield* finish(yield* turn("Write the code"), "round 0")
    for (let round = 1; round <= 5; round++) {
      const woken = yield* turn(results, round + 1)
      expect(woken.prompt.match(/round \d/g)).toEqual([`round ${round - 1}`])
      expect(woken.prompt).not.toContain("Three columns")
      yield* turns.message(woken.token, builder.id, `Fix check ${round}`)
      yield* finish(woken, "Sent back")
      yield* settled(turns, lead, "done")
      yield* finish(yield* turn(`Fix check ${round}`), `round ${round}`)
    }
    yield* finish(yield* turn(results, 7), "All done")
    yield* settled(turns, lead, "done")
    yield* Effect.sleep("200 millis")
    expect((yield* received).filter(({ prompt }) => prompt.includes(results))).toHaveLength(7)

    // A person reads the result and the job themselves, not the text around them for the agents.
    const opened = yield* Option.getOrThrow(turns.open(lead))
    expect(opened.asked).toEqual({ _tag: "Results", results: [{ thread: builder.id, turn: 6, ok: true, said: "round 5" }] })
    expect(opened.others.map(({ title }) => title).sort()).toEqual(["Build it", "Plan it"])
    expect((yield* Option.getOrThrow(turns.open(builder.id))).asked).toEqual({ _tag: "Notes", notes: [{ thread: lead, turn: 7, at: expect.any(Number), text: "Fix check 5" }] })

    // Either thread shows the same crew, without the jobs its helpers started with.
    const crew = Option.getOrThrow(yield* turns.crew(builder.id))
    expect([crew.lead.id, ...crew.helpers.map(({ title }) => title)]).toEqual([lead, "Plan it", "Build it"])
    expect(crew.events.flatMap(({ kind, by, to, open, text }) => kind === "wrote" ? [[by, to, open, text]] : [])).toEqual([1, 2, 3, 4, 5].map((n) => [lead, [builder.id], { thread: builder.id, turn: n + 1 }, `Fix check ${n}`]))
    // Each read has its own time.
    const helpers = crew.helpers.map((helper) => ({ ...helper, pulse: { ...helper.pulse, now: expect.any(Number) } }))
    expect(yield* turns.crew(lead)).toEqual(Option.some({ ...crew, now: expect.any(Number), helpers }))
    yield* turns.remove(lead)
    expect(yield* turns.crew(builder.id)).toEqual(Option.none())
  }))

live("reports a helper that failed, and tells of one that a person stopped, which stays so until they write", () =>
  Effect.gen(function* () {
    const { server, turn, finish } = yield* setup()
    const turns = yield* server
    const id = yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const failing = yield* turns.create(lead.token, { title: "Failing", job: "builder", brief: "Job one" })
    const halted = yield* turns.create(lead.token, { title: "Halted", job: "builder", brief: "Job two" })
    yield* finish(yield* turn("Job one"), "Half of it", false)
    yield* turn("Job two")
    // Written before the stop below, and read after it.
    yield* turns.reply(id, "Hurry Halted up", build)
    // Only the commander gives a helper instructions, whether it works or has ended.
    const theirs = "Only its commander"
    expect(yield* Effect.flip(turns.reply(halted.id, "Do it my way", build))).toContain(theirs)
    yield* turns.stop(halted.id)
    yield* settled(turns, failing.id, "failed")
    for (const refused of [turns.reply(failing.id, "Again", build), turns.retry(failing.id, 1, {}), turns.answer(failing.id, "", "Again"), turns.forward(halted.id, failing.id)])
      expect(yield* Effect.flip(refused)).toContain(theirs)
    // It can't start again what the person stopped, not even in the turn that ran then.
    expect(yield* Effect.flip(turns.message(lead.token, halted.id, "Go on"))).toContain("The user stopped this helper")
    yield* finish(lead, "Waiting")
    const hurry = yield* turn("Hurry Halted up")
    expect(yield* Effect.flip(turns.message(hurry.token, halted.id, "Hurry"))).toContain("The user stopped this helper")
    yield* finish(hurry, "It is stopped")
    const told = yield* turn("the user stopped")
    expect(told.prompt).toContain(`the user stopped "Halted" (thread ${halted.id}). Leave it stopped`)
    expect((yield* Option.getOrThrow(turns.open(id))).asked).toEqual({ _tag: "Stops", stops: [{ thread: halted.id, at: expect.any(Number) }] })
    expect(yield* Effect.flip(turns.message(told.token, halted.id, "Go on"))).toContain("The user stopped this helper")
    yield* finish(told, "Noted")
    // It has heard of the stop, so only the other one's result is left.
    const rest = yield* turn(results)
    expect(rest.prompt).toContain(`"Failing" (thread ${failing.id}) did not finish: the agent reported an error.\n\nHalf of it`)
    expect(rest.prompt).not.toContain("Halted")
    // Once the person has written again, it may.
    yield* turns.reply(id, "Take Halted up again", build)
    yield* finish(rest, "Failed")
    yield* turns.message((yield* turn("Take Halted up again")).token, halted.id, "Go on now")
    yield* turn("Go on now")
    expect(yield* state(turns, halted.id)).toBe("running")
  }))

live("stops the helpers with the thread that asked, whether it is working or waiting for them", () =>
  Effect.gen(function* () {
    const { server, received, turn, finish } = yield* setup()
    const turns = yield* server
    const id = yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    // All of them run at once, beside the lead and what else the person starts.
    const jobs = [1, 2, 3]
    const helpers = yield* Effect.forEach(jobs, (n) => turns.create(lead.token, { title: "Job " + n, job: "builder", brief: "Do job " + n }))
    yield* Effect.forEach(jobs, (n) => turn("Do job " + n))
    yield* finish(lead, "Waiting")
    yield* settled(turns, id, "done")
    yield* turns.start("Someone else's question", build)
    yield* turn("Someone else's question")
    expect(yield* Effect.forEach(helpers, (helper) => state(turns, helper.id))).toEqual(jobs.map(() => "running"))

    yield* turns.stop(id)
    expect(yield* Effect.forEach(helpers, (helper) => state(turns, helper.id))).toEqual(jobs.map(() => "stopped"))
    yield* Effect.sleep("200 millis")
    // The person ended this work, so nothing wakes the lead.
    expect((yield* received).filter(({ prompt }) => prompt.includes(results))).toEqual([])

    // A result that was ready when the lead itself was stopped waits for the person's next turn.
    yield* turns.reply(id, "Try again", build)
    const again = yield* turn("Try again")
    const kept = yield* turns.create(again.token, { title: "Kept", job: "builder", brief: "Do the last job" })
    yield* finish(yield* turn("Do the last job"), "Kept result")
    yield* settled(turns, kept.id, "done")
    yield* turns.stop(id)
    yield* Effect.sleep("200 millis")
    expect(yield* state(turns, id)).toBe("stopped")
    yield* turns.reply(id, "Carry on", build)
    yield* finish(yield* turn("Carry on"), "Right")
    expect((yield* turn(results)).prompt).toContain("Kept result")
  }))

live("gives a helper no more access than the thread that asked", () =>
  Effect.gen(function* () {
    const { server, turn, finish } = yield* setup()
    const turns = yield* server
    const modeOf = (id: string) => Effect.map(Option.getOrThrow(turns.get(id)), ({ mode }) => mode)
    const lead = yield* turns.start("Lead with full access", { ...build, mode: "full" })
    const first = yield* turn("Lead with full access")
    const helper = yield* turns.create(first.token, { title: "Helper", job: "builder", brief: "Do a job" })
    expect(yield* modeOf(helper.id)).toBe("full")
    yield* finish(yield* turn("Do a job"), "Did it")
    yield* settled(turns, helper.id, "done")
    yield* turns.stop(lead)

    // The person lowers the lead, which lowers what it can ask of the same helper.
    yield* turns.reply(lead, "Carefully now", build)
    const second = yield* turn("Carefully now")
    yield* turns.message(second.token, helper.id, "One more job")
    yield* turn("One more job")
    expect(yield* modeOf(helper.id)).toBe("build")
    yield* turns.stop(lead)
  }))

live("delivers after a restart what was still owed, and not what was already acted on", () =>
  Effect.gen(function* () {
    const { server, received, turn, finish } = yield* setup()
    const start = Effect.gen(function* () {
      const scope = yield* Scope.make()
      const turns = yield* Scope.provide(server, scope)
      // As the first request does.
      yield* turns.resume
      return { turns, shutdown: Scope.close(scope, Exit.void) }
    })
    const one = yield* start
    const id = yield* one.turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const ready = yield* one.turns.create(lead.token, { title: "Ready", job: "builder", brief: "Quick job" })
    yield* one.turns.create(lead.token, { title: "Cut", job: "builder", brief: "Slow job" })
    yield* finish(yield* turn("Quick job"), "Quick result")
    yield* turn("Slow job")
    yield* settled(one.turns, ready.id, "done")
    yield* one.shutdown

    // The restarted server resumes the lead without a message from anyone.
    const two = yield* start
    const { prompt } = yield* turn(results)
    expect(prompt).toContain("Quick result")
    expect(prompt).toMatch(/"Cut" \(thread [\w-]+\) did not finish: Stopped when the server restarted\./)
    // Cut short again before it could act: it gets them once more, but never a third time.
    yield* two.shutdown
    const three = yield* start
    expect((yield* turn(results, 2)).prompt).toContain("Quick result")
    yield* three.shutdown
    const four = yield* start
    yield* Effect.sleep("300 millis")
    expect((yield* received).filter(({ prompt }) => prompt.includes(results))).toHaveLength(2)
    expect(yield* state(four.turns, id)).toBe("stopped")
    expect((yield* four.turns.list).find((thread) => thread.id === ready.id)?.parent).toBe(id)
    yield* four.shutdown
  }))

live("has as many helpers of a crew at work at once as are asked for, also by a message", () =>
  Effect.gen(function* () {
    const { server, turn, finish } = yield* setup()
    const turns = yield* server
    yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const job = (n: number) => ({ title: "Job " + n, job: "builder", brief: "Do job " + n })
    const first = yield* turns.create(lead.token, job(1))
    yield* finish(yield* turn("Do job 1"), "Did it")
    yield* settled(turns, first.id, "done")
    const others = yield* Effect.forEach([2, 3, 4, 5, 6], (n) => turns.create(lead.token, job(n)), { concurrency: "unbounded" })
    yield* turns.message(lead.token, first.id, "Once more")
    // Each has its CLI at work while the others still are.
    yield* Effect.forEach(["Do job 2", "Do job 3", "Do job 4", "Do job 5", "Do job 6", "Once more"], (part) => turn(part))
    expect(yield* Effect.forEach([first, ...others], ({ id }) => state(turns, id))).toEqual(Array(6).fill("running"))
  }))

live("lets a question's answer start its helper, though three others work", () =>
  Effect.gen(function* () {
    const { server, turn, finish } = yield* setup()
    const turns = yield* server
    yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const asker = yield* turns.create(lead.token, { title: "Asker", job: "builder", brief: "Ask first" })
    const other = yield* turns.create(lead.token, { title: "Other", job: "builder", brief: "Answer later" })
    const asking = yield* turn("Ask first")
    yield* turns.message(asking.token, other.id, "Which field?", true)
    yield* finish(asking, "Waiting")
    yield* settled(turns, asker.id, "done")
    yield* finish(yield* turn("Answer later"), "Done")
    const answering = yield* turn("Which field?")
    yield* turns.create(lead.token, { title: "Two", job: "builder", brief: "Do two" })
    yield* turns.create(lead.token, { title: "Three", job: "builder", brief: "Do three" })
    yield* turns.message(answering.token, asker.id, "The first")
    yield* turn("The first")
  }))

live("starts only jobs that are on, on the model that is set for them, and tells the commander", () =>
  Effect.gen(function* () {
    const { dir, server, turn, finish } = yield* setup()
    const start = Effect.gen(function* () {
      const scope = yield* Scope.make()
      const turns = yield* Scope.provide(server, scope)
      return { turns, shutdown: Scope.close(scope, Exit.void) }
    })
    const one = yield* start
    const { turns } = one
    const id = yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const job = { title: "Job", brief: "Do it" }
    const off = yield* Effect.flip(turns.create(lead.token, { ...job, job: "reviewer" }))
    expect(off).toContain('turned off the job "reviewer"')
    expect(off).toContain('Those that are on: "builder" (Builder), "tester" (Tester).')
    expect(yield* Effect.flip(turns.create(lead.token, { ...job, job: "painter" }))).toContain('no job "painter"')

    // A tester's model is always the one that is set, whatever the commander names, and it isn't a plan.
    const summary = (helper: string) => Option.getOrThrow(turns.get(helper))
    const tester = yield* turns.create(lead.token, { title: "Test", brief: "Test it", job: "tester", model: "claude-opus-5-6", effort: "high", mode: "plan" })
    expect(tester.note).toContain("It runs on claude-sonnet-5-6 at medium effort, which the user set for the job Tester. That wins over what you named.")
    expect(yield* summary(tester.id)).toMatchObject({ model: "claude-sonnet-5-6", effort: "medium", mode: "build", job: { id: "tester", name: "Tester" } })
    expect((yield* turn("Test it")).prompt).toContain("Your job is Tester: Tests what was changed")
    expect(yield* Effect.flip(turns.setJob(id, "tester", { model: "commander" }))).toContain("always runs on the model that is set here")
    // Until one is set, the commander's word counts for a builder.
    const free = yield* turns.create(lead.token, { title: "Free", brief: "Build one", job: "builder", model: "haiku" })
    expect(free.note).toContain("It runs on haiku at medium effort.")
    expect(yield* Effect.flip(turns.setJob(id, "builder", { effort: "high" }))).toContain("Pick a model first")
    expect(yield* Effect.flip(turns.setJob(free.id, "builder", { on: false }))).toContain("no crew of its own")
    yield* turns.setJob(id, "builder", { model: "default", effort: "high" })
    const set = yield* turns.create(lead.token, { title: "Set", brief: "Build two", job: "builder", model: "haiku" })
    expect(yield* summary(set.id)).toMatchObject({ model: "claude-opus-5-6", effort: "high" })
    // The one at work stays on its model.
    expect(yield* summary(free.id)).toMatchObject({ model: "haiku" })

    // The commander hears of it with its next turn, and a restart keeps it.
    yield* turns.setJob(id, "tester", { on: false })
    yield* one.shutdown
    const two = yield* start
    const { jobs } = yield* Option.getOrThrow(two.turns.open(id))
    expect(jobs?.usual).toBe(false)
    expect(jobs?.list.map(({ id, on, runs }) => [id, on, runs?.model, runs?.effort])).toEqual([["builder", true, "claude-opus-5-6", "high"], ["tester", false, "claude-sonnet-5-6", "medium"], ["reviewer", false, undefined, undefined]])
    yield* two.turns.reply(id, "Go on", build)
    const next = yield* turn("Go on")
    expect(next.prompt).toContain("these are the jobs of your crew now")
    expect(next.prompt).toContain("These jobs are off: Tester, Reviewer.")
    // It is told once.
    yield* two.turns.reply(id, "And on", build)
    yield* finish(next, "Right")
    expect((yield* turn("And on")).prompt).not.toContain("the jobs of your crew now")
    // A log of its own has the job of each helper.
    expect(yield* Effect.promise(() => readFile(join(dir, tester.id + ".jsonl"), "utf8"))).toContain('"job":{"id":"tester","name":"Tester","may":"read","starts":"builders"}')
    yield* two.shutdown
  }))

live("starts a conversation with the usual crew, which a person can replace, and does without a file that is broken", () =>
  Effect.gen(function* () {
    const { dir } = yield* setup()
    const crewFile = join(dir, "kept", "crew.json")
    const command = [process.execPath, "-e", "process.stdin.resume(); setInterval(() => {}, 1000)", "--"]
    const start = Effect.gen(function* () {
      const scope = yield* Scope.make()
      yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void))
      return { turns: yield* Scope.provide(makeTurns({ command, grace: 0, dir, crewFile, messages: true }), scope), shutdown: Scope.close(scope, Exit.void) }
    })
    const jobsOf = (turns: Turns, id: string) => Effect.map(Option.getOrThrow(turns.open(id)), ({ jobs }) => jobs!)
    const one = yield* start
    expect(yield* one.turns.usualJobs).toEqual(builtInJobs)
    const [first, second] = [yield* one.turns.start("First", build), yield* one.turns.start("Second", build)]
    yield* one.turns.setJob(first, "reviewer", { on: true, model: "gpt-6.3-astra" })
    expect((yield* jobsOf(one.turns, first)).usual).toBe(false)
    yield* one.turns.keepCrew(first)
    const kept = (yield* jobsOf(one.turns, first))
    expect(kept.usual).toBe(true)
    // Conversations that exist keep theirs.
    expect((yield* jobsOf(one.turns, second)).list).toEqual(builtInJobs)
    yield* one.shutdown

    const two = yield* start
    expect(yield* two.turns.usualJobs).toEqual(kept.list)
    expect((yield* jobsOf(two.turns, yield* two.turns.start("Third", build))).list).toEqual(kept.list)
    expect((yield* jobsOf(two.turns, yield* two.turns.start("With its own", build, builtInJobs))).list).toEqual(builtInJobs)
    // Before a conversation has it, too. The built-in jobs can't be left out or renamed.
    yield* two.turns.keepUsual([{ ...builtInJobs[0]!, name: "Other", on: false }])
    expect(yield* two.turns.usualJobs).toEqual([{ ...builtInJobs[0]!, on: false }, ...builtInJobs.slice(1)])
    yield* Effect.promise(() => writeFile(crewFile, "{ broken"))
    expect(yield* two.turns.usualJobs).toEqual(builtInJobs)
    expect((yield* jobsOf(two.turns, first)).list).toEqual(kept.list)
  }))

live("reads logs from before there were jobs, with their testers and builders, and gives them the usual crew", () =>
  Effect.gen(function* () {
    const { dir, server, turn } = yield* setup()
    const line = (event: object) => JSON.stringify({ at: 0, began: 1000, event }) + "\n"
    const prompt = (text: string, more: object = {}) => line({ _tag: "prompt", text, mode: "build", model: "sonnet", effort: "medium", ...more })
    const done = line({ _tag: "done", ok: true, ms: 1 })
    const brief = (more: object = {}) => ({ forwarded: true, parent: "lead", from: [{ thread: "lead", turn: 1, at: 1, text: "Do it", ...more }] })
    yield* Effect.promise(async () => {
      await writeFile(join(dir, "lead.jsonl"), prompt("Lead") + line({ _tag: "child", thread: "tests" }) + line({ _tag: "child", thread: "builds" }) + done)
      await writeFile(join(dir, "tests.jsonl"), prompt("Do it", brief({ testsOnly: true })) + done)
      await writeFile(join(dir, "builds.jsonl"), prompt("Do it", brief()) + done)
    })
    const turns = yield* server
    const job = (id: string) => Effect.map(Option.getOrThrow(turns.get(id)), ({ job }) => job)
    expect(yield* job("lead")).toBeUndefined()
    expect(yield* job("tests")).toEqual({ id: "tester", name: "Tester" })
    expect(yield* job("builds")).toEqual({ id: "builder", name: "Builder" })
    const log = Effect.promise(() => readFile(join(dir, "lead.jsonl"), "utf8"))
    yield* turns.reply("lead", "Go on", build)
    const lead = yield* turn("Go on")
    expect(yield* log).not.toContain('"_tag":"crew"')
    yield* turns.create(lead.token, { title: "New", job: "tester", brief: "Look at it" })
    expect(yield* log).toContain('"_tag":"crew"')
    // The old tester is still one when it gets more work.
    yield* turns.message(lead.token, "tests", "Check the fix")
    yield* turn("Check the fix")
  }))

live("limits who can create threads", () =>
  Effect.gen(function* () {
    const { server, turn } = yield* setup()
    const turns = yield* server
    const job = { title: "Job", job: "builder", brief: "Do a job" }
    yield* turns.start("Only plan", { ...build, mode: "plan" })
    expect(yield* Effect.flip(turns.create((yield* turn("Only plan")).token, job))).toContain("Plan mode")

    yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    yield* turns.create(lead.token, job)
    expect(yield* Effect.flip(turns.create((yield* turn("Do a job")).token, job))).toContain("can't create its own")
  }))

live("keeps what a person writes to a busy thread, and has its commander pass on what is about a helper", () =>
  Effect.gen(function* () {
    const { server, received, turn, finish } = yield* setup()
    const start = Effect.gen(function* () {
      const scope = yield* Scope.make()
      const turns = yield* Scope.provide(server, scope)
      yield* turns.resume
      return { turns, shutdown: Scope.close(scope, Exit.void) }
    })
    const one = yield* start
    const id = yield* one.turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const helper = yield* one.turns.create(lead.token, { title: "Theme switch", job: "builder", brief: "Add the switch" })
    const view = (turns: Turns) => Option.getOrThrow(turns.open(id))
    yield* one.turns.reply(id, "Mind the tests", build)
    yield* one.turns.reply(id, "System goes first", { ...build, mode: "full" }, helper.id)
    expect(yield* Effect.flip(one.turns.reply(id, "To nobody", build, "gone"))).toContain("That helper was deleted")
    expect((yield* view(one.turns)).queued.map(({ text, about }) => [text, about])).toEqual([["Mind the tests", undefined], ["System goes first", helper.id]])

    // In the order they were written, and before the results that wait as well.
    yield* finish(yield* turn("Add the switch"), "Switch added")
    yield* settled(one.turns, helper.id, "done")
    yield* finish(lead, "Started one")
    expect((yield* turn("Mind the tests")).prompt).not.toContain(results)
    yield* one.shutdown

    // A restart keeps the one that nobody read yet.
    const two = yield* start
    const about = yield* turn("System goes first")
    expect(about.prompt).toContain(`your helper "Theme switch" (thread ${helper.id})`)
    expect(yield* view(two.turns)).toMatchObject({ queued: [], passed: [], mode: "full", asked: { _tag: "Words", text: "System goes first", about: helper.id } })
    yield* two.turns.message(about.token, helper.id, "Put the system option first")
    const passing = yield* turn("Put the system option first")
    const passed = Effect.map(view(two.turns), ({ passed }) => passed.map(({ turn, thread, text, state }) => [turn, thread, text, state]))
    // Its CLI has the prompt a moment before the server reads that it started.
    yield* passed.pipe(Effect.delay("10 millis"), Effect.repeat({ until: ([note]) => note?.[3] === "working" }), Effect.timeout("30 seconds"))
    expect(yield* passed).toEqual([[3, helper.id, "Put the system option first", "working"]])
    // One more while it works waits for its turn to end.
    yield* two.turns.message(about.token, helper.id, "And test it")
    expect((yield* passed).map((note) => note[3])).toEqual(["working", "waiting"])
    expect((yield* Option.getOrThrow(two.turns.open(helper.id))).asked).toMatchObject({ _tag: "Notes", notes: [{ text: "Put the system option first", yours: true }] })
    yield* finish(passing, "It is first")
    yield* finish(yield* turn("And test it"), "It fails", false)
    yield* settled(two.turns, helper.id, "failed")
    expect((yield* passed).map((note) => note[3])).toEqual(["done", "failed"])

    // What the commander sends for reasons of its own isn't from the person.
    yield* finish(about, "Passed on")
    const own = yield* turn(results)
    yield* two.turns.message(own.token, helper.id, "Try once more")
    yield* turn("Try once more")
    expect(yield* passed).toHaveLength(2)

    // A helper that is stopped before it reads one never will, and the person can see that.
    yield* two.turns.reply(id, "Rename it", build, helper.id)
    yield* finish(own, "Trying")
    const rename = yield* turn("Rename it")
    yield* two.turns.message(rename.token, helper.id, "Rename the switch")
    yield* two.turns.stop(helper.id)
    expect((yield* passed).map((note) => note[3])).toEqual(["done", "failed", "lost"])
    // It stays stopped. The commander keeps the message, and passes it on in the person's words once they want that.
    expect(yield* Effect.flip(two.turns.message(rename.token, helper.id, "Rename it"))).toContain("whether to start the helper again with it")
    const ofThem = Effect.map(view(two.turns), ({ passed }) => passed.map(({ of, changed, read }) => [of, changed, read !== undefined]))
    expect(yield* ofThem).toEqual([[[{ turn: 3 }], true, true], [[], true, true], [[{ turn: 5 }], true, false]])

    // Neither a message from before a question answers it, nor one about a helper. Another one does.
    const question = { question: "Which first?", recommended: "System", others: [] }
    yield* two.turns.reply(id, "Before it", build)
    yield* two.turns.ask(rename.token, question)
    yield* two.turns.reply(id, "Make it blue", build, helper.id)
    yield* two.turns.reply(id, "After it", build)
    yield* finish(rename, "Asked")
    const before = yield* turn("Before it")
    expect((yield* view(two.turns)).ask).toEqual(question)
    yield* finish(before, "Noted")
    const blue = yield* turn("Make it blue")
    expect((yield* view(two.turns)).ask).toEqual(question)
    yield* finish(blue, "Noted")
    yield* turn("After it")
    expect((yield* view(two.turns)).ask).toBeUndefined()

    // The commander is told that the helper a message is about was deleted before it read that.
    yield* two.turns.reply(id, "Undo the switch", build, helper.id)
    yield* two.turns.remove(helper.id)
    expect((yield* view(two.turns)).queued).toMatchObject([{ text: "Undo the switch", about: helper.id }])
    yield* finish(yield* turn("After it"), "Fine")
    expect((yield* turn("Undo the switch")).prompt).toContain("deleted since")

    // Stop ends the turn, and the thread goes on to what was written since. A deleted one doesn't.
    yield* two.turns.reply(id, "Do this instead", build)
    yield* two.turns.stop(id)
    yield* turn("Do this instead")
    yield* two.turns.reply(id, "Never read", build)
    yield* two.turns.remove(id)
    yield* Effect.sleep("300 millis")
    expect((yield* received).filter(({ prompt }) => prompt.includes("Never read"))).toEqual([])
    yield* two.shutdown
  }), 60_000)

live("gives an agent at work what the person writes at its next step, and the rest once its turn ends", () =>
  Effect.gen(function* () {
    const { dir, server, received, turn, finish, act } = yield* setup(undefined, undefined, true)
    const turns = yield* server
    const id = yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const view = Option.getOrThrow(turns.open(id))
    const queued = Effect.map(view, ({ queued }) => queued.map(({ text, soon }) => [text, soon]))
    /** Has it read `count` messages, after which two are left. */
    const step = (call: Call, count = 1) => Effect.repeat(act(call, "Read", { file_path: "a.ts" }), { times: count - 1 }).pipe(
      Effect.andThen(queued.pipe(Effect.delay("10 millis"), Effect.repeat({ until: (now) => now.length === 2 }), Effect.timeout("30 seconds"))))

    // What is for later, or needs another mode, model or effort, is a turn of its own.
    yield* turns.reply(id, "Once you are done", build, undefined, "after")
    yield* turns.reply(id, "Think harder", { ...build, effort: "high" })
    yield* turns.reply(id, "Mind the tests", build)
    yield* turns.reply(id, "And the docs", build)
    expect(yield* queued).toEqual([["Once you are done", undefined], ["Think harder", undefined], ["Mind the tests", true], ["And the docs", true]])
    yield* step(lead, 2)
    expect(yield* queued).toEqual([["Once you are done", undefined], ["Think harder", undefined]])
    expect(yield* Effect.promise(() => readFile(join(dir, "letters"), "utf8"))).toBe("Mind the tests\nAnd the docs\n")
    expect(yield* received).toHaveLength(1)

    // It answers a question in the middle of a turn, unless it is older than that.
    yield* turns.reply(id, "Before it", build)
    yield* turns.ask(lead.token, { question: "Which first?", recommended: "System", others: [] })
    yield* step(lead)
    expect((yield* view).ask).toMatchObject({ question: "Which first?" })
    yield* turns.reply(id, "System", build)
    yield* step(lead)
    expect((yield* view).ask).toBeUndefined()

    // A command that waits for a yes or a no still does.
    expect(yield* Effect.flip(turns.guard(lead.token, "git push --force origin main"))).toContain("approval")
    yield* turns.reply(id, "Another thing", build)
    yield* step(lead)
    expect((yield* view).ask).toMatchObject({ command: "git push --force origin main" })

    // What it hadn't read by the end starts a turn, in the order in which all of it was written.
    yield* turns.reply(id, "Too late", build)
    yield* finish(lead, "Done")
    yield* finish(yield* turn("Once you are done"), "Fine")
    yield* finish(yield* turn("Think harder"), "Fine")
    const late = yield* turn("Too late")
    // Nothing is read twice, also not after a Stop.
    yield* turns.reply(id, "Stop and do this", build)
    yield* turns.stop(id)
    yield* finish(yield* turn("Stop and do this"), "Fine")
    yield* settled(turns, id, "done")
    expect(late.prompt).toBe("Too late")
    // None of those turns answered the command either. What the person writes once the thread rests does.
    expect((yield* view).ask).toMatchObject({ command: "git push --force origin main" })
    expect((yield* received).map(({ prompt }) => prompt.split("\n").at(-1))).toEqual(["Lead", "Once you are done", "Think harder", "Too late", "Stop and do this"])
    yield* turns.reply(id, "Leave it", build)
    yield* finish(yield* turn("Leave it"), "Fine")
    expect((yield* view).ask).toBeUndefined()
  }), 60_000)

live("gives a helper at work what its commander sends at its next step, and only once", () =>
  Effect.gen(function* () {
    const { server, received, turn, finish, act } = yield* setup(undefined, undefined, true)
    const turns = yield* server
    const id = yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const helper = yield* turns.create(lead.token, { title: "Theme switch", job: "builder", brief: "Add the switch" })
    const work = yield* turn("Add the switch")
    // Passed on in the middle of the turn that reads what the person wrote about the helper.
    yield* turns.reply(id, "System goes first", build, helper.id)
    const view = Option.getOrThrow(turns.open(id))
    const steps = <A>(call: Call, look: Effect.Effect<A, string>, until: (seen: A) => boolean) => Effect.andThen(act(call, "Read", { file_path: "a.ts" }),
      look.pipe(Effect.delay("10 millis"), Effect.repeat({ until }), Effect.timeout("30 seconds")))
    yield* steps(lead, view, ({ queued }) => queued.length === 0)
    // The crew view shows what the commander told it last, which isn't its job.
    const told = Effect.map(Option.getOrThrow(turns.get(helper.id)), ({ pulse }) => pulse?.told?.text)
    expect(yield* told).toBeUndefined()
    expect(yield* turns.message(lead.token, helper.id, "Put the system option first")).toContain("reads this at its next step")
    const passed = Effect.map(view, ({ passed }) => passed.map(({ text, state }) => [text, state]))
    expect(yield* passed).toEqual([["Put the system option first", "waiting"]])
    const [message] = (yield* Option.getOrThrow(turns.soFar(id))).said
    expect((yield* view).passed).toMatchObject([{ of: [{ turn: 1, id: message!.id }], changed: true }])
    expect((yield* view).passed[0]!.read).toBeUndefined()
    yield* steps(work, passed, ([note]) => note?.[1] === "working")
    expect(yield* told).toBe("Put the system option first")
    expect((yield* view).passed[0]!.read).toBeGreaterThanOrEqual((yield* view).passed[0]!.at)

    // One that comes too late is its next turn, and the first isn't in it.
    yield* turns.message(lead.token, helper.id, "And test it")
    yield* finish(work, "It is first")
    const more = yield* turn("And test it")
    expect(more.prompt).not.toContain("Put the system option first")
    // Its CLI has the prompt a moment before the log says that the turn started.
    yield* passed.pipe(Effect.delay("10 millis"), Effect.repeat({ until: (notes) => notes[1]?.[1] === "working" }), Effect.timeout("30 seconds"))
    expect(yield* passed).toEqual([["Put the system option first", "done"], ["And test it", "working"]])
    yield* finish(more, "It works")
    yield* settled(turns, helper.id, "done")
    yield* finish(lead, "Passed on")
    const result = yield* turn(results)
    expect(result.prompt).toContain("It is first")
    expect(result.prompt).toContain("It works")
    expect((yield* received).filter(({ prompt }) => !prompt.includes(results))).toHaveLength(3)
  }), 60_000)

live("cuts the step of an agent for a message that it is to read now, and the turn goes on", () =>
  Effect.gen(function* () {
    const { dir, server, received, turn, write, finish } = yield* setup(undefined, undefined, true)
    const turns = yield* server
    const id = yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const soFar = Option.getOrThrow(turns.soFar(id))
    const until = <A>(look: Effect.Effect<A, string>, is: (seen: A) => boolean) => look.pipe(Effect.delay("10 millis"), Effect.repeat({ until: is }), Effect.timeout("30 seconds"))
    const use = (call: Call, step: string) => write(call, { type: "assistant", message: { content: [{ type: "tool_use", id: step, name: "Bash", input: { command: "npm test" } }] } })
    yield* use(lead, "slow")
    yield* until(soFar, ({ steps }) => steps.length === 1)
    yield* turns.reply(id, "For later", build, undefined, "after")
    yield* turns.reply(id, "Only the inbox", build, undefined, "cut")
    const cut = yield* until(soFar, ({ said }) => said.length === 1)
    expect(cut).toMatchObject({ steps: [{ id: "slow", state: "cut" }], said: [{ text: "Only the inbox", steps: 1 }], status: { _tag: "Running" } })
    expect(yield* Effect.promise(() => readFile(join(dir, "letters"), "utf8"))).toMatch(/Cut short: `npm test`[^]*Only the inbox\n$/)
    expect(yield* state(turns, id)).toBe("running")
    expect(yield* received).toHaveLength(1)

    // On another effort it can't join the turn, which ends for it once a file is saved. Then it goes before what was to wait.
    yield* use(lead, "again")
    yield* write(lead, { type: "assistant", message: { content: [{ type: "tool_use", id: "save", name: "Write", input: { file_path: "a.ts" } }] } })
    yield* until(soFar, ({ steps }) => steps.length === 3)
    yield* turns.reply(id, "Think harder", { ...build, effort: "high" }, undefined, "cut")
    yield* Effect.sleep("300 millis")
    expect((yield* soFar).history).toEqual([])
    yield* write(lead, { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "save", content: "ok" }] } })
    const harder = yield* turn("Think harder")
    expect(harder.prompt).toMatch(/Cut short: `npm test`[^]*Think harder$/)
    expect((yield* soFar).history).toMatchObject([{ status: { _tag: "Done", ok: true }, steps: [{ state: "cut" }, { id: "again", state: "cut" }, { id: "save", state: "done" }] }])

    // Two at once, each on another effort: the turn of the first gives way to the second.
    yield* Effect.all([turns.reply(id, "Think less", { ...build, effort: "low" }, undefined, "cut"), turns.reply(id, "Think most", { ...build, effort: "max" }, undefined, "cut")], { concurrency: "unbounded" })
    yield* finish(yield* turn("Think most"), "Thought")
    yield* finish(yield* turn("For later"), "Fine")
    yield* settled(turns, id, "done")
    expect((yield* soFar).history).toMatchObject(["Lead", "Think harder", "Think less", "Think most"].map((text) => ({ asked: { text } })))
  }), 60_000)

live("cuts the step of a helper for a message about it, and has its commander mind that at its next step", () =>
  Effect.gen(function* () {
    const { dir, server, received, turn, finish, act, write } = yield* setup(undefined, undefined, true)
    const turns = yield* server
    const id = yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const helper = yield* turns.create(lead.token, { title: "Settings tests", job: "builder", brief: "Test the settings" })
    const other = yield* turns.create(lead.token, { title: "Icons", job: "builder", brief: "Draw the icons" })
    const work = yield* turn("Test the settings")
    const drawing = yield* turn("Draw the icons")
    const until = <A>(look: Effect.Effect<A, string>, is: (seen: A) => boolean) => look.pipe(Effect.delay("10 millis"), Effect.repeat({ until: is }), Effect.timeout("30 seconds"))
    const [view, its, letters] = [Option.getOrThrow(turns.open(id)), Option.getOrThrow(turns.soFar(helper.id)), Effect.promise(() => readFile(join(dir, "letters"), "utf8"))]
    for (const call of [work, drawing, lead]) yield* write(call, { type: "assistant", message: { content: [{ type: "tool_use", id: "slow", name: "Bash", input: { command: "npm test" } }] } })
    yield* until(its, ({ steps }) => steps.length === 1)
    yield* turns.reply(id, "Test it at phone size too", build, helper.id, "cut")

    // The helper has read it, while the commander still has its step.
    expect(yield* until(its, ({ said }) => said.length === 1)).toMatchObject({ steps: [{ state: "cut" }], said: [{ from: { text: "Test it at phone size too", yours: true } }] })
    const before = yield* view
    expect(before.queued).toMatchObject([{ text: "Test it at phone size too", cut: true, soon: true }])
    expect(before.passed).toMatchObject([{ thread: helper.id, of: [{ turn: 1, id: before.queued[0]!.id }], changed: false, cut: true, state: "working", read: expect.any(Number) }])
    expect(yield* letters).not.toContain("Don't send it again")
    for (const thread of [helper.id, other.id, id]) expect(yield* state(turns, thread)).toBe("running")

    yield* act(lead, "Read", { file_path: "a.ts" })
    const after = yield* until(view, ({ queued }) => queued.length === 0)
    expect(yield* letters).toContain("Don't send it again")
    const [said] = (yield* Option.getOrThrow(turns.soFar(id))).said
    expect(after.passed).toMatchObject([{ of: [{ turn: 1, id: said!.id }], changed: false }])
    // Sent on all the same, it doesn't reach the helper twice.
    expect(yield* turns.message(lead.token, helper.id, "Test it at phone size too")).toContain("already has this")
    expect((yield* Option.getOrThrow(turns.soFar(other.id))).steps).toMatchObject([{ state: "running" }])
    expect(yield* received).toHaveLength(3)
    yield* finish(work, "Both sizes work")
    yield* finish(drawing, "Drawn")
    for (const { id } of [helper, other]) yield* settled(turns, id, "done")
    yield* finish(lead, "Waiting")
    const result = yield* turn(results)
    expect(result.prompt).toContain("Both sizes work")
  }), 60_000)

live("cuts the step of a helper while its commander rests, and starts the commander with the same message", () =>
  Effect.gen(function* () {
    const { server, received, turn, finish, write } = yield* setup(undefined, undefined, true)
    const turns = yield* server
    const id = yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const helper = yield* turns.create(lead.token, { title: "Settings tests", job: "builder", brief: "Test the settings" })
    const work = yield* turn("Test the settings")
    yield* finish(lead, "Waiting")
    yield* settled(turns, id, "done")
    const its = Option.getOrThrow(turns.soFar(helper.id))
    yield* write(work, { type: "assistant", message: { content: [{ type: "tool_use", id: "slow", name: "Bash", input: { command: "npm test" } }] } })
    yield* its.pipe(Effect.delay("10 millis"), Effect.repeat({ until: ({ steps }) => steps.length === 1 }), Effect.timeout("30 seconds"))
    // Another effort is for the commander's own turn, and keeps nothing from the helper.
    yield* turns.reply(id, "Test it at phone size too", { ...build, effort: "high" }, helper.id, "cut")
    const told = yield* turn("Test it at phone size too")
    expect(told.prompt).toContain("Don't send it again")
    expect(told.prompt).not.toContain("Cut short")
    const read = yield* its.pipe(Effect.delay("10 millis"), Effect.repeat({ until: ({ said }) => said.length === 1 }), Effect.timeout("30 seconds"))
    expect(read).toMatchObject({ steps: [{ state: "cut" }], status: { _tag: "Running" } })
    const view = yield* Option.getOrThrow(turns.open(id))
    expect(view.queued).toEqual([])
    expect(view.passed).toMatchObject([{ thread: helper.id, of: [{ turn: 2 }], changed: false, read: expect.any(Number) }])
    expect(yield* turns.message(told.token, helper.id, "Test it at phone size too")).toContain("already has this")
    expect(yield* received).toHaveLength(3)
    // Once the helper is done, it is an ordinary message to the commander.
    yield* finish(work, "Tested")
    yield* settled(turns, helper.id, "done")
    yield* finish(told, "Minded")
    yield* finish(yield* turn(results), "Noted")
    yield* settled(turns, id, "done")
    yield* turns.reply(id, "One more thing", build, helper.id, "cut")
    expect((yield* turn("One more thing")).prompt).toContain("pass it on with send_message")
  }), 60_000)

live("gives the commander a message to be read now when its helper ends or is stopped in that moment", () =>
  Effect.gen(function* () {
    const { server, turn, finish } = yield* setup(undefined, undefined, true)
    const turns = yield* server
    const id = yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const view = Option.getOrThrow(turns.open(id))
    const names = ["Stopped", "Ended 0", "Ended 1", "Ended 2", "Ended 3", "Ended 4"]
    const helpers = yield* Effect.forEach(names, (title) => turns.create(lead.token, { title, job: "tester", brief: "Do " + title }))
    const calls = yield* Effect.forEach(names, (title) => turn("Do " + title))
    yield* Effect.all([turns.reply(id, "Words for Stopped", build, helpers[0]!.id, "cut"), turns.stop(helpers[0]!.id)], { concurrency: "unbounded" })
    for (const [index, name] of names.entries()) if (index > 0) {
      yield* finish(calls[index]!, "Done")
      if (index % 2) yield* settled(turns, helpers[index]!.id, "done")
      yield* turns.reply(id, "Words for " + name, build, helpers[index]!.id, "cut")
    }
    yield* Effect.sleep("1 second")
    // Either the helper has it, or the commander is to pass it on. None waits for a helper that is over.
    const { passed, queued } = yield* view
    expect(passed.filter(({ state }) => state === "waiting")).toEqual([])
    const direct = new Set(passed.filter(({ read }) => read !== undefined).map(({ text }) => text))
    const asked = Option.getOrThrow(turns.soFar(id)).pipe(Effect.map(({ said }) => said.map(({ text }) => text)))
    const kept = new Set([...direct, ...queued.map(({ text }) => text), ...(yield* asked)])
    expect(names.filter((name) => !kept.has("Words for " + name))).toEqual([])
    expect(yield* state(turns, helpers[0]!.id)).toBe("stopped")
  }), 60_000)

live("gives a commander what is for after a helper's work once that is over, at its next step or as a turn", () =>
  Effect.gen(function* () {
    const { server, received, turn, finish, act } = yield* setup(undefined, undefined, true)
    const turns = yield* server
    const id = yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const theme = yield* turns.create(lead.token, { title: "Theme switch", job: "builder", brief: "Add the switch" })
    const icons = yield* turns.create(lead.token, { title: "Icons", job: "builder", brief: "Draw the icons" })
    const work = yield* turn("Add the switch")
    const drawing = yield* turn("Draw the icons")
    const view = Option.getOrThrow(turns.open(id))
    const queued = Effect.map(view, ({ queued }) => queued.map(({ text, soon, done }) => [text, soon, done]))
    yield* turns.reply(id, "Then document it", build, theme.id, "done")
    yield* turns.reply(id, "Then compress them", build, icons.id, "done")
    expect(yield* queued).toEqual([["Then document it", undefined, true], ["Then compress them", undefined, true]])

    // The commander still works when the first is done, so it reads that at its next step.
    yield* finish(work, "Switch added")
    yield* settled(turns, theme.id, "done")
    yield* queued.pipe(Effect.delay("10 millis"), Effect.repeat({ until: ([first]) => first?.[1] === true }), Effect.timeout("30 seconds"))
    expect(yield* queued).toEqual([["Then document it", true, true], ["Then compress them", undefined, true]])
    yield* act(lead, "Read", { file_path: "a.ts" })
    yield* queued.pipe(Effect.delay("10 millis"), Effect.repeat({ until: (now) => now.length === 1 }), Effect.timeout("30 seconds"))

    // The other keeps waiting while the commander gets results and rests. What the person writes meanwhile goes first.
    yield* finish(lead, "Started two")
    yield* finish(yield* turn(results), "Noted")
    yield* settled(turns, id, "done")
    expect(yield* queued).toEqual([["Then compress them", undefined, true]])
    yield* turns.reply(id, "How is it going?", build)
    yield* finish(yield* turn("How is it going?"), "Well")
    yield* settled(turns, id, "done")
    expect((yield* received).filter(({ prompt }) => prompt.includes("Then compress them"))).toEqual([])
    yield* finish(drawing, "Icons drawn")
    const then = yield* turn("Then compress them")
    expect(then.prompt).toContain(`your helper "Icons" (thread ${icons.id})`)
    yield* turns.message(then.token, icons.id, "Then compress them")
    yield* turn("Then compress them", 2)
    expect((yield* view).passed).toMatchObject([{ thread: icons.id, changed: false }])
  }), 60_000)

live("asks before a message starts a helper again that was stopped with its crew, and follows it until it is read", () =>
  Effect.gen(function* () {
    const { server, received, turn, finish } = yield* setup()
    const turns = yield* server
    const id = yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const helper = yield* turns.create(lead.token, { title: "Theme switch", job: "builder", brief: "Add the switch" })
    yield* turn("Add the switch")
    yield* finish(lead, "Started one")
    yield* settled(turns, id, "done")
    yield* turns.reply(id, "Then document it", build, helper.id, "done")
    yield* turns.stop(id)

    // The commander gets the message, which was written before the Stop, so it can't start the helper again with it.
    const kept = yield* turn("Then document it")
    expect(kept.prompt).toContain("They stopped that helper")
    expect(yield* Effect.flip(turns.message(kept.token, helper.id, "Then document it"))).toContain("The user stopped this helper")
    expect(yield* state(turns, helper.id)).toBe("stopped")
    const question = { question: "Start it again?", recommended: "Yes", others: ["No"] }
    yield* turns.ask(kept.token, question)
    yield* finish(kept, "I kept it")
    yield* settled(turns, id, "done")

    // Once they agree it can, also in other words, and the person sees what became of theirs.
    yield* turns.answer(id, question.question, "Yes")
    const agreed = yield* turn("Yes")
    yield* turns.message(agreed.token, helper.id, "Write the docs for the switch")
    yield* turn("Write the docs for the switch")
    const passed = Effect.map(Option.getOrThrow(turns.open(id)), ({ passed }) => passed)
    yield* passed.pipe(Effect.delay("10 millis"), Effect.repeat({ until: ([note]) => note?.read !== undefined }), Effect.timeout("30 seconds"))
    expect(yield* passed).toMatchObject([{ of: [{ turn: 2 }], changed: true, state: "working" }])
    expect((yield* received).filter(({ prompt }) => prompt.includes("Then document it"))).toHaveLength(1)
  }), 60_000)

live("doesn't count what a commander kept for a stopped helper as passed on with a later message", () =>
  Effect.gen(function* () {
    const { server, turn, act } = yield* setup(undefined, undefined, true)
    const turns = yield* server
    const id = yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const helper = yield* turns.create(lead.token, { title: "Theme switch", job: "builder", brief: "Add the switch" })
    yield* turn("Add the switch")
    yield* turns.stop(helper.id)
    const view = Option.getOrThrow(turns.open(id))
    const tell = (text: string) => Effect.gen(function* () {
      yield* turns.reply(id, text, build, helper.id)
      yield* act(lead, "Read", { file_path: "a.ts" })
      yield* view.pipe(Effect.delay("10 millis"), Effect.repeat({ until: ({ queued }) => queued.length === 0 }), Effect.timeout("30 seconds"))
      return (yield* Option.getOrThrow(turns.soFar(id))).said.at(-1)!.id
    })
    yield* tell("Use the dark blue")
    const again = yield* tell("Start again")
    yield* turns.message(lead.token, helper.id, "Start again")
    yield* turn("Start again")
    const other = yield* tell("Another thing")
    yield* turns.message(lead.token, helper.id, "Put the system option first")
    expect((yield* view).passed.map(({ of }) => of)).toEqual([[{ turn: 1, id: again }], [{ turn: 1, id: other }]])
    expect((yield* view).crewed[0]!.again).toBeGreaterThan(0)
  }), 60_000)

live("asks a commander which of several messages its own words pass on", () =>
  Effect.gen(function* () {
    const { server, received, turn, act } = yield* setup(undefined, undefined, true)
    const turns = yield* server
    const id = yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const helper = yield* turns.create(lead.token, { title: "Theme switch", job: "builder", brief: "Add the switch" })
    yield* turn("Add the switch")
    const view = Option.getOrThrow(turns.open(id))
    const tell = (text: string) => Effect.gen(function* () {
      yield* turns.reply(id, text, build, helper.id)
      yield* act(lead, "Read", { file_path: "a.ts" })
      yield* view.pipe(Effect.delay("10 millis"), Effect.repeat({ until: ({ queued }) => queued.length === 0 }), Effect.timeout("30 seconds"))
      return { turn: 1, id: (yield* Option.getOrThrow(turns.soFar(id))).said.at(-1)!.id }
    })
    const pass = (text: string, on?: ReadonlyArray<number>) => turns.message(lead.token, helper.id, text, false, on)
    const ofs = Effect.map(view, ({ passed }) => passed.map(({ of, changed }) => [of, changed]))
    const one = yield* tell("Use blue")
    const two = yield* tell("Say it in Dutch")
    const refused = yield* Effect.flip(pass("Take the blue one"))
    expect(refused).toContain("1. Use blue\n2. Say it in Dutch")
    expect(yield* Effect.flip(pass("Take the blue one", [3]))).toContain("Not sent yet")
    expect(yield* ofs).toEqual([])
    // One by one, each has its own card. What is the commander's own is for none of them.
    yield* pass("Commit first", [])
    yield* pass("Take the blue one", [1])
    yield* pass("Write the labels in Dutch")
    expect(yield* ofs).toEqual([[[one], true], [[two], true]])

    // One that the person took back while the helper was stopped isn't for the helper.
    yield* turns.stop(helper.id)
    yield* tell("Use UTC")
    const last = yield* tell("Leave out the UTC, only add a title and go on")
    expect(yield* Effect.flip(pass("Put a title on top"))).toContain("Use UTC\n")
    yield* pass("Put a title on top", [4])
    yield* turn("Put a title on top")
    expect((yield* ofs).at(-1)).toEqual([[last], true])
    // All of them at once, word for word, needs no question.
    yield* tell("Make it wide")
    yield* tell("Make it low")
    yield* pass("Make it wide\n\nMake it low")
    expect((yield* ofs).at(-1)![1]).toBe(false)
    expect((yield* received).some(({ prompt }) => prompt.includes("Not sent yet"))).toBe(false)
  }), 60_000)

live("knows what a commander passes on before its CLI has said that it read that", () =>
  Effect.gen(function* () {
    const { server, turn, act } = yield* setup(undefined, undefined, true)
    const turns = yield* server
    const id = yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const helper = yield* turns.create(lead.token, { title: "Theme switch", job: "builder", brief: "Add the switch" })
    yield* turn("Add the switch")
    const view = Option.getOrThrow(turns.open(id))
    yield* turns.reply(id, "System goes first", build, helper.id)
    yield* view.pipe(Effect.delay("10 millis"), Effect.repeat({ until: ({ queued }) => queued[0]?.soon === true }), Effect.timeout("30 seconds"))
    const sending = yield* Effect.forkScoped(turns.message(lead.token, helper.id, "System goes first"), { startImmediately: true })
    yield* Effect.sleep("50 millis")
    yield* act(lead, "Read", { file_path: "a.ts" })
    yield* Fiber.join(sending)
    const [message] = (yield* Option.getOrThrow(turns.soFar(id))).said
    expect((yield* view).passed).toMatchObject([{ of: [{ turn: 1, id: message!.id }], changed: false }])
  }), 60_000)

live("keeps an agent's question for the user until they answer it, and only once", () =>
  Effect.gen(function* () {
    const { server, turn, finish } = yield* setup()
    const turns = yield* server
    const lead = yield* turns.start("Lead the release", build)
    const first = yield* turn("Lead the release")
    const helper = yield* turns.create(first.token, { title: "Check it", job: "builder", brief: "Check the release" })
    const checking = yield* turn("Check the release")
    const question = { question: "Publish 0.6.0?\nIt can't be undone.", recommended: "Yes, publish 0.6.0", others: ["Not yet"] }
    // A helper answers to its lead, not to the user.
    expect(yield* Effect.flip(turns.ask(checking.token, question))).toContain("final reply")
    yield* turns.ask(first.token, question)
    const waiting = Effect.map(turns.list, (threads) => needsYou(threads).map(({ id, ask }) => ({ id, ask })))
    expect(yield* waiting).toEqual([{ id: lead, ask: question }])
    yield* finish(first, "Publish 0.6.0?")
    yield* settled(turns, lead, "done")

    // The helper's result wakes the lead, which doesn't answer the question.
    yield* finish(checking, "All good")
    yield* finish(yield* turn(results), "Still waiting for the user")
    yield* settled(turns, helper.id, "done")
    yield* settled(turns, lead, "done")
    expect(yield* waiting).toEqual([{ id: lead, ask: question }])

    expect(yield* Effect.flip(turns.answer(lead, "An older question", "Yes"))).toContain("already answered")
    // The inbox's form sends the line break as "\r\n".
    yield* turns.answer(lead, question.question.replace("\n", "\r\n"), "Yes, publish 0.6.0")
    expect(yield* waiting).toEqual([])
    expect(yield* Effect.flip(turns.answer(lead, question.question, "Not yet"))).toContain("already answered")
    // A failure waits for the user too, and its answer continues the thread.
    yield* finish(yield* turn("Yes, publish 0.6.0"), "npm is down", false)
    yield* settled(turns, lead, "failed")
    expect(yield* waiting).toEqual([{ id: lead, ask: undefined }])
    yield* turns.answer(lead, "", "Try again")
    yield* turn("Try again")
    expect(yield* waiting).toEqual([])

    // Once its lead is gone, a helper has only the user to ask.
    yield* turns.remove(lead)
    yield* turns.reply(helper.id, "Go on alone", build)
    yield* turns.ask((yield* turn("Go on alone")).token, question)
    expect(yield* waiting).toEqual([{ id: helper.id, ask: question }])
  }), 60_000)

live("holds back a risky command until the user approves it, for that command and once", () =>
  Effect.gen(function* () {
    const { server, turn, finish } = yield* setup()
    const turns = yield* server
    const lead = yield* turns.start("Lead the release", build)
    const first = yield* turn("Lead the release")
    const helper = yield* turns.create(first.token, { title: "Push it", job: "builder", brief: "Push the release" })
    const pushing = yield* turn("Push the release")
    const waiting = Effect.map(turns.list, (threads) => needsYou(threads).map(({ id, ask }) => ({ id, command: ask?.command })))
    const push = "git push --force origin main"
    const question = "This force-push replaces commits that are already pushed."

    yield* turns.guard(pushing.token, "git push origin main")
    expect(yield* waiting).toEqual([])
    // The helper's lead can't approve this, so it reaches the user. Of several sent together, one does.
    const together = yield* Effect.all(Array.from({ length: 8 }, () => Effect.flip(turns.guard(pushing.token, push))), { concurrency: "unbounded" })
    expect(together.filter((reason) => reason.includes("is now in their inbox"))).toHaveLength(1)
    expect(yield* waiting).toEqual([{ id: helper.id, command: push }])
    // Its commander shows it once the helper's turn has ended.
    const asking = Effect.map(Option.getOrThrow(turns.open(lead)), ({ asking }) => asking.map(({ id, ask }) => ({ id, command: ask?.command })))
    expect(yield* asking).toEqual([])
    // Neither another command nor a question takes the place of the first request.
    expect(yield* Effect.flip(turns.guard(pushing.token, "git push origin --delete old"))).toContain("NOT added")
    expect(yield* waiting).toEqual([{ id: helper.id, command: push }])
    expect(yield* Effect.flip(turns.ask(pushing.token, { question: "May I?", recommended: "Yes", others: [] }))).toContain("already waits")
    yield* finish(pushing, "It waits for approval")
    yield* settled(turns, helper.id, "done")
    expect(yield* asking).toEqual([{ id: helper.id, command: push }])
    yield* finish(first, "Waiting")
    const told = yield* turn(results)
    expect(told.prompt).toContain("already in their inbox")
    yield* finish(told, "Still waiting")
    yield* settled(turns, lead, "done")

    // A page that still shows another command can't approve this one.
    expect(yield* Effect.flip(turns.answer(helper.id, question, "Yes, run it once", "git push -f"))).toContain("already answered")
    // Any other answer, such as a no, lets nothing through.
    yield* turns.answer(helper.id, question, "No, don't run it", push)
    const refused = yield* turn("No, don't run it")
    expect(yield* Effect.flip(turns.guard(refused.token, push))).toContain("approval")
    yield* finish(refused, "Tried again")
    yield* settled(turns, helper.id, "done")
    yield* finish(yield* turn("Tried again"), "Noted")
    yield* settled(turns, lead, "done")

    yield* turns.answer(helper.id, question, "Yes, run it once", push)
    const approved = yield* turn("approved this in the Adeptus Code inbox")
    expect(approved.prompt).toContain(push)
    expect((yield* Option.getOrThrow(turns.open(helper.id))).asked).toEqual({ _tag: "Decision", command: push, approved: true, text: "Yes, run it once" })
    expect(yield* waiting).toEqual([])
    expect(yield* Effect.flip(turns.guard(approved.token, push + " --tags"))).toContain("approval")
    yield* turns.guard(approved.token, push)
    expect(yield* Effect.flip(turns.guard(approved.token, push))).toContain("approval")
    // What came of it returns to the lead.
    yield* finish(approved, "Pushed at last")
    yield* turn("Pushed at last")
    // The approval ends with its turn.
    expect(yield* Effect.flip(turns.guard(approved.token, push))).toContain("ended")

    // An open question stays too.
    const other = yield* turns.start("Ask first", build)
    const { token } = yield* turn("Ask first")
    yield* turns.ask(token, { question: "Which branch?", recommended: "main", others: [] })
    expect(yield* Effect.flip(turns.guard(token, push))).toContain("NOT added")
    expect((yield* turns.list).find(({ id }) => id === other)?.ask?.question).toBe("Which branch?")
  }), 60_000)

live("keeps a commander's plan, its helpers' goals and its report, and stops a helper for it", () =>
  Effect.gen(function* () {
    const { server, received, turn, finish } = yield* setup()
    const turns = yield* server
    const id = yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const plan = [{ title: "Build the form", based_on: [] }, { title: "Save it", based_on: [1] }]
    const job = { title: "Form", job: "builder", brief: "Do the form", goals: ["It has labels", "It shows errors"], files: ["src/form.ts"] }
    expect(yield* Effect.flip(turns.create(lead.token, { ...job, step: 1 }))).toContain("Call set_plan first")
    expect(yield* Effect.flip(turns.setPlan(lead.token, [...plan].reverse()))).toContain("Step 1 can only be based on steps before it")
    expect(yield* Effect.flip(turns.setPlan(lead.token, [plan[0]!, { title: " build the form", based_on: [] }]))).toContain("Two steps are called")
    yield* turns.setPlan(lead.token, plan)
    expect(yield* Effect.flip(turns.create(lead.token, { ...job, step: 3 }))).toContain("steps 1 to 2")
    expect(yield* Effect.flip(turns.report(lead.token, "All fine"))).toContain("no helpers")
    const helper = yield* turns.create(lead.token, { ...job, step: 1 })
    const first = yield* turn("Do the form")
    expect(first.prompt).toContain("Goals:\n1. It has labels\n2. It shows errors\n")
    expect(first.prompt).toContain("Change only these files and folders: src/form.ts.")
    // The list says what it was asked, without what the server adds for its agent.
    expect((yield* turns.list).find(({ id }) => id === helper.id)?.brief).toBe("Do the form")

    // A helper marks its own goals, and nothing else of the crew.
    for (const refused of [turns.setPlan(first.token, plan), turns.report(first.token, "Fine"), turns.stopHelper(first.token, id)])
      expect(yield* Effect.flip(refused)).toContain("Only the thread that gave you this job")
    expect(yield* Effect.flip(turns.goalDone(first.token, 3))).toContain("numbered 1 to 2")
    expect(yield* turns.goalDone(first.token, 1)).toContain("Not done yet: 2.")
    yield* turns.report(lead.token, "Form is steady.")
    const crew = Effect.map(turns.crew(helper.id), Option.getOrThrow)
    expect(yield* crew).toMatchObject({ plan, report: { text: "Form is steady.", at: expect.any(Number) }, helpers: [{ step: "Build the form", goals: [{ text: "It has labels", done: expect.any(Number) }, { text: "It shows errors" }] }] })
    yield* turns.reopenGoal(lead.token, helper.id, 1)
    expect((yield* crew).helpers[0]!.goals!.filter(({ done }) => done !== undefined)).toEqual([])
    // The plan can be put in another order, but says who lost their step.
    expect(yield* turns.setPlan(lead.token, [{ title: "Save it", based_on: [] }])).toContain('"Form" had "Build the form"')
    yield* turns.setPlan(lead.token, plan)

    // What it was sent and hadn't read is what it reads next. The commander hears of that turn only.
    expect(yield* turns.message(lead.token, helper.id, "Use the shared type")).toContain("at its next step")
    expect(yield* turns.stopHelper(lead.token, helper.id)).toContain("goes on with what you sent it before")
    const second = yield* turn("Use the shared type")
    yield* turns.goalDone(second.token, 2)
    yield* finish(second, "It has the type")
    yield* finish(lead, "Waiting")
    const told = yield* turn(results)
    expect(told.prompt).toContain("It has the type")
    expect(told.prompt).toContain("It marked 1 of 2 goals as done. Not done:\n1. It has labels")
    expect(told.prompt).not.toContain("did not finish")
    // With nothing unread it stays stopped, and it isn't reported to who stopped it.
    yield* turns.message(told.token, helper.id, "Add the labels")
    yield* turn("Add the labels")
    expect(yield* turns.stopHelper(told.token, helper.id)).toContain("send_message starts its next turn")
    expect(yield* state(turns, helper.id)).toBe("stopped")
    expect(yield* Effect.flip(turns.stopHelper(told.token, helper.id))).toContain("isn't working")
    yield* finish(told, "Stopped it")
    yield* settled(turns, id, "done")
    yield* Effect.sleep("300 millis")
    expect((yield* received).filter(({ prompt }) => prompt.includes(results))).toHaveLength(1)
  }), 60_000)

live("tells a commander once of each trouble of a helper, whether it works or rests", () =>
  Effect.gen(function* () {
    const { server, received, turn, finish, act } = yield* setup()
    const turns = yield* server
    yield* turns.resume
    const id = yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const helper = yield* turns.create(lead.token, { title: "Theme", job: "builder", brief: "Do the theme", goals: ["It works"], files: ["src/theme.ts"] })
    const working = yield* turn("Do the theme")
    const word = Effect.map(Option.getOrThrow(turns.get(helper.id)), ({ pulse }) => pulse?.health.word)
    const reaches = (expected: string) => word.pipe(Effect.delay("10 millis"), Effect.repeat({ until: (now) => now === expected }), Effect.timeout("30 seconds"))
    yield* act(working, "Edit", { file_path: "src/theme.ts" })
    yield* reaches("Steady")
    yield* act(working, "Edit", { file_path: "src/app.ts" })
    yield* reaches("Off its brief")
    // It works, so it hears of this when its turn ends.
    yield* finish(lead, "Waiting")
    const notice = "Notice from the server"
    const strayed = yield* turn(notice)
    expect(strayed.prompt).toContain(`"Theme" (thread ${helper.id}) changed files that its job doesn't name: src/app.ts.`)
    expect((yield* Option.getOrThrow(turns.open(id))).asked).toMatchObject({ _tag: "Notices", notices: [{ thread: helper.id, turn: 1, word: "Off its brief" }] })
    yield* finish(strayed, "It may")
    yield* settled(turns, id, "done")

    // It rests, so the next trouble wakes it. The one it knows of doesn't come again.
    for (const line of [4, 9, 12]) yield* act(working, "Bash", { command: "npm run typecheck" }, `src/a.ts(${line},7): error TS2322: Wrong type.`)
    const circling = yield* turn(notice, 2)
    expect(circling.prompt).toContain("`npm run typecheck` failed 3 times in a row with: src/a.ts: error TS2322: Wrong type.")
    expect(circling.prompt).toContain("call stop_helper")
    expect(circling.prompt).not.toContain("doesn't name")
    yield* finish(circling, "Noted")
    yield* settled(turns, id, "done")
    yield* Effect.sleep("2500 millis")
    expect((yield* received).filter(({ prompt }) => prompt.includes(notice))).toHaveLength(2)
  }), 60_000)

live("has a helper wait for the thread it asked, and go on with its job once that answers", () =>
  Effect.gen(function* () {
    const { server, turn, finish } = yield* setup()
    const turns = yield* server
    yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const form = yield* turns.create(lead.token, { title: "Form", job: "builder", brief: "Do the form" })
    const theme = yield* turns.create(lead.token, { title: "Theme", job: "builder", brief: "Do the theme" })
    const [one, two] = [yield* turn("Do the form"), yield* turn("Do the theme")]
    const health = Effect.map(Option.getOrThrow(turns.get(theme.id)), ({ pulse }) => pulse?.health)
    yield* turns.message(two.token, form.id, "Which field?", true)
    yield* finish(two, "I asked")
    yield* settled(turns, theme.id, "done")
    expect(yield* health).toMatchObject({ word: "Waiting", reason: "For Form" })
    yield* finish(lead, "Waiting")
    expect((yield* turn("I asked")).prompt).toContain("waits for the answer")
    yield* finish(one, "The form is in")
    const asked = yield* turn("Which field?")
    expect(asked.prompt).toContain("The sender can't go on without your answer")
    yield* turns.message(asked.token, theme.id, "It is theme")
    const answered = yield* turn("It is theme")
    expect(answered.prompt).toContain("This answers what you asked")
    // Its turn can still be starting, which is a wait too.
    expect((yield* health)?.reason).not.toBe("For Form")
    const exchange = { sent: "Which field?", replied: "It is theme", asks: true }
    expect((yield* Option.getOrThrow(turns.open(theme.id))).exchanges).toMatchObject([{ thread: form.id, ...exchange }])
    expect((yield* Option.getOrThrow(turns.open(form.id))).exchanges).toMatchObject([{ thread: theme.id, ...exchange }])
    const kinds = (yield* turns.crew(theme.id)).pipe(Option.getOrThrow).events.flatMap(({ kind, by, to }) => ["question", "reply"].includes(kind) ? [[kind, by, ...to]] : [])
    expect(kinds).toEqual([["question", theme.id, form.id], ["reply", form.id, theme.id]])
    // What comes of the answer is still the commander's to hear.
    yield* finish(answered, "The switch uses theme")
    // Only then does the commander's turn end, or it gets the form's result alone, and this one a turn later.
    yield* settled(turns, theme.id, "done")
    yield* finish(yield* turn("I asked"), "Fine")
    expect((yield* turn("The switch uses theme")).prompt).toContain(results)
  }), 60_000)

live("tells who asked that no answer comes, and watches a turn that a question started", () =>
  Effect.gen(function* () {
    const { server, received, turn, finish, act } = yield* setup()
    const turns = yield* server
    yield* turns.resume
    const id = yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const form = yield* turns.create(lead.token, { title: "Form", job: "builder", brief: "Do the form", files: ["src/form.ts"] })
    const theme = yield* turns.create(lead.token, { title: "Theme", job: "builder", brief: "Do the theme" })
    yield* finish(yield* turn("Do the form"), "The form is in")
    yield* settled(turns, form.id, "done")
    const two = yield* turn("Do the theme")
    yield* turns.message(two.token, form.id, "Which field?", true)
    yield* finish(two, "I asked")
    yield* settled(turns, theme.id, "done")
    yield* finish(lead, "Waiting")
    yield* finish(yield* turn(results), "Noted")
    yield* settled(turns, id, "done")

    // Theme gave form this work, and the commander still hears that it goes wrong.
    const asked = yield* turn("Which field?")
    yield* act(asked, "Edit", { file_path: "src/app.ts" })
    const notice = yield* turn("Notice from the server")
    expect(notice.prompt).toContain(`"Form" (thread ${form.id}) changed files`)
    yield* finish(notice, "It may")
    yield* settled(turns, id, "done")

    // It answers only in its own thread. That goes to theme, and gives the commander nothing to do.
    yield* finish(asked, "The field is called theme")
    const answered = yield* turn("without sending you an answer")
    expect(answered.prompt).toContain("The field is called theme")
    const exchange = Effect.map(Option.getOrThrow(turns.open(theme.id)), ({ exchanges }) => exchanges.at(-1))
    expect(yield* exchange).toMatchObject({ sent: "Which field?", replied: "The field is called theme", asks: true })
    yield* Effect.sleep("300 millis")
    expect((yield* received).filter(({ prompt }) => prompt.includes(results) && prompt.includes("The field is called"))).toEqual([])

    // One that is stopped before it reads a question can't answer it.
    yield* finish(answered, "The switch is in")
    const told = yield* turn("The switch is in")
    yield* turns.message(told.token, form.id, "Add a label")
    yield* turns.message(told.token, theme.id, "Add an icon")
    const [labels, icon] = [yield* turn("Add a label"), yield* turn("Add an icon")]
    yield* turns.message(icon.token, form.id, "Which icon?", true)
    yield* finish(icon, "I asked again")
    yield* settled(turns, theme.id, "done")
    // Stopped to read it now, it still can.
    expect(yield* turns.stopHelper(told.token, form.id)).toContain("goes on with what you sent")
    const again = yield* turn("Which icon?")
    expect(again.token).not.toBe(labels.token)
    yield* turns.stop(form.id)
    expect((yield* turn("gets no answer")).prompt).toContain("It didn't finish: Stopped.")
    expect(yield* exchange).toMatchObject({ sent: "Which icon?", missed: true })
  }), 60_000)

live("lets an answer through after the last message, but no question with it", () =>
  Effect.gen(function* () {
    const { server, turn, finish } = yield* setup()
    const turns = yield* server
    const [a, b] = [yield* turns.start("First", build), yield* turns.start("Second", build)]
    yield* finish(yield* turn("Second"), "Ready")
    yield* settled(turns, b, "done")
    const ask = (from: Call, to: string, text: string, more = true) => Effect.andThen(turns.message(from.token, to, text, more), finish(from, text + " is sent"))
    yield* ask(yield* turn("First"), b, "Which one?")
    yield* ask(yield* turn("Which one?"), a, "Which color?")
    yield* ask(yield* turn("Which color?"), b, "Which size?")
    const last = yield* turn("Which size?")
    expect(yield* Effect.flip(turns.message(last.token, a, "Large, or?", true))).toContain("needs_reply false")
    yield* turns.message(last.token, a, "Large")
    // Each still owes the other the answer to an earlier question, and nothing after that.
    const third = yield* turn("Large")
    yield* turns.message(third.token, b, "Red")
    yield* finish(last, "Said it")
    const fourth = yield* turn("Red")
    yield* turns.message(fourth.token, a, "The big one")
    yield* finish(third, "Said it too")
    const done = yield* turn("The big one")
    expect(yield* Effect.flip(turns.message(done.token, b, "Thanks"))).toContain("already passed 3 messages")
  }), 60_000)

live("keeps each question open until its own answer comes, whatever turns come between", () =>
  Effect.gen(function* () {
    const { server, received, turn, finish } = yield* setup()
    const turns = yield* server
    const id = yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const [form, theme, icons] = yield* Effect.forEach(["form", "theme", "icons"], (name) => turns.create(lead.token, { title: name, job: "builder", brief: "Do the " + name }))
    const [one, two, three] = [yield* turn("Do the form"), yield* turn("Do the theme"), yield* turn("Do the icons")]
    const health = Effect.map(Option.getOrThrow(turns.get(form!.id)), ({ pulse }) => pulse?.health)
    const told = Effect.map(received, (all) => all.filter(({ prompt }) => prompt.includes("Note from the server")))
    // Two for theme and one for icons, all in the same millisecond. Theme answers the first, and says
    // nothing to the second.
    const clock = yield* Clock.Clock
    const now = yield* Clock.currentTimeMillis
    yield* Effect.gen(function* () {
      yield* turns.message(one.token, theme!.id, "Which field?", true)
      yield* turns.message(one.token, icons!.id, "Which size?", true)
      yield* turns.message(one.token, theme!.id, "Which default?", true)
    }).pipe(Effect.provideService(Clock.Clock, Object.assign(Object.create(clock), { currentTimeMillisUnsafe: () => now, currentTimeMillis: Effect.succeed(now) })))
    yield* finish(one, "I asked three things")
    yield* settled(turns, form!.id, "done")
    yield* finish(two, "The theme is in")
    const both = yield* turn("Which default?")
    yield* turns.message(both.token, form!.id, "The field is theme")
    const second = yield* turn("The field is theme")
    // A turn about something else changes nothing, nor does what the commander wants meanwhile.
    yield* turns.message(lead.token, form!.id, "Add a label too")
    yield* finish(second, "Used the field")
    yield* finish(yield* turn("Add a label too"), "Added the label")
    yield* settled(turns, form!.id, "done")
    expect(yield* health).toMatchObject({ word: "Waiting", reason: "For icons" })
    expect(yield* told).toEqual([])

    yield* finish(both, "System is the default")
    const third = yield* turn("System is the default")
    expect(third.prompt).toContain("You asked: Which default?")
    expect(third.prompt).not.toContain("Which size?")
    yield* finish(third, "Used the default")
    yield* settled(turns, form!.id, "done")
    expect(yield* health).toMatchObject({ word: "Waiting", reason: "For icons" })
    // Stopped before it read the question.
    yield* turns.stop(icons!.id)
    const fourth = yield* turn("You asked: Which size?")
    expect(fourth.prompt).toContain("gets no answer")
    const { exchanges } = yield* Option.getOrThrow(turns.open(form!.id))
    expect(exchanges.map(({ sent, replied, missed }) => [sent, replied, missed])).toEqual([
      ["Which field?", "The field is theme", undefined], ["Which default?", "System is the default", undefined],
      ["Which size?", "It was stopped before it read the question.", true],
    ])
    yield* finish(fourth, "Went on without it")
    yield* settled(turns, form!.id, "done")
    expect((yield* health)?.word).toBe("Finished")
    yield* Effect.sleep("300 millis")
    expect(yield* told).toHaveLength(2)
    expect(yield* state(turns, id)).toBe("running")
    expect(three.prompt).toContain("Do the icons")
  }), 60_000)

live("lets a question back pass before the first one is answered, or ends", () =>
  Effect.gen(function* () {
    const { server, turn, finish } = yield* setup()
    const turns = yield* server
    const [a, b] = [yield* turns.start("First", build), yield* turns.start("Second", build)]
    yield* finish(yield* turn("Second"), "Ready")
    yield* settled(turns, b, "done")
    const ask = (from: Call, to: string, text: string, more = true) => Effect.andThen(turns.message(from.token, to, text, more), finish(from, text + " is sent"))
    // The third message answers the question back. The first still gets its answer after that.
    yield* ask(yield* turn("First"), b, "Which one?")
    yield* ask(yield* turn("Which one?"), a, "Of which kind?")
    yield* ask(yield* turn("Of which kind?"), b, "Of the round kind", false)
    const back = yield* turn("Of the round kind")
    expect(back.prompt).toContain("still waits for your answer")
    yield* turns.message(back.token, a, "Then the red one")
    const answered = yield* turn("Then the red one")
    expect(answered.prompt).toContain("This answers what you asked")
    expect((yield* Option.getOrThrow(turns.open(a))).exchanges.map(({ sent, replied }) => [sent, replied])).toEqual([["Of which kind?", "Of the round kind"], ["Which one?", "Then the red one"]])
    yield* finish(back, "Told it")
    yield* finish(answered, "Took it")
    yield* settled(turns, a, "done")

    // Each reads the other's question and asks one more. Nobody answers, and yet nobody waits for ever.
    yield* turns.reply(a, "Once more", build)
    yield* ask(yield* turn("Once more"), b, "Question 1")
    yield* ask(yield* turn("Question 1"), a, "Question 2")
    yield* ask(yield* turn("Question 2"), b, "Question 3")
    yield* finish(yield* turn("Question 3"), "End of 3")
    yield* finish(yield* turn("You asked: Question 3"), "End of 2")
    yield* finish(yield* turn("You asked: Question 2"), "End of 1")
    yield* finish(yield* turn("You asked: Question 1"), "All known")
    yield* Effect.sleep("300 millis")
    expect([yield* state(turns, a), yield* state(turns, b)]).toEqual(["done", "done"])
  }), 60_000)

live("ends a crew's waits when a person stops it, also after a restart, but tells a thread outside it", () =>
  Effect.gen(function* () {
    const { server, received, turn, finish } = yield* setup()
    const start = Effect.gen(function* () {
      const scope = yield* Scope.make()
      const turns = yield* Scope.provide(server, scope)
      yield* turns.resume
      return { turns, shutdown: Scope.close(scope, Exit.void) }
    })
    const one = yield* start
    const outside = yield* one.turns.start("Outside", build)
    const other = yield* turn("Outside")
    const id = yield* one.turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const form = yield* one.turns.create(lead.token, { title: "Form", job: "builder", brief: "Do the form" })
    const theme = yield* one.turns.create(lead.token, { title: "Theme", job: "builder", brief: "Do the theme" })
    const asking = yield* turn("Do the form")
    yield* turn("Do the theme")
    yield* one.turns.message(asking.token, theme.id, "Which field?", true)
    yield* one.turns.message(other.token, theme.id, "Which color?", true)
    yield* finish(asking, "I asked")
    yield* finish(other, "I asked too")
    yield* finish(lead, "Waiting")
    yield* finish(yield* turn(results), "Noted")
    yield* settled(one.turns, id, "done")
    const health = (turns: Turns) => Effect.map(Option.getOrThrow(turns.get(form.id)), ({ state, pulse }) => [state, pulse?.health.word])
    expect(yield* health(one.turns)).toEqual(["done", "Waiting"])

    yield* one.turns.stop(id)
    expect(yield* health(one.turns)).toEqual(["stopped", "Stopped"])
    yield* finish(yield* turn("You asked: Which color?"), "Went on without it")
    yield* settled(one.turns, outside, "done")
    yield* one.shutdown
    const between = yield* start
    yield* between.shutdown
    const two = yield* start
    yield* Effect.sleep("500 millis")
    expect((yield* received).filter(({ prompt }) => prompt.includes("Which field?") || prompt.includes(results))).toHaveLength(1)
    expect(yield* health(two.turns)).toEqual(["stopped", "Stopped"])
    // The commander takes it up again, and nothing of the old question comes with that.
    yield* two.turns.reply(id, "Take it up again", build)
    const again = yield* turn("Take it up again")
    yield* two.turns.message(again.token, form.id, "Finish the form")
    yield* finish(yield* turn("Finish the form"), "The form is in")
    yield* settled(two.turns, form.id, "done")
    expect((yield* health(two.turns))[1]).toBe("Finished")
    yield* finish(again, "Waiting")
    expect((yield* turn("The form is in")).prompt).not.toContain("waits for the answer")
    yield* two.shutdown
  }), 60_000)

live("starts nothing after a Stop, whatever was about to end, and still delivers what had been finished", () =>
  Effect.gen(function* () {
    // A merge that has begun can't be cut short.
    const { server, received, turn, finish } = yield* setup("5 minutes", () => Effect.as(Effect.sleep("400 millis"), { ok: true, commit: "abc1234" }))
    const turns = yield* server
    const outside = yield* turns.start("Outside", build)
    const other = yield* turn("Outside")
    const id = yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const form = yield* turns.create(lead.token, { title: "Form", job: "builder", brief: "Do the form" })
    const theme = yield* turns.create(lead.token, { title: "Theme", job: "builder", brief: "Do the theme" })
    const asking = yield* turn("Do the form")
    yield* turn("Do the theme")
    yield* turns.message(asking.token, theme.id, "Which field?", true)
    yield* turns.message(asking.token, outside, "Which color?", true)
    yield* finish(asking, "The form is in")
    const merge = Effect.map(Option.getOrThrow(turns.get(form.id)), ({ worktree }) => worktree?.state)
    yield* merge.pipe(Effect.delay("5 millis"), Effect.repeat({ until: (now) => now === "merging" }), Effect.timeout("30 seconds"))
    const before = (yield* received).length

    yield* turns.stop(id)
    yield* Effect.sleep("700 millis")
    expect(yield* received).toHaveLength(before)
    expect(yield* Effect.forEach([id, form.id, theme.id], (thread) => state(turns, thread))).toEqual(["stopped", "stopped", "stopped"])
    expect(yield* merge).toBe("merged")
    // An answer from outside the crew comes too late.
    yield* finish(other, "Asked something")
    const late = yield* turn("Which color?")
    expect(yield* Effect.flip(turns.message(late.token, form.id, "Red"))).toContain("Only its commander can start it again")

    // What was merged isn't lost, and only the commander starts a helper again, not another helper.
    yield* turns.reply(id, "Go on", build)
    yield* finish(yield* turn("Go on"), "Going on")
    const told = yield* turn(results)
    expect(told.prompt).toContain(`"Form" (thread ${form.id}) finished`)
    expect(told.prompt).toContain("The form is in")
    yield* turns.message(told.token, theme.id, "Take the theme up again")
    const again = yield* turn("Take the theme up again")
    expect(yield* Effect.flip(turns.message(again.token, form.id, "Hello"))).toContain("Only its commander can start it again")

    // The same goes for a helper that the person stops alone, once its work is in.
    yield* turns.message(told.token, form.id, "Add a label")
    const label = yield* turn("Add a label")
    yield* turns.message(label.token, theme.id, "Which size?", true)
    yield* finish(label, "The label is in")
    yield* merge.pipe(Effect.delay("5 millis"), Effect.repeat({ until: (now) => now === "merging" }), Effect.timeout("30 seconds"))
    yield* turns.stop(form.id)
    yield* finish(told, "Waiting")
    yield* finish(yield* turn("the user stopped"), "Noted")
    expect((yield* turn("The label is in")).prompt).toContain(results)
    expect(yield* state(turns, form.id)).toBe("stopped")
  }), 60_000)

live("answers each of several changes at once from what it left behind, and keeps them all in one order", () =>
  Effect.gen(function* () {
    const { dir, server, turn } = yield* setup()
    const turns = yield* server
    const id = yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const goals = ["One", "Two", "Three", "Four", "Five"]
    const helper = yield* turns.create(lead.token, { title: "Form", job: "builder", brief: "Do the form", goals })
    const { token } = yield* turn("Do the form")
    const atOnce = { concurrency: "unbounded" } as const
    const left = Effect.map(Option.getOrThrow(turns.get(helper.id)), (thread) => thread.goals!.flatMap(({ done }, index) => done === undefined ? [index + 1] : []))
    const marked = Effect.map(Effect.forEach([1, 2, 3, 4, 5], (goal) => turns.goalDone(token, goal), atOnce), (answers) =>
      answers.map((answer) => answer.match(/Not done yet: (.*)\./)?.[1]!.split(", ").length ?? 0).sort())

    expect(yield* marked).toEqual([0, 1, 2, 3, 4])
    expect(yield* left).toEqual([])
    yield* Effect.forEach([1, 2, 3, 4, 5], (goal) => turns.reopenGoal(lead.token, helper.id, goal), atOnce)
    expect(yield* left).toEqual([1, 2, 3, 4, 5])
    expect(yield* marked).toEqual([0, 1, 2, 3, 4])

    // The file has the changes in the order they count in, or a restart would let another one win.
    const plans = Array.from({ length: 20 }, (_, index) => `Plan ${index}`)
    yield* Effect.forEach(plans, (title) => turns.setPlan(lead.token, [{ title, based_on: [] }]), atOnce)
    const written = (yield* Effect.promise(() => readFile(join(dir, id + ".jsonl"), "utf8"))).trim().split("\n")
      .flatMap((line) => { const { event } = JSON.parse(line); return event._tag === "plan" ? [event.steps[0].title] : [] })
    expect([...written].sort()).toEqual([...plans].sort())
    expect((yield* Effect.map(turns.crew(id), Option.getOrThrow)).plan[0]!.title).toBe(written.at(-1))
  }),
)

live("totals what a helper worked and used, while it runs and however its turns end", () =>
  Effect.gen(function* () {
    const { dir, server, turn, finish, write } = yield* setup()
    const start = Effect.gen(function* () {
      const scope = yield* Scope.make()
      return { turns: yield* Scope.provide(server, scope), shutdown: Scope.close(scope, Exit.void) }
    })
    const one = yield* start
    const lead = yield* one.turns.start("Lead", build)
    const first = yield* turn("Lead")
    const { id } = yield* one.turns.create(first.token, { title: "Form", job: "builder", brief: "Do the form" })
    const read = (turns: Turns) => Option.getOrThrow(turns.get(id))
    const until = (turns: Turns, reached: (thread: Effect.Success<ReturnType<typeof read>>) => boolean) =>
      read(turns).pipe(Effect.delay("10 millis"), Effect.repeat({ until: reached }), Effect.timeout("30 seconds"))
    /** One message, twice. */
    const uses = (id: string, input: number, cached: number) => {
      const line = { type: "assistant", message: { id, content: [], usage: { input_tokens: input, cache_read_input_tokens: cached, output_tokens: 0 } } }
      return [line, line]
    }

    // It runs.
    const job = yield* turn("Do the form")
    yield* write(job, ...uses("a", 10, 100))
    const running = yield* until(one.turns, ({ tokens }) => tokens === 110)
    expect(running).toMatchObject({ state: "running", cached: 100, worked: 0, pulse: { tokens: 110, cached: 100 } })
    expect(running.workingSince).toBeGreaterThanOrEqual(running.began!)
    // It only waits for a background command, and then goes on.
    yield* write(job, { type: "system", subtype: "background_tasks_changed", tasks: [{}] }, { type: "result", duration_ms: 1, usage: { input_tokens: 10, cache_read_input_tokens: 100, output_tokens: 0 } })
    const waiting = yield* until(one.turns, ({ waiting }) => waiting === true)
    expect(waiting.workingSince).toBeUndefined()
    expect(waiting.worked).toBeGreaterThan(0)
    yield* write(job, { type: "system", subtype: "background_tasks_changed", tasks: [] }, { type: "system", subtype: "init", model: "m", session_id: "s" }, ...uses("b", 1, 110))
    const again = yield* until(one.turns, ({ tokens }) => tokens === 221)
    expect(again.worked).toBe(waiting.worked)
    expect(again.workingSince).toBeGreaterThan(running.workingSince!)

    // It is stopped, and keeps both.
    yield* one.turns.stop(lead)
    const stopped = yield* read(one.turns)
    expect(stopped).toMatchObject({ state: "stopped", tokens: 221, cached: 210, workingSince: undefined })
    expect(stopped.worked).toBeGreaterThan(again.worked!)

    // The server restarts in its next turn.
    yield* one.turns.reply(lead, "Go on", build)
    yield* one.turns.message((yield* turn("Go on")).token, id, "Finish the form")
    yield* write(yield* turn("Finish the form"), ...uses("c", 5, 0))
    yield* until(one.turns, ({ tokens }) => tokens === 226)
    yield* one.shutdown
    const two = yield* start
    const restarted = yield* read(two.turns)
    expect(restarted).toMatchObject({ state: "stopped", tokens: 226, cached: 210, workingSince: undefined })

    // One that ends keeps the time it had, though its agent says it took less. Its result doesn't tell its tokens.
    yield* two.turns.reply(lead, "Once more", build)
    yield* two.turns.message((yield* turn("Once more")).token, id, "Now really")
    const last = yield* turn("Now really")
    yield* write(last, ...uses("d", 4, 0))
    const before = yield* until(two.turns, ({ tokens }) => tokens === 230)
    const seen = before.worked! + (yield* Clock.currentTimeMillis) - before.workingSince!
    yield* finish(last, "Done")
    yield* settled(two.turns, id, "done")
    const ended = yield* read(two.turns)
    expect(ended).toMatchObject({ tokens: 230, cached: 210, workingSince: undefined })
    expect(ended.worked).toBeGreaterThanOrEqual(seen)
    yield* two.shutdown

    // A log from before turns kept a count: a result that took longer than the log saw, one
    // that took less, a failure, and a result that says nothing.
    const log = (...entries: ReadonlyArray<readonly [number, object]>) => entries.map(([at, event]) => JSON.stringify({ at, event }) + "\n").join("")
    const [prompt, began] = [{ _tag: "prompt", text: "Old" }, { _tag: "start", model: "m", session: "s" }]
    yield* Effect.promise(() => writeFile(join(dir, "old.jsonl"), log(
      [0, prompt], [2, began], [9, { _tag: "done", ok: true, ms: 8000, tokens: 50 }],
      [0, prompt], [2, began], [9, { _tag: "done", ok: true, ms: 6500 }],
      [0, prompt], [3, began], [7, { _tag: "failed", reason: "Stopped." }],
      [0, prompt], [1, began], [3, { _tag: "done", ok: true, ms: 0 }],
      [0, prompt], [8, { _tag: "failed", reason: "It never started." }],
    )))
    const three = yield* start
    const old = yield* Option.getOrThrow(three.turns.get("old"))
    expect(old).toMatchObject({ turns: 5, worked: 21_000, tokens: 50, workingSince: undefined, cached: undefined })
    yield* three.shutdown
  }),
)

live("lists a thread that needs the person whatever its age, and a helper's commander with it", () =>
  Effect.gen(function* () {
    const { dir, server } = yield* setup()
    const now = yield* Clock.currentTimeMillis
    const hours = (count: number) => now - count * 3600_000
    const ask = { _tag: "ask", question: "Which one?", recommended: "A", others: [] }
    const done = { _tag: "done", ok: true, ms: 1, turns: 1 }
    const failed = { _tag: "failed", reason: "The CLI crashed." }
    const held = [done, { _tag: "landed", ok: false, reason: "Tests failed" }]
    // Oldest first, with the hours since each was active.
    const old: ReadonlyArray<readonly [id: string, age: number, prompt: object, ...events: ReadonlyArray<object>]> = [
      ["asks", 900, {}, ask, done],
      ["quiet", 800, {}, done],
      ["lead", 700, {}, { _tag: "child", thread: "helper" }, { _tag: "child", thread: "other" }, done],
      ["other", 699, { parent: "lead" }, done],
      ["helper", 698, { parent: "lead" }, ask, done],
      ["gone", 600, {}, failed],
      ["calm", 60, {}, { _tag: "child", thread: "fell" }, done],
      ["fell", 59, { parent: "calm" }, failed],
      ["orphan", 58, { parent: "deleted" }, failed],
      ["held", 57, { worktree: true, mode: "build" }, ...held],
      ["failed", 56, {}, failed],
    ]
    const put = async (id: string, age: number, prompt: object, ...events: ReadonlyArray<object>) => {
      const file = join(dir, id + ".jsonl")
      const lines = [{ at: 0, began: hours(age), event: { _tag: "prompt", text: id, ...prompt } }, ...events.map((event) => ({ at: 0, event }))]
      await writeFile(file, lines.map((line) => JSON.stringify(line) + "\n").join(""))
      await utimes(file, hours(age) / 1000, hours(age) / 1000)
    }
    yield* Effect.promise(() => Promise.all([...old.map((thread) => put(...thread)), ...Array.from({ length: 55 }, (_, n) => put("new" + n, 1 + n / 100, {}, done))]))
    const older = (turns: Turns) => Effect.map(turns.list, (all) => {
      const ids = all.map(({ id }) => id)
      expect(ids.filter((id) => id.startsWith("new"))).toHaveLength(50)
      return ids.filter((id) => !id.startsWith("new"))
    })
    const turns = yield* server
    expect(yield* older(turns)).toEqual(["failed", "held", "orphan", "lead", "helper", "asks", "other"])

    // The next listing doesn't read the files again.
    yield* Effect.promise(() => rm(join(dir, "failed.jsonl")))
    expect(yield* older(turns)).toEqual(["failed", "held", "orphan", "lead", "helper", "asks", "other"])

    // An answer makes it a recent thread that asks nothing.
    yield* turns.answer("asks", ask.question, "A")
    expect((yield* turns.list)[0]).toMatchObject({ id: "asks", ask: undefined })
    yield* turns.stop("asks")
    // Another server finds the others in their files.
    const restarted = yield* server
    expect((yield* restarted.list).slice(50).map(({ id }) => id)).toEqual(["held", "orphan", "lead", "helper", "other"])
    // Deleting a commander stops its crew, which takes back what a helper asked.
    yield* restarted.remove("lead")
    expect((yield* restarted.list).slice(50).map(({ id }) => id)).toEqual(["held", "orphan"])
  }),
)

live("closes a tab without touching the thread, until it is opened, written to or needs the person", () =>
  Effect.gen(function* () {
    const { server, turn, finish } = yield* setup()
    const turns = yield* server
    const id = yield* turns.start("Ship the board", build)
    const read = Effect.map(Option.getOrThrow(turns.get(id)), ({ closed, state, updated }) => ({ closed, state, updated }))
    const lead = yield* turn("Ship the board")
    const helper = yield* turns.create(lead.token, { title: "Build it", job: "builder", brief: "Write the code" })
    // Somebody works on it, and goes on.
    yield* turns.closeTabs([id, "gone"], "closed")
    expect(yield* read).toMatchObject({ closed: true, state: "running" })
    yield* turns.closeTabs([id], "back")
    expect((yield* read).closed).toBeUndefined()
    // A helper has no tab, and a thread without a branch of its own can't be said to be over.
    yield* turns.closeTabs([helper.id, id], "over")
    expect((yield* read).closed).toBeUndefined()

    yield* turns.closeTabs([id], "closed")
    yield* finish(lead, "Waiting for it")
    yield* settled(turns, id, "done")
    expect((yield* read).closed).toBe(true)
    // Its helper's result isn't the person's word, but a question is for them.
    yield* finish(yield* turn("Write the code"), "Built")
    const woken = yield* turn(results)
    expect((yield* read).closed).toBe(true)
    yield* turns.ask(woken.token, { question: "Which one?", recommended: "A", others: ["B"] })
    expect((yield* read).closed).toBeUndefined()
    yield* turns.closeTabs([id], "closed")
    yield* finish(woken, "All done")
    yield* settled(turns, id, "done")
    expect((yield* read).closed).toBe(true)
    const { updated } = yield* read
    yield* turns.closeTabs([id], "back")
    yield* turns.closeTabs([id], "closed")
    expect(yield* read).toEqual({ closed: true, state: "done", updated })
    yield* turns.reply(id, "Go on", build)
    expect((yield* read).closed).toBeUndefined()
    yield* turns.closeTabs([id], "closed")
    yield* finish(yield* turn("Go on"), "No", false)
    yield* settled(turns, id, "failed")
    expect((yield* read).closed).toBeUndefined()
  }))
