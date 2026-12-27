import { expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { builtInJobs, type JobChange } from "../../model/crew"
import { acting } from "../../testing/drawn.fake"
import { thread } from "../../testing/threads.fake"
import { Picks } from "../composer/picks"
import { Drafts } from "./drafts"
import type { SetJob } from "./job-parts"
import { CrewJobs } from "./jobs"

/** The jobs of a conversation, of which the builder has a model of its own, and how to open its menu, choose in it and close it. */
const jobs = (set: SetJob, form: object) => Effect.gen(function* () {
  const list = builtInJobs.map((job) => job.id === "builder" ? { ...job, runs: { model: "sonnet" as const, effort: "high" as const } } : job)
  const { at, mount, send } = yield* acting((ui) => CrewJobs(ui, {
    lead: thread, helpers: [], jobs: { list, usual: false }, providers: { claude: true, codex: true }, plans: undefined, limits: undefined,
    set, keep: { name: "intent", value: "keepCrew" }, open: undefined, href: () => "/",
  }), Layer.mergeAll(Picks.layer, Drafts.layer))
  // The first list item with a form is the builder's.
  yield* mount("runs", form)
  for (const id of ["menu-trigger", "model-haiku", "effort-high"]) yield* mount("job-builder-" + id)
  return {
    /** Goes to each choice as an arrow key does, and then closes the menu with Escape. */
    choose: (...choices: ReadonlyArray<string>) => Effect.gen(function* () {
      yield* send("job-builder-menu-trigger", "click", { detail: 1 })
      for (const choice of choices) {
        yield* send("job-builder-" + choice, "click", { detail: 0 })
        expect(at("job-builder-" + choice)).toMatchObject({ "aria-checked": "true" })
      }
      yield* send("job-builder-menu-trigger", "keydown", { key: "Escape" })
      expect(at("job-builder-menu-trigger")).toMatchObject({ "aria-expanded": "false" })
    }),
  }
})

it.effect("saves a job's model and effort once, when its menu closes, and nothing that is as it was", () => Effect.gen(function* () {
  const saved: Array<readonly [string, JobChange]> = []
  const { choose } = yield* jobs((id, change) => Effect.sync(() => { saved.push([id, change]) }), {})
  yield* choose()
  yield* choose("model-haiku", "model-sonnet")
  expect(saved).toEqual([])
  yield* choose("model-sonnet", "model-haiku", "effort-low")
  yield* choose("effort-low")
  expect(saved).toEqual([["builder", { model: "haiku", effort: "low" }], ["builder", { model: "sonnet", effort: "low" }]])
  // Codex has no max, and one that the commander decides has no effort.
  yield* choose("effort-max", "model-gpt-6.3-astra")
  yield* choose("model-commander")
  expect(saved.slice(2)).toEqual([["builder", { model: "gpt-6.3-astra", effort: "xhigh" }], ["builder", { model: "commander", effort: undefined }]])
}))

it.effect("sends the form of a job once, when its menu closes, and not when nothing changed", () => Effect.gen(function* () {
  let sent = 0
  const { choose } = yield* jobs({ name: "intent", value: "setJob" }, { requestSubmit: () => { sent++ } })
  yield* choose("model-haiku", "model-sonnet")
  expect(sent).toBe(0)
  yield* choose("model-haiku", "effort-low")
  expect(sent).toBe(1)
}))
