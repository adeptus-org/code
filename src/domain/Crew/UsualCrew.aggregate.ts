import * as Domain from "@alchemy.run/domain"
import { Schema } from "effect"
import { builtInJobs, completeJobs } from "../../model/crew"
import { Jobs } from "../../model/threads"
import { KeepJobs } from "./KeepJobs.command"
import { UsualCrewId, usualCrew } from "./UsualCrew.id"
import { UsualCrewKept } from "./UsualCrewKept.event"

/** The crew that new conversations start with: the built-in one until the person keeps another. */
export class UsualCrew extends Domain.Aggregate("UsualCrew", {
  id: UsualCrewId,
  state: Schema.Struct({ jobs: Jobs }),
  initial: { jobs: builtInJobs },
  commands: [KeepJobs],
  // `KeepingCrew` records it here too.
  events: [UsualCrewKept],
  keyOf: () => usualCrew,
  decide: { KeepJobs: (_, { jobs }) => [new UsualCrewKept({ jobs: completeJobs(jobs) })] },
  evolve: { UsualCrewKept: (_, { jobs }) => ({ jobs }) },
}) {}
