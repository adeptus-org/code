import * as Domain from "@alchemy.run/domain"
import { Jobs } from "../../model/threads"
import { CrewId } from "./Crew.id"

/**
 * The conversations at work, which the model knows nothing of. The same news can come twice.
 *
 * Alchemy has every external system ask for the program that its host runs in.
 *
 * @effect-expect-leaking RuntimeContext
 */
export class Conversations extends Domain.ExternalSystem("Conversations", {
  crewChanged: { args: { crew: CrewId, jobs: Jobs } },
  usualCrewKept: { args: { jobs: Jobs } },
}, { description: "The conversations of this server, which go by their crew and keep a copy of it." }) {}
