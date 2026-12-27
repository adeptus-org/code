import { expect, it } from "@effect/vitest"
import { Hash } from "effect"
import { Story } from "@alchemy.run/domain/Story"
import { builtInJobs, completeJobs, newJobId } from "../../model/crew"
import type { Job, Jobs } from "../../model/threads"
import { AdeptusCode, AdeptusCodeHandlers } from "../AdeptusCode.model"
import { BuiltInJob } from "./BuiltInJob.rejection"
import { Conversations } from "./Conversations.external"
import { Crew } from "./Crew.aggregate"
import { CrewId } from "./Crew.id"
import { CrewJobs } from "./CrewJobs.view"
import { DropJob, JobDropped } from "./DropJob.command"
import { KeepCrew } from "./KeepCrew.command"
import { KeepJobs } from "./KeepJobs.command"
import { NoSuchJob } from "./NoSuchJob.rejection"
import { NotOnServer } from "./NotOnServer.rejection"
import { JobSaved, SaveJob, WrongWords } from "./SaveJob.command"
import { EffortAlone, JobSet, ModelAlwaysSet, SetJob } from "./SetJob.command"
import { CrewStarted, StartCrew } from "./StartCrew.command"
import { UsualCrew } from "./UsualCrew.aggregate"
import { usualCrew } from "./UsualCrew.id"
import { UsualCrewKept } from "./UsualCrewKept.event"
import { UsualJobs } from "./UsualJobs.view"

const story = Story.make(AdeptusCode, { layer: AdeptusCodeHandlers, stub: [Conversations] })
const [crew, usual] = [Crew.ref(CrewId.make("t-1")), UsualCrew.ref(usualCrew)]
const [builder, tester, reviewer] = builtInJobs as readonly [Job, Job, Job]
const own: Job = { id: "docs-1", name: "Docs", does: "Write them.", on: true, may: "change", starts: "merge" }
const started = (...more: Jobs) => Story.given(crew, new CrewStarted({ jobs: [...builtInJobs, ...more] }))
/** The conversation hears of its crew as it is now. */
const heard = (...jobs: Jobs) => Story.call(Conversations.crewChanged, { crew: crew.id, jobs })
const well = Story.succeed(Conversations.crewChanged, undefined)
const gone = "This thread is not on the server any more."
const unknown = "This crew has no such job any more. Reload the page."
const everyCrew = "This job belongs to every crew. Only its model can be changed, and whether it is on."
const words = { crew: crew.id, name: " Look  check ", does: "Compare.\r\nTwice. ", may: "read", starts: "builders", model: "commander" } as const

it.effect("a conversation starts with its crew, and its log hears of it", () => story(
  Story.view(CrewJobs, crew, Story.none),
  Story.when(new StartCrew({ crew: crew.id, jobs: [{ ...builder, name: "Other", on: false }, own] })),
  // The built-in jobs can't be left out or renamed.
  Story.then(crew, new CrewStarted({ jobs: completeJobs([{ ...builder, on: false }, own]) })),
  heard({ ...builder, on: false }, tester, reviewer, own), well,
  Story.view(CrewJobs, crew, { jobs: [{ ...builder, on: false }, tester, reviewer, own] }),
))
it.effect("a crew that started keeps its jobs", () => story(
  started(), Story.when(new StartCrew({ crew: crew.id, jobs: [own] })), Story.then(crew),
))

it.effect("a crew that an older version changed since goes by that, once", () => story(
  started(),
  Story.when(new StartCrew({ crew: crew.id, jobs: [own], newer: true })),
  Story.then(crew, new CrewStarted({ jobs: [...builtInJobs, own] })),
  heard(...builtInJobs, own), well,
  Story.view(CrewJobs, crew, { jobs: [...builtInJobs, own] }),
  Story.when(new StartCrew({ crew: crew.id, jobs: [own], newer: true })),
  Story.then(crew),
))
it.effect("a job is turned off, once", () => story(
  started(),
  Story.when(new SetJob({ crew: crew.id, job: "tester", on: false })),
  Story.then(crew, new JobSet({ job: { ...tester, on: false } })),
  heard(builder, { ...tester, on: false }, reviewer), well,
  Story.view(CrewJobs, crew, { jobs: [builder, { ...tester, on: false }, reviewer] }),
  Story.when(new SetJob({ crew: crew.id, job: "tester", on: false })),
  Story.then(crew),
))
it.effect("a job gets a model and an effort, and the commander decides again", () => story(
  started(),
  Story.when(new SetJob({ crew: crew.id, job: "builder", model: "opus" })),
  Story.then(crew, new JobSet({ job: { ...builder, runs: { model: "claude-opus-5-6", effort: "medium" } } })),
  Story.call(Conversations.crewChanged, { crew: crew.id }), well,
  Story.when(new SetJob({ crew: crew.id, job: "builder", effort: "high" })),
  Story.then(crew, new JobSet({ job: { ...builder, runs: { model: "claude-opus-5-6", effort: "high" } } })),
  Story.call(Conversations.crewChanged, { crew: crew.id }), well,
  Story.when(new SetJob({ crew: crew.id, job: "builder", model: "commander" })),
  Story.then(crew, new JobSet({ job: builder })),
  heard(...builtInJobs), well,
))
it.effect("a job that every crew got since then can be changed too", () => story(
  Story.given(crew, new CrewStarted({ jobs: [builder, own] })),
  Story.when(new SetJob({ crew: crew.id, job: "reviewer", on: true })),
  Story.then(crew, new JobSet({ job: { ...reviewer, on: true } })),
  Story.call(Conversations.crewChanged, { crew: crew.id }), well,
))
it.effect("refuses an effort without a model", () => story(
  started(), Story.when(new SetJob({ crew: crew.id, job: "builder", effort: "high" })),
  Story.rejected(new EffortAlone({ message: "Pick a model first. Until then the commander decides the effort too." })),
))
it.effect("refuses to let the commander decide what a tester runs on", () => story(
  started(), Story.when(new SetJob({ crew: crew.id, job: "tester", model: "commander" })),
  Story.rejected(new ModelAlwaysSet({ message: "The Tester always runs on the model that is set here. Pick one." })),
))
it.effect("refuses to change a job that is gone", () => story(
  started(), Story.when(new SetJob({ crew: crew.id, job: "gone-1", on: true })), Story.rejected(new NoSuchJob({ message: unknown })),
))

it.effect("a job of the person's own is added with tidy words, and only once when it is sent again", () => {
  // Its ID comes from that of the command, so a story can tell it.
  const job: Job = { id: newJobId("Look check", (Hash.string("sent-1") >>> 0) / 2 ** 32), name: "Look check", does: "Compare.\nTwice.", on: true, may: "read", starts: "builders" }
  return story(
    started(),
    Story.when(new SaveJob(words), { commandId: "sent-1" }),
    Story.then(crew, new JobSaved({ job })),
    heard(...builtInJobs, job), well,
    Story.when(new SaveJob(words), { commandId: "sent-1" }),
    Story.then(crew),
  )
})
it("makes the ID of a new job from its name and a chance", () => {
  expect(newJobId("Look check", 0.5)).toBe(newJobId("Look check", 0.5))
  expect(newJobId("Look check", 0.5)).not.toBe(newJobId("Look check", 0.25))
  for (const chance of [0, 1 / 2 ** 32, 0.999999]) expect(newJobId("é", chance)).toMatch(/^e-\w{6}$/)
})
it.effect("a job of the person's own is reworded and stays off", () => story(
  started({ ...own, on: false }),
  Story.when(new SaveJob({ ...words, job: own.id, name: "Docs", model: "haiku", effort: "low" })),
  Story.then(crew, new JobSaved({ job: { ...own, on: false, does: "Compare.\nTwice.", may: "read", starts: "builders", runs: { model: "haiku", effort: "low" } } })),
  Story.call(Conversations.crewChanged, { crew: crew.id }), well,
))
it.effect("refuses a name that is taken and a job that says nothing, both at once", () => {
  const [name, does] = ["This crew already has a job called Tester.", "Say what the job does. Its helper gets this word for word."]
  return story(
    started(), Story.when(new SaveJob({ ...words, name: "TESTER", does: " " })), Story.rejected(new WrongWords({ message: name + " " + does, aboutName: name, aboutDoes: does })),
  )
})
it.effect("refuses an empty name", () => story(
  started(), Story.when(new SaveJob({ ...words, name: "  " })), Story.rejected(new WrongWords({ message: "Give the job a name.", aboutName: "Give the job a name.", aboutDoes: undefined })),
))
it.effect("refuses words that are too long", () => {
  const [name, does] = ["Use 40 characters or fewer. It has 41.", "Use 2000 characters or fewer. It has 2001."]
  return story(
    started(), Story.when(new SaveJob({ ...words, name: "n".repeat(41), does: "d".repeat(2001) })), Story.rejected(new WrongWords({ message: name + " " + does, aboutName: name, aboutDoes: does })),
  )
})
it.effect("refuses to reword a job that every crew has", () => story(
  started(), Story.when(new SaveJob({ ...words, job: "builder" })), Story.rejected(new BuiltInJob({ message: everyCrew })),
))
it.effect("refuses to save a job that was deleted meanwhile", () => story(
  started(), Story.when(new SaveJob({ ...words, job: "gone-1" })),
  Story.rejected(new NoSuchJob({ message: "This crew has no such job any more. Copy your text, then add it as a new one." })),
))

it.effect("a job of the person's own is deleted, once", () => story(
  started(own),
  Story.when(new DropJob({ crew: crew.id, job: own.id })),
  Story.then(crew, new JobDropped({ job: own.id })),
  heard(...builtInJobs), well,
  Story.view(CrewJobs, crew, { jobs: builtInJobs }),
  Story.when(new DropJob({ crew: crew.id, job: own.id })),
  Story.then(crew),
))
it.effect("refuses to delete a job that every crew has", () => story(
  started(), Story.when(new DropJob({ crew: crew.id, job: "builder" })), Story.rejected(new BuiltInJob({ message: everyCrew })),
))

it.effect("refuses to change the crew of no conversation", () => story(
  Story.when(new SetJob({ crew: crew.id, job: "tester", on: false })), Story.rejected(new NotOnServer({ message: gone })),
  Story.when(new SaveJob(words)), Story.rejected(new NotOnServer({ message: gone })),
  Story.when(new DropJob({ crew: crew.id, job: own.id })), Story.rejected(new NotOnServer({ message: gone })),
  Story.when(new KeepCrew({ crew: crew.id })), Story.rejected(new NotOnServer({ message: gone })),
))

it.effect("the crew of a conversation becomes the usual one, and stays its own", () => story(
  started(own),
  Story.when(new KeepCrew({ crew: crew.id })),
  Story.then(usual, new UsualCrewKept({ jobs: [...builtInJobs, own] })),
  Story.then(crew),
  Story.call(Conversations.usualCrewKept, { jobs: [...builtInJobs, own] }), Story.succeed(Conversations.usualCrewKept, undefined),
  Story.view(UsualJobs, usual, { jobs: [...builtInJobs, own] }),
))
it.effect("a crew becomes the usual one before a conversation has it", () => story(
  Story.state(usual, { jobs: builtInJobs }),
  Story.view(UsualJobs, usual, Story.none),
  Story.when(new KeepJobs({ jobs: [{ ...builder, name: "Other", on: false }] })),
  Story.then(usual, new UsualCrewKept({ jobs: [{ ...builder, on: false }, tester, reviewer] })),
  Story.call(Conversations.usualCrewKept, { jobs: [{ ...builder, on: false }, tester, reviewer] }), Story.succeed(Conversations.usualCrewKept, undefined),
  Story.view(UsualJobs, usual, { jobs: [{ ...builder, on: false }, tester, reviewer] }),
))
