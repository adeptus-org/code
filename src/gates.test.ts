import { expect } from "@effect/vitest"
import { Effect, Option } from "effect"
import { live } from "./live.fake"
import { build, conversing, reach, rests } from "./worktree.fake"

// What the jobs that only read and run say of the work, and what has to pass before a conversation goes on.

live("keeps a tester's verdict with the commit it looked at, and tells the commander when there is none", () =>
  Effect.gen(function* () {
    const { git, start, call, release } = yield* conversing
    const { turns } = yield* start()
    yield* turns.start("Lead it\nHOLD", build)
    const leading = yield* call("Lead it")
    const says = yield* turns.create(leading.token, { title: "Says", job: "tester", brief: "Test it\nHOLD" })
    const testing = yield* call("Test it")
    expect(testing.prompt).toContain("call verdict once")
    expect(testing.args.join(" ")).toContain("mcp__adeptus-code__verdict")
    expect(yield* Effect.flip(turns.verdict(leading.token, true, "Fine"))).toContain("Only a helper that tests")
    yield* turns.verdict(testing.token, true, "All fine")
    yield* turns.verdict(testing.token, false, "The title overlaps")
    yield* release(testing)
    yield* reach(turns, says.id, rests)
    const silent = yield* turns.create(leading.token, { title: "Silent", job: "tester", brief: "Look only" })
    yield* reach(turns, silent.id, rests)
    const log = yield* Effect.promise(() => import("node:fs/promises").then(({ readFile }) => readFile(`${git(leading.cwd, "rev-parse", "--path-format=absolute", "--git-common-dir")}/../.adeptus-code/threads/${says.id}.jsonl`, "utf8")))
    expect(log).toContain(`"_tag":"verdict","ok":false,"text":"The title overlaps","head":"${git(leading.cwd, "rev-parse", "HEAD")}"`)
    yield* release(leading)
    const { prompt } = yield* call("Results from the threads")
    expect(prompt).toContain("it does NOT pass. The title overlaps")
    expect(prompt).toContain("It gave NO verdict")
    const asked = (yield* turns.open(says.id).pipe(Option.getOrThrow)).parent!
    expect((yield* turns.open(asked).pipe(Option.getOrThrow)).asked).toMatchObject({ _tag: "Results", results: [{ verdict: { ok: false, text: "The title overlaps" } }, { verdict: {} }] })
  }), 120_000)
