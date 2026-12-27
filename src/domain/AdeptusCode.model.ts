import * as Domain from "@alchemy.run/domain"
import { Layer } from "effect"
import { Crew } from "./Crew/Crew.aggregate"
import { CrewJobs } from "./Crew/CrewJobs.view"
import { CrewNews, CrewNewsLive } from "./Crew/CrewNews.policy"
import { KeepingCrew } from "./Crew/KeepCrew.decision"
import { UsualCrew } from "./Crew/UsualCrew.aggregate"
import { UsualCrewNews, UsualCrewNewsLive } from "./Crew/UsualCrewNews.policy"
import { UsualJobs } from "./Crew/UsualJobs.view"

/** Adeptus Code. So far it decides the jobs of a crew. The rest of a conversation is still in its thread's log. */
export class AdeptusCode extends Domain.Model("AdeptusCode", {
  aggregates: [Crew, UsualCrew],
  decisions: [KeepingCrew],
  views: [CrewJobs, UsualJobs],
  policies: [CrewNews, UsualCrewNews],
}) {}

/** What its policies do. They need `Conversations`, which the server has. */
export const AdeptusCodeHandlers = Layer.mergeAll(CrewNewsLive, UsualCrewNewsLive)
