import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Effect, Option } from "effect"
import { expect } from "@effect/vitest"
import { builtInJobs } from "../../model/crew"
import { live } from "../../testing/live.fake"
import { stillWords } from "../../model/main"
import type { Job, ThreadSummary } from "../../model/threads"
import { build, commits, conversing, reach, rests, stands, text, type Turns } from "../../testing/worktree.fake"

// The line of helpers that need the files of their conversation's worktree to stay still.

const of = (turns: Turns, id: string) => Effect.suspend(() => Option.getOrThrow(turns.get(id)))
const ended = (nth: number) => (thread: ThreadSummary) => thread.turns === nth && rests(thread)
const subjects = (cwd: string) => execFileSync("git", ["log", "--reverse", "--format=%s", "main.."], { cwd, encoding: "utf8" }).trim().split("\n")

live("has helpers take turns in the order of the plan, each from the committed work of the one before", () =>
  Effect.gen(function* () {
    const { git, start, call, received, release, ran } = yield* conversing
    const { turns } = yield* start(true, undefined, builtInJobs)
    const lead = yield* turns.start("Lead it\nHOLD", build)
    const leading = yield* call("Lead it")
    yield* turns.setPlan(leading.token, ["One", "Two", "Test"].map((title) => ({ title, done: false, based_on: [] })))
    const one = yield* turns.create(leading.token, { title: "One", job: "builder", step: 1, brief: commits("one.txt") + "\nBuild one\nHOLD" })
    const building = yield* call("Build one")
    // Created before the second, but it is for a later step.
    const test = yield* turns.create(leading.token, { title: "Test", job: "tester", step: 3, brief: "SH cat one.txt two.txt\nTest both\nHOLD" })
    const two = yield* turns.create(leading.token, { title: "Two", job: "builder", step: 2, brief: `SH cat one.txt\n${commits("two.txt")}\n${commits("more.txt")}\nBuild two\nHOLD` })
    expect(two.note).toContain(`The thread waits in line, at place 1: "One" works in the worktree now.`)
    expect(yield* of(turns, two.id)).toMatchObject({ state: "running", inLine: { place: 1, thread: one.id, name: "One", why: "works" }, pulse: { health: { word: "Waiting", reason: "For One" } } })
    expect(yield* of(turns, test.id)).toMatchObject({ inLine: { place: 2, thread: two.id, name: "Two", why: "waits" } })
    expect((yield* of(turns, one.id)).inLine).toBeUndefined()

    // Those that only plan don't wait, however many there are.
    const plans = yield* Effect.forEach(["Read a", "Read b", "Read c"], (brief) => turns.create(leading.token, { title: brief, job: "builder", mode: "plan", brief: brief + "\nHOLD" }))
    const reading = [yield* call("Read a"), yield* call("Read b"), yield* call("Read c")]
    expect((yield* received).filter(({ prompt }) => /Build two|Test both/.test(prompt))).toEqual([])
    yield* Effect.forEach(reading, release)
    for (const { id } of plans) yield* reach(turns, id, rests)

    yield* release(building)
    const second = yield* call("Build two")
    expect([building.cwd, second.cwd, reading[0]!.cwd]).toEqual([leading.cwd, leading.cwd, leading.cwd])
    expect(yield* of(turns, one.id)).toMatchObject({ state: "done", worktree: { state: "merged", shared: true } })
    expect(yield* ran).toBe("types\ntests\n")
    expect(yield* of(turns, test.id)).toMatchObject({ inLine: { place: 1, thread: two.id, why: "works" } })

    // More work for one that is done goes before those that haven't begun.
    const three = yield* turns.create(leading.token, { title: "Three", job: "builder", brief: commits("three.txt") + "\nBuild three" })
    expect(yield* turns.message(leading.token, one.id, commits("fix.txt") + "\nFix one")).toContain("waits in line, at place 1")
    expect((yield* of(turns, three.id)).inLine?.place).toBe(2)
    // A test comes after all the builders, also after one that has no step.
    expect((yield* of(turns, test.id)).inLine?.place).toBe(3)
    // One that only waits can be dropped.
    expect(yield* turns.stopHelper(leading.token, three.id)).toContain("out of the line")
    yield* release(second)
    const testing = yield* call("Test both")
    yield* turns.verdict(testing.token, true, "Both work")
    yield* release(testing)
    expect(yield* reach(turns, test.id, rests)).toMatchObject({ state: "done", worktree: undefined })
    expect(subjects(leading.cwd)).toEqual(["one.txt", "two.txt", "more.txt", "fix.txt"])
    expect((yield* of(turns, three.id)).state).toBe("stopped")

    // Whose commits are whose.
    const [first, last] = [yield* turns.merges, git(leading.cwd, "rev-parse", "--short=7", "HEAD")]
    const made = (id: string) => first.find(({ thread }) => thread === id)?.made ?? []
    expect(made(one.id)).toHaveLength(2)
    expect(made(one.id).at(-1)?.commit).toBe(last)
    expect(made(two.id).map(({ base, commit }) => git(leading.cwd, "log", "--reverse", "--format=%s", `${base}..${commit}`))).toEqual(["two.txt\nmore.txt"])

    yield* release(leading)
    yield* reach(turns, lead, stands("ready"))
  }), 120_000)

live("gives a builder its work back until it is committed and passes the checks, and only then starts the next one", () =>
  Effect.gen(function* () {
    const { git, start, call, received, release, mend } = yield* conversing
    const { turns } = yield* start()
    const lead = yield* turns.start("Lead it\nHOLD", build)
    const leading = yield* call("Lead it")
    yield* Effect.promise(() => writeFile(mend, "git rm -qf --ignore-unmatch broken; git add -A; git commit -qm mended"))
    const one = yield* turns.create(leading.token, { title: "One", job: "builder", brief: commits("broken") + "\nHOLD" })
    const two = yield* turns.create(leading.token, { title: "Two", job: "builder", brief: "SH echo x > left.txt\nBuild two" })
    yield* release(yield* call(commits("broken")))
    const back = yield* call("try 1 of 3")
    expect(back.prompt).toContain("a.test.ts broke")
    // Between its two turns it rests for a moment.
    yield* reach(turns, two.id, ended(2))
    // The second one began only after the first one's second turn.
    const order = (yield* received).map(({ prompt }) => prompt.includes("Build two") ? "two" : prompt.includes("try 1 of 3") ? "back" : "").filter(Boolean)
    expect(order).toEqual(["back", "two", "back"])
    expect(yield* of(turns, one.id)).toMatchObject({ turns: 2, worktree: { state: "merged" }, stuck: undefined })
    // It had left a file that wasn't committed.
    expect((yield* received).at(-1)!.prompt).toContain("left.txt")
    expect(yield* of(turns, two.id)).toMatchObject({ turns: 2, worktree: { state: "merged" } })
    expect(git(leading.cwd, "status", "--porcelain")).toBe("")
    yield* release(leading)
    // Its commander hears only how it ended.
    const { prompt } = yield* call("Results from the threads")
    expect(prompt).toContain("passed the checks")
    expect(prompt).not.toContain("NOT finished")
    yield* reach(turns, lead, stands("ready"))
  }), 120_000)

live("waits for a stuck builder until its work is set aside, and changes nothing when that conflicts", () =>
  Effect.gen(function* () {
    const { git, start, call, release } = yield* conversing
    const { turns } = yield* start()
    const lead = yield* turns.start("Lead it\nHOLD", build)
    const leading = yield* call("Lead it")
    const good = yield* turns.create(leading.token, { title: "Good", job: "builder", brief: commits("a.txt", "good") })
    yield* reach(turns, good.id, rests)
    const stuck = yield* turns.create(leading.token, { title: "Stuck", job: "builder", brief: `${commits("a.txt", "stuck")}\n${commits("broken")}\nSH echo x > half.txt` })
    const next = yield* turns.create(leading.token, { title: "Next", job: "builder", brief: "Build next\n" + commits("next.txt") })
    yield* reach(turns, stuck.id, ended(3))
    yield* Effect.sleep("500 millis")
    expect(yield* of(turns, stuck.id)).toMatchObject({ turns: 3, stuck: true, worktree: { state: "held" }, pulse: { health: { word: "Not finished" } } })
    expect(yield* of(turns, next.id)).toMatchObject({ inLine: { place: 1, thread: stuck.id, name: "Stuck", why: "stuck" } })
    // Meanwhile nobody else changes files there.
    expect((yield* Effect.flip(turns.guardEdit(leading.token, [join(leading.cwd, "a.txt")]))).message).toContain("isn't finished")
    // Under later work of another one, it can't be taken out by itself.
    const before = git(leading.cwd, "rev-parse", "HEAD")
    expect((yield* Effect.flip(turns.setAside(leading.token, good.id))).message).toMatch(/isn't ready|conflict/)
    expect(git(leading.cwd, "rev-parse", "HEAD")).toBe(before)

    // The commander hears of it once.
    yield* release(leading)
    const told = yield* call("NOT finished")
    expect(told.prompt).toContain("set_aside")
    expect((yield* reach(turns, lead, stands("held"))).conversation?.why).toContain(`The work of "Stuck" isn't finished`)
    yield* turns.reply(lead, "Go on without it\nHOLD", build)
    const again = yield* call("Go on without it")
    expect(yield* turns.setAside(again.token, stuck.id)).toContain(`"Next"`)
    yield* reach(turns, next.id, rests)
    expect(yield* of(turns, next.id)).toMatchObject({ worktree: { state: "merged" } })
    expect(git(leading.cwd, "ls-files")).toBe(".gitignore\na.txt\nnext.txt")
    expect(yield* text(leading.cwd, "a.txt")).toBe("good\n")
    // All of it is still in the history, also what it hadn't committed.
    expect(git(leading.cwd, "log", "--format=%s")).toContain("Set aside \"Stuck\"")
    const aside = (yield* of(turns, stuck.id)).aside!
    expect(git(leading.cwd, "show", aside.commit + "^:half.txt")).toBe("x")
    expect(yield* of(turns, stuck.id)).toMatchObject({ state: "stopped", stuck: undefined, pulse: { health: { word: "Stopped", reason: "Its work was set aside" } } })
    expect((yield* turns.merges).map(({ thread }) => thread).sort()).toEqual([good.id, next.id].sort())

    // One whose lines another one changed since.
    const over = yield* turns.create(again.token, { title: "Over", job: "builder", brief: commits("a.txt", "over") })
    yield* reach(turns, over.id, rests)
    const head = git(leading.cwd, "rev-parse", "HEAD")
    expect((yield* Effect.flip(turns.setAside(again.token, good.id))).message).toContain("a.txt")
    expect([git(leading.cwd, "rev-parse", "HEAD"), git(leading.cwd, "status", "--porcelain")]).toEqual([head, ""])
    // One that isn't stuck can be taken back too.
    yield* turns.setAside(again.token, next.id)
    expect(existsSync(join(leading.cwd, "next.txt"))).toBe(false)
    yield* release(again)
    yield* reach(turns, lead, stands("ready"))
  }), 120_000)

live("waits for the commander's own edits, tells it once, and never mixes them up with a builder's work", () =>
  Effect.gen(function* () {
    const { git, start, call, received, release } = yield* conversing
    const { turns } = yield* start()
    const lead = yield* turns.start("Lead it\nSH echo mine > a.txt\nHOLD", build)
    const leading = yield* call("Lead it")
    const one = yield* turns.create(leading.token, { title: "One", job: "builder", brief: commits("one.txt") + "\nBuild one\nHOLD" })
    expect(one.note).toContain("once you have committed or undone that")
    expect(yield* of(turns, one.id)).toMatchObject({ inLine: { place: 1, thread: lead, why: "edits" } })
    // It can still see to its own files.
    yield* turns.guardEdit(leading.token, [join(leading.cwd, "a.txt")])
    yield* release(leading)
    const told = yield* call("keeps \"One\"")
    expect(told.prompt).toContain("a.txt")
    yield* reach(turns, lead, ended(2))
    yield* Effect.sleep("3 seconds")
    expect((yield* received).filter(({ prompt }) => prompt.includes("keeps \"One\""))).toHaveLength(1)
    expect((yield* turns.open(lead).pipe(Option.getOrThrow)).asked).toMatchObject({ _tag: "Line", thread: one.id })
    expect(yield* text(leading.cwd, "a.txt")).toBe("mine\n")

    // Once they are committed, by whomever, it starts by itself.
    git(leading.cwd, "commit", "-qam", "own")
    const building = yield* call("Build one")
    yield* turns.reply(lead, "Do more\nHOLD", build)
    const more = yield* call("Do more")
    for (const command of ["git commit -am x", "git checkout -- .", "git switch main", "git reset --hard"])
      expect((yield* Effect.flip(turns.guard(more.token, command, leading.cwd))).message).toContain(`"One" works in this worktree now`)
    yield* turns.guard(more.token, "git log --oneline", leading.cwd)
    expect((yield* Effect.flip(turns.guardEdit(more.token, ["src/a.ts"]))).message).toContain("works in this worktree now")
    yield* turns.guardEdit(more.token, ["/tmp/notes.txt"])
    yield* turns.guard(building.token, "git commit -am x", leading.cwd)
    yield* release(building)
    yield* reach(turns, one.id, rests)
    yield* turns.guardEdit(more.token, ["src/a.ts"])
    expect(git(leading.cwd, "show", "--format=%s", "--name-only", "HEAD")).toBe("one.txt\n\none.txt")
  }), 120_000)

live("tells the commander which files a tester changed, and leaves them as they are", () =>
  Effect.gen(function* () {
    const { git, start, call, release } = yield* conversing
    const { turns } = yield* start(true, undefined, builtInJobs)
    yield* turns.start("Lead it\nHOLD", build)
    const leading = yield* call("Lead it")
    const clean = yield* turns.create(leading.token, { title: "Clean", job: "tester", brief: "Look only" })
    yield* reach(turns, clean.id, rests)
    const messy = yield* turns.create(leading.token, { title: "Messy", job: "tester", brief: "SH echo x > junk.txt && echo y > a.txt && echo z > .adeptus-code-is-ignored && mkdir -p node_modules2" })
    yield* reach(turns, messy.id, rests)
    const next = yield* turns.create(leading.token, { title: "Next", job: "tester", brief: "Look again" })
    expect(next.note).toContain("junk.txt")
    expect(yield* of(turns, next.id)).toMatchObject({ inLine: { why: "edits" } })
    yield* release(leading)
    const { prompt } = yield* call("Results from the threads")
    const [about, other] = prompt.split("\n\n---\n\n").filter((part) => /^"(Messy|Clean)"/.test(part)).sort().reverse()
    expect(about).toContain("Files that differ:")
    expect(about).toContain("junk.txt")
    expect(about).toContain("a.txt")
    expect(other).not.toContain("differ")
    expect(yield* text(leading.cwd, "junk.txt")).toBe("x\n")
    expect(yield* text(leading.cwd, "a.txt")).toBe("y\n")
    git(leading.cwd, "checkout", "-q", "a.txt")
    git(leading.cwd, "clean", "-qfd")
    yield* reach(turns, next.id, rests)
  }), 120_000)

live("says that a tester moved the branch or checked out something else", () =>
  Effect.gen(function* () {
    const { start, call, release } = yield* conversing
    const { turns } = yield* start(true, undefined, builtInJobs)
    yield* turns.start("Lead it\nHOLD", build)
    const leading = yield* call("Lead it")
    const one = yield* turns.create(leading.token, { title: "Commits", job: "tester", brief: commits("found.txt") })
    yield* reach(turns, one.id, rests)
    const two = yield* turns.create(leading.token, { title: "Leaves", job: "tester", brief: "SH git checkout -q --detach main" })
    yield* reach(turns, two.id, rests)
    yield* release(leading)
    const { prompt } = yield* call("Results from the threads")
    const part = (name: string) => prompt.split("\n\n---\n\n").find((part) => part.startsWith(`"${name}"`))
    expect(part("Commits")).toContain("found.txt")
    expect(part("Commits")).toMatch(/isn't as it was before\. \S+/)
    expect(part("Leaves")).toMatch(/isn't as it was before\. \S+/)
  }), 120_000)

live("has the one that a restart cut off go on by itself in its place, and keeps the others in their order", () =>
  Effect.gen(function* () {
    const { start, call, received, git, mend } = yield* conversing
    const one = yield* start()
    const lead = yield* one.turns.start("Lead it\nHOLD", build)
    const leading = yield* call("Lead it")
    yield* one.turns.setPlan(leading.token, ["A", "B", "C"].map((title) => ({ title, done: false, based_on: [] })))
    const a = yield* one.turns.create(leading.token, { title: "A", job: "builder", step: 1, brief: "SH echo half > half.txt\nSAYS\nBuild a\nHOLD" })
    yield* call("Build a")
    const c = yield* one.turns.create(leading.token, { title: "C", job: "builder", step: 3, brief: commits("c.txt") + "\nBuild c" })
    const b = yield* one.turns.create(leading.token, { title: "B", job: "builder", step: 2, brief: commits("b.txt") + "\nBuild b" })
    yield* reach(one.turns, a.id, ({ preview }) => preview === "On it.")
    yield* one.shutdown
    expect((yield* received).filter(({ prompt }) => /Build b|Build c/.test(prompt))).toEqual([])
    // What it left uncommitted is still there for it to finish.
    yield* Effect.promise(() => writeFile(mend, "grep -q half half.txt && git add -A && git commit -qm half"))

    const { turns } = yield* start()
    const back = yield* call("it restarted and cut your turn off")
    // In its own session, which knows the job.
    expect(back.args[back.args.indexOf("--resume") + 1]).toBe("s")
    expect(back.prompt).not.toContain("Build a")
    yield* reach(turns, c.id, rests)
    expect(subjects(leading.cwd)).toEqual(["half", "b.txt", "c.txt"])
    expect(git(leading.cwd, "status", "--porcelain")).toBe("")
    expect((yield* of(turns, a.id)).turns).toBe(2)
    expect((yield* of(turns, b.id)).turns).toBe(1)
    yield* reach(turns, lead, stands("ready"))
    // It was no try, and its commander only hears how it ended.
    const prompts = (yield* received).map(({ prompt }) => prompt)
    expect(prompts.some((prompt) => /isn't finished yet|did not finish|cut off by a restart/.test(prompt))).toBe(false)
    expect(prompts.filter((prompt) => prompt.includes('"A" (thread'))).toHaveLength(1)
  }), 120_000)

live("keeps what a commander sent a busy helper over a restart, and gives it that once, unless the person stopped it", () =>
  Effect.gen(function* () {
    const { start, call, received, release } = yield* conversing
    const one = yield* start()
    yield* one.turns.start("Lead it\nHOLD", build)
    const leading = yield* call("Lead it")
    const a = yield* one.turns.create(leading.token, { title: "A", job: "builder", brief: "SAYS\nBuild a\nHOLD" })
    const b = yield* one.turns.create(leading.token, { title: "B", job: "builder", brief: "Build b\nHOLD" })
    const c = yield* one.turns.create(leading.token, { title: "C", job: "builder", mode: "plan", brief: "Read c\nHOLD" })
    yield* call("Build a")
    yield* call("Read c")
    yield* one.turns.message(leading.token, a.id, "SAYS\nBlue for a\nHOLD")
    expect(yield* one.turns.message(leading.token, b.id, "Green for b")).toMatch(/reads this once it does\. .*"A" works in the worktree now/)
    yield* one.turns.message(leading.token, c.id, "Red for c")
    yield* one.turns.stop(c.id)
    yield* reach(one.turns, a.id, ({ preview }) => preview === "On it.")
    yield* one.shutdown
    expect((yield* received).filter(({ prompt }) => /(Blue|Green|Red) for/.test(prompt))).toEqual([])

    // It goes on where it was, and then does that. A second restart in the middle doesn't give it that again.
    const two = yield* start()
    yield* release(yield* call("it restarted and cut your turn off"))
    yield* release(yield* call("Build b"))
    yield* call("Blue for a")
    yield* reach(two.turns, a.id, ({ turns, preview }) => turns === 3 && preview === "On it.")
    yield* two.shutdown
    const { turns } = yield* start()
    yield* call("Green for b")
    yield* reach(turns, b.id, ended(2))
    yield* reach(turns, a.id, rests)
    // An agent without its session gets all that was said before too, ahead of what it is asked now.
    const asked = (yield* received).map(({ prompt }) => prompt.split("Current request:").at(-1)!)
    const sent = (text: string) => asked.filter((prompt) => prompt.includes("Do this in your own thread") && prompt.includes(text)).length
    expect([sent("Blue for a"), sent("Green for b"), sent("Red for c")]).toEqual([1, 1, 0])
    expect((yield* of(turns, c.id)).state).toBe("stopped")
  }), 120_000)

live("doesn't tell a commander that a helper did not finish while that goes on with what it was sent before two restarts", () =>
  Effect.gen(function* () {
    const { start, call, received, release, stay } = yield* conversing
    const one = yield* start()
    const lead = yield* one.turns.start("Lead it\nHOLD", build)
    const leading = yield* call("Lead it")
    const a = yield* one.turns.create(leading.token, { title: "A", job: "builder", brief: "SAYS\nBuild a\nHOLD" })
    yield* reach(one.turns, a.id, ({ preview }) => preview === "On it.")
    yield* one.turns.message(leading.token, a.id, "Blue for a\nHOLD")
    yield* Effect.promise(() => writeFile(stay, ""))
    yield* one.shutdown
    // It does nothing before the next one, so it doesn't go on with its first turn again.
    const two = yield* start()
    yield* call("it restarted and cut your turn off")
    yield* two.shutdown

    const { turns } = yield* start()
    const blue = yield* call("Blue for a")
    yield* reach(turns, lead, rests)
    yield* Effect.sleep("500 millis")
    const told = Effect.map(received, (all) => all.filter(({ prompt }) => prompt.split("Current request:").at(-1)!.includes('"A" (thread')).map(({ prompt }) => prompt))
    expect(yield* told).toEqual([])
    yield* release(blue)
    yield* call('"A" (thread')
    yield* reach(turns, lead, ended(2))
    expect(yield* told).toEqual([expect.stringMatching(/"A" \(thread [\w-]+\) finished/)])
  }), 120_000)

const axe: Job = { id: "axe", name: "Design check", does: "Looks at the design.", on: true, may: "read", starts: "builders" }
for (const job of ["tester", "axe"]) live(`has a helper with the job ${job} go on after a restart, with the files that it left`, () =>
  Effect.gen(function* () {
    const { start, call, received, release, stay } = yield* conversing
    const jobs = [...builtInJobs.map((each) => ({ ...each, on: each.id === "builder" || each.id === job })), ...(job === "axe" ? [axe] : [])]
    const one = yield* start(true, undefined, jobs)
    const lead = yield* one.turns.start("Lead it\nHOLD", build)
    const leading = yield* call("Lead it")
    yield* one.turns.create(leading.token, { title: "One", job: "builder", brief: commits("one.txt") + "\nBuild one" })
    const test = yield* one.turns.create(leading.token, { title: "Test", job, brief: "SH echo found > found.txt\nSAYS\nTry it\nHOLD" })
    yield* call("Try it")
    yield* reach(one.turns, test.id, ({ preview }) => preview === "On it.")
    yield* Effect.promise(() => writeFile(stay, ""))
    yield* one.shutdown

    const { turns } = yield* start(true, undefined, jobs)
    const back = yield* call("it restarted and cut your turn off")
    expect(back.args).toContain("--resume")
    expect(yield* of(turns, test.id)).toMatchObject({ state: "running", turns: 2, inLine: undefined })
    yield* turns.verdict(back.token, true, "It works")
    yield* release(back)
    yield* reach(turns, test.id, ended(2))
    const told = yield* call("Verdict: it passes")
    expect(told.prompt).toContain("Files that differ: found.txt")
    expect((yield* received).filter(({ prompt }) => /did not finish|NO verdict/.test(prompt))).toEqual([])
    yield* reach(turns, lead, rests)
  }), 120_000)

live("leaves one that restarts cut off again and again to its commander, says why the line stands still, and starts nobody that was stopped", () =>
  Effect.gen(function* () {
    const { start, call, received, release, stay } = yield* conversing
    yield* Effect.promise(() => writeFile(stay, ""))
    const one = yield* start()
    const lead = yield* one.turns.start("Lead it\nHOLD", build)
    const leading = yield* call("Lead it")
    const plans = yield* one.turns.create(leading.token, { title: "Plans", job: "builder", mode: "plan", brief: "Plan it\nHOLD" })
    yield* call("Plan it")
    yield* one.turns.stopHelper(leading.token, plans.id)
    const a = yield* one.turns.create(leading.token, { title: "A", job: "builder", brief: "Build a\nHOLD" })
    yield* call("Build a")
    const b = yield* one.turns.create(leading.token, { title: "B", job: "builder", brief: commits("b.txt") + "\nBuild b" })
    yield* one.shutdown

    const two = yield* start()
    yield* call("it restarted and cut your turn off")
    expect(stillWords(Option.getOrThrow(yield* two.turns.crew(lead)))).toBe("")
    yield* two.shutdown
    const { turns } = yield* start()
    const told = yield* call("2 times in a row")
    expect(told.prompt).toContain("set_aside")
    yield* reach(turns, lead, stands("held"))
    expect(yield* of(turns, a.id)).toMatchObject({ stuck: true, turns: 2 })
    expect(yield* of(turns, b.id)).toMatchObject({ state: "running", inLine: { place: 1, thread: a.id, why: "stuck" } })
    expect(stillWords(Option.getOrThrow(yield* turns.crew(lead)))).toBe("Nobody can start, because the work of “A” isn't finished. Tell the commander to have it go on, or to set that work aside.")
    // The pages of the commander and of those that wait say it too.
    for (const id of [lead, b.id]) expect((yield* turns.open(id).pipe(Option.getOrThrow)).line.map(({ id }) => id)).toEqual([b.id, a.id])
    expect(yield* of(turns, plans.id)).toMatchObject({ state: "stopped", turns: 1 })
    expect((yield* received).filter(({ prompt }) => /^Note from the server: it restarted/m.test(prompt))).toHaveLength(1)

    yield* turns.reply(lead, "Finish it\nHOLD", build)
    const again = yield* call("Finish it")
    yield* turns.message(again.token, a.id, commits("a.txt"))
    yield* reach(turns, b.id, rests)
    expect(subjects(leading.cwd)).toEqual(["a.txt", "b.txt"])
    yield* release(again)
    yield* reach(turns, lead, stands("ready"))
  }), 120_000)
