import * as Domain from "@alchemy.run/domain"
import { Jobs } from "../../model/threads"
import { CrewId } from "./Crew.id"

export class CrewStarted extends Domain.Event("CrewStarted", { jobs: Jobs }) {}

/** Gives a conversation its crew. Only the server sends it. One that has a crew keeps it. */
export class StartCrew extends Domain.Command("StartCrew", { input: { crew: CrewId, jobs: Jobs }, events: [CrewStarted] },
  { description: "Give a conversation its crew. One that has a crew keeps it." }) {}
