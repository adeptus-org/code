import * as Domain from "@alchemy.run/domain"
import { Schema } from "effect"
import { OfConversation } from "../OfConversation.middleware"
import { BuiltInJob } from "./BuiltInJob.rejection"
import { CrewId } from "./Crew.id"
import { NotOnServer } from "./NotOnServer.rejection"

export class JobDropped extends Domain.Event("JobDropped", { job: Schema.String }) {}

/** Deletes a job of the person's own. One that is gone already stays gone. */
export class DropJob extends Domain.Command("DropJob", {
  middleware: [OfConversation], input: { crew: CrewId, job: Schema.String }, events: [JobDropped], rejects: [NotOnServer, BuiltInJob],
}, { description: "Delete a job of your own from a crew." }) {}
