import * as Domain from "@alchemy.run/domain"
import { Schema } from "effect"
import { withJob, withoutJob } from "../../model/crew"
import { Jobs } from "../../model/threads"
import { Crew } from "./Crew.aggregate"

/** The jobs of a conversation's crew. Raise its version when `evolve` changes: nothing warns of that. */
export class CrewJobs extends Domain.View("CrewJobs", {
  from: [Crew],
  key: Crew,
  state: Schema.Struct({ jobs: Jobs }),
  initial: { jobs: [] },
  evolve: {
    CrewStarted: (_, { jobs }) => ({ jobs }),
    JobSet: ({ jobs }, { job }) => ({ jobs: withJob(jobs, job) }),
    JobSaved: ({ jobs }, { job }) => ({ jobs: withJob(jobs, job) }),
    JobDropped: ({ jobs }, { job }) => ({ jobs: withoutJob(jobs, job) }),
  },
}, { description: "The jobs of the crew of the conversation with this ID. Null when nothing of its crew changed since this server keeps crews here." }) {}
