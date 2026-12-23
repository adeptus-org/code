import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect, Exit, Fiber, Option, Scope, Stream, type Duration } from "effect"
import { expect, it } from "@effect/vitest"
import { live } from "./live.fake"
import { needsYou } from "./threads"
import { makeTurns } from "./turns.server"

// Threads that an agent creates to work for it. The stand-in CLI records each turn it is given,
// then stays busy until the test ends that turn with a reply or an error.
interface Call {
  readonly token: string
  readonly prompt: string
}
const build = { mode: "build", model: "default", effort: "medium" } as const

const setup = (idleAfter: Duration.Input = "5 minutes") => Effect.gen(function* () {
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
    let prompt = ""
    process.stdin.on("data", (c) => (prompt += c)).on("end", () => {
      say({ type: "system", subtype: "init", model: "m", session_id: "s" })
      fs.appendFileSync(dir + "/calls", JSON.stringify({ token, prompt }) + "\\n")
      const timer = setInterval(() => {
        if (!fs.existsSync(dir + "/" + token)) return
        clearInterval(timer)
        const { reply, ok } = JSON.parse(fs.readFileSync(dir + "/" + token, "utf8"))
        say({ type: "stream_event", event: { type: "content_block_start", content_block: { type: "text" } } })
        say({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: reply } } })
        say({ type: "result", is_error: !ok, duration_ms: 1, num_turns: 1 })
      }, 10)
    })`
  const server = makeTurns({ command: [process.execPath, "-e", script, "--"], grace: 0, dir, messages: true, idleAfter })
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
  return { server, received, turn, finish }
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
    const planner = yield* turns.create(first.token, { title: "Plan it", brief: "Write the plan", model: "haiku" })
    yield* Fiber.interrupt(reader)
    const builder = yield* turns.create(first.token, { title: "Build it", brief: "Write the code" })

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

live("reports a helper that failed or that a person stopped", () =>
  Effect.gen(function* () {
    const { server, turn, finish } = yield* setup()
    const turns = yield* server
    yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const failing = yield* turns.create(lead.token, { title: "Failing", brief: "Job one" })
    const halted = yield* turns.create(lead.token, { title: "Halted", brief: "Job two" })
    yield* finish(yield* turn("Job one"), "Half of it", false)
    yield* turn("Job two")
    // Only the commander gives a helper instructions, whether it works or has ended.
    const theirs = "Only its commander"
    expect(yield* Effect.flip(turns.reply(halted.id, "Do it my way", build))).toContain(theirs)
    yield* turns.stop(halted.id)
    yield* settled(turns, failing.id, "failed")
    for (const refused of [turns.reply(failing.id, "Again", build), turns.retry(failing.id, 1, {}), turns.answer(failing.id, "", "Again"), turns.forward(halted.id, failing.id)])
      expect(yield* Effect.flip(refused)).toContain(theirs)
    yield* finish(lead, "Waiting")
    const { prompt } = yield* turn(results)
    expect(prompt).toContain(`"Failing" (thread ${failing.id}) did not finish: the agent reported an error.\n\nHalf of it`)
    expect(prompt).toContain(`"Halted" (thread ${halted.id}) did not finish: the user stopped it.`)
  }))

live("stops the helpers with the thread that asked, whether it is working or waiting for them", () =>
  Effect.gen(function* () {
    const { server, received, turn, finish } = yield* setup()
    const turns = yield* server
    const id = yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    // Three jobs run at once; the fourth waits for a slot, and a person still gets one.
    const helpers = yield* Effect.forEach([1, 2, 3, 4], (n) => turns.create(lead.token, { title: "Job " + n, brief: "Do job " + n }))
    yield* Effect.forEach([1, 2, 3], (n) => turn("Do job " + n))
    yield* finish(lead, "Waiting")
    yield* settled(turns, id, "done")
    // Until its CLI has exited, the lead still holds the slot this person gets.
    yield* Stream.runDrain(Option.getOrThrow(turns.read(id, 0)))
    yield* turns.start("Someone else's question", build)
    yield* turn("Someone else's question")
    expect((yield* received).filter(({ prompt }) => prompt.includes("Do job 4"))).toEqual([])

    yield* turns.stop(id)
    expect(yield* Effect.forEach(helpers, (helper) => state(turns, helper.id))).toEqual(["stopped", "stopped", "stopped", "stopped"])
    yield* Effect.sleep("200 millis")
    // The person ended this work, so nothing wakes the lead and the waiting job never starts.
    expect((yield* received).filter(({ prompt }) => prompt.includes(results) || prompt.includes("Do job 4"))).toEqual([])

    // A result that was ready when the lead itself was stopped waits for the person's next turn.
    yield* turns.reply(id, "Try again", build)
    const again = yield* turn("Try again")
    const kept = yield* turns.create(again.token, { title: "Kept", brief: "Do the last job" })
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
    const helper = yield* turns.create(first.token, { title: "Helper", brief: "Do a job" })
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
    const ready = yield* one.turns.create(lead.token, { title: "Ready", brief: "Quick job" })
    yield* one.turns.create(lead.token, { title: "Cut", brief: "Slow job" })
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

live("limits who can create threads and how much work they give out before a person writes", () =>
  Effect.gen(function* () {
    const { server, turn, finish } = yield* setup()
    const turns = yield* server
    const job = { title: "Job", brief: "Do a job" }
    yield* turns.start("Only plan", { ...build, mode: "plan" })
    expect(yield* Effect.flip(turns.create((yield* turn("Only plan")).token, job))).toContain("Plan mode")

    const id = yield* turns.start("Lead", build)
    const lead = yield* turn("Lead")
    const helper = yield* turns.create(lead.token, job)
    expect(yield* Effect.flip(turns.create((yield* turn("Do a job")).token, job))).toContain("can't create its own")
    for (let n = 2; n <= 12; n++) yield* turns.create(lead.token, job)
    expect(yield* Effect.flip(turns.create(lead.token, job))).toContain("given out 12 jobs")
    expect(yield* Effect.flip(turns.message(lead.token, helper.id, "More"))).toContain("given out 12 jobs")

    // A person's next message allows more.
    yield* turns.stop(id)
    yield* turns.reply(id, "Go on", build)
    const next = yield* turn("Go on")
    yield* turns.create(next.token, { title: "After", brief: "Do one more" })
    yield* finish(next, "Fine")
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
    const helper = yield* one.turns.create(lead.token, { title: "Theme switch", brief: "Add the switch" })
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

live("keeps an agent's question for the user until they answer it, and only once", () =>
  Effect.gen(function* () {
    const { server, turn, finish } = yield* setup()
    const turns = yield* server
    const lead = yield* turns.start("Lead the release", build)
    const first = yield* turn("Lead the release")
    const helper = yield* turns.create(first.token, { title: "Check it", brief: "Check the release" })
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
    const helper = yield* turns.create(first.token, { title: "Push it", brief: "Push the release" })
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

live("frees a thread whose sender left while it waited for a turn to end", () =>
  Effect.gen(function* () {
    const { server, turn, finish } = yield* setup()
    const turns = yield* server
    const id = yield* turns.start("Mine", build)
    yield* finish(yield* turn("Mine"), "Done")
    yield* settled(turns, id, "done")
    for (let n = 1; n <= 4; n++) yield* turns.start("Other " + n, build)

    const left = yield* Effect.forkChild(turns.reply(id, "Lost", build))
    yield* Effect.sleep("200 millis")
    yield* Fiber.interrupt(left)

    yield* finish(yield* turn("Other 1"), "Done")
    yield* turns.reply(id, "Again", build)
    yield* turn("Again")
  }), 60_000)
