import * as Domain from "@alchemy.run/domain"
import { Effect } from "effect"
import { Conversations } from "./Conversations.external"
import { CrewJobs } from "./CrewJobs.view"
import { JobDropped } from "./DropJob.command"
import { JobSaved } from "./SaveJob.command"
import { JobSet } from "./SetJob.command"
import { CrewStarted } from "./StartCrew.command"

/** Whenever a crew's jobs changed, its conversation hears of it. It listens to the view, which has all of the jobs. */
export class CrewNews extends Domain.Policy("CrewNews", { from: CrewJobs, on: [CrewStarted, JobSet, JobSaved, JobDropped] },
  { description: "Tells a conversation that the jobs of its crew changed." }) {}

export const CrewNewsLive = CrewNews.toLayer(Effect.gen(function* () {
  const conversations = yield* Conversations
  // Without a state nothing is known of the jobs, and an empty crew would take the place of the one in the log.
  return ({ source, state }) => state === null ? Effect.void : conversations.crewChanged({ crew: source.id, jobs: state.jobs })
}))
