import * as Domain from "@alchemy.run/domain"
import { Schema } from "effect"
import { builtInJobs } from "../../model/crew"
import { Jobs } from "../../model/threads"
import { UsualCrew } from "./UsualCrew.aggregate"

export class UsualJobs extends Domain.View("UsualJobs", {
  from: [UsualCrew],
  key: UsualCrew,
  state: Schema.Struct({ jobs: Jobs }),
  initial: { jobs: builtInJobs },
  evolve: { UsualCrewKept: (_, { jobs }) => ({ jobs }) },
}, { description: "The jobs that new conversations start with, under the key \"usual\". Null while they are the built-in ones." }) {}
