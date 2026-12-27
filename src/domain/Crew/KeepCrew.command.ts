import * as Domain from "@alchemy.run/domain"
import { OfConversation } from "../OfConversation.middleware"
import { CrewId } from "./Crew.id"
import { NotOnServer } from "./NotOnServer.rejection"
import { UsualCrewKept } from "./UsualCrewKept.event"

/** Has new conversations start with the crew of this one. */
export class KeepCrew extends Domain.Command("KeepCrew", { middleware: [OfConversation], input: { crew: CrewId }, events: [UsualCrewKept], rejects: [NotOnServer] },
  { description: "Have new conversations start with the crew of this one." }) {}
