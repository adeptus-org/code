import * as Domain from "@alchemy.run/domain"
import { Hash, Schema } from "effect"
import { changeJob, completeJobs, newJobId, sameJobs, withJob, withoutJob } from "../../model/crew"
import { Jobs } from "../../model/threads"
import { BuiltInJob } from "./BuiltInJob.rejection"
import { CrewId } from "./Crew.id"
import { DropJob, JobDropped } from "./DropJob.command"
import { NoSuchJob } from "./NoSuchJob.rejection"
import { notOnServer } from "./NotOnServer.rejection"
import { JobSaved, SaveJob, WrongWords } from "./SaveJob.command"
import { EffortAlone, JobSet, ModelAlwaysSet, SetJob } from "./SetJob.command"
import { CrewStarted, StartCrew } from "./StartCrew.command"

const State = Schema.Union([Schema.TaggedStruct("Unstarted", {}), Schema.TaggedStruct("Started", { jobs: Jobs })])
type State = typeof State.Type
const changed = (crew: State, change: (jobs: Jobs) => Jobs): State => crew._tag === "Started" ? { ...crew, jobs: change(crew.jobs) } : crew

/**
 * The jobs of one conversation's crew. `src/model/crew.ts` has the rules, since the page of a new conversation goes by them
 * in the browser too. What is kept can be from an older version of the app, so each decision starts from `completeJobs`.
 */
export class Crew extends Domain.Aggregate("Crew", {
  id: CrewId,
  state: State,
  initial: { _tag: "Unstarted" },
  commands: [StartCrew, SetJob, SaveJob, DropJob],
  keyOf: ({ crew }) => crew,
  decide: {
    StartCrew: (crew, { jobs, newer }) => crew._tag === "Started" && (!newer || sameJobs(completeJobs(crew.jobs), completeJobs(jobs))) ? [] : [new CrewStarted({ jobs: completeJobs(jobs) })],
    SetJob: (crew, { job: id, on, model, effort }) => {
      if (crew._tag !== "Started") return notOnServer()
      const jobs = completeJobs(crew.jobs)
      const after = changeJob(jobs, id, { on, model, effort })
      if ("refused" in after) {
        const message = after.refused
        return after.why === "always-set" ? new ModelAlwaysSet({ message }) : after.why === "effort-alone" ? new EffortAlone({ message }) : new NoSuchJob({ message })
      }
      return sameJobs(jobs, after.jobs) ? [] : after.jobs.filter((job) => job.id === id).map((job) => new JobSet({ job }))
    },
    SaveJob: (crew, { job: known, name, does, may, starts, model, effort }, { commandId }) => {
      if (crew._tag !== "Started") return notOnServer()
      const jobs = completeJobs(crew.jobs)
      if (known !== undefined && !jobs.some((job) => job.id === known)) return new NoSuchJob({ message: "This crew has no such job any more. Copy your text, then add it as a new one." })
      // From the command's own ID, so that deciding it again gives the same job.
      const id = known ?? newJobId(name, (Hash.string(commandId) >>> 0) / 2 ** 32)
      const after = changeJob(jobs, id, { words: { name, does, may, starts }, model, effort })
      if ("refused" in after) return after.why === "words" ? new WrongWords({ message: after.refused, aboutName: after.issues.name, aboutDoes: after.issues.does }) : new BuiltInJob({ message: after.refused })
      return sameJobs(jobs, after.jobs) ? [] : after.jobs.filter((job) => job.id === id).map((job) => new JobSaved({ job }))
    },
    DropJob: (crew, { job }) => {
      if (crew._tag !== "Started") return notOnServer()
      const after = changeJob(crew.jobs, job, { gone: true })
      if ("refused" in after) return new BuiltInJob({ message: after.refused })
      return after.jobs.length === crew.jobs.length ? [] : [new JobDropped({ job })]
    },
  },
  evolve: {
    CrewStarted: (_, { jobs }) => ({ _tag: "Started" as const, jobs }),
    JobSet: (crew, { job }) => changed(crew, (jobs) => withJob(jobs, job)),
    JobSaved: (crew, { job }) => changed(crew, (jobs) => withJob(jobs, job)),
    JobDropped: (crew, { job }) => changed(crew, (jobs) => withoutJob(jobs, job)),
  },
}, { description: "The jobs of a conversation's crew: who may help its commander, on which model, and what each may do." }) {}
