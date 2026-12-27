import * as Domain from "@alchemy.run/domain"
import { Schema } from "effect"
import { May, Starts } from "../../model/prompt"
import { Effort, Job, Model } from "../../model/threads"
import { OfConversation } from "../OfConversation.middleware"
import { BuiltInJob } from "./BuiltInJob.rejection"
import { CrewId } from "./Crew.id"
import { NoSuchJob } from "./NoSuchJob.rejection"
import { NotOnServer } from "./NotOnServer.rejection"

/** A job of the person's own, as it is from then on. */
export class JobSaved extends Domain.Event("JobSaved", { job: Job }) {}

/** Both can be wrong at once, so they come together: `aboutName` is what is wrong with the name, and `aboutDoes` with
 * what the job does. */
export class WrongWords extends Domain.Rejection("WrongWords", { message: Schema.String, aboutName: Schema.optional(Schema.String), aboutDoes: Schema.optional(Schema.String) },
  { httpApiStatus: 422, description: "The name or what the job does is missing, too long or taken." }) {}

/** Adds a job of the person's own, or changes `job`. */
export class SaveJob extends Domain.Command("SaveJob", {
  middleware: [OfConversation],
  input: {
    crew: CrewId, job: Schema.optional(Schema.String), name: Schema.String, does: Schema.String, may: May, starts: Starts,
    model: Schema.Union([Schema.Literal("commander"), Model]), effort: Schema.optional(Effort),
  },
  events: [JobSaved],
  rejects: [NotOnServer, NoSuchJob, BuiltInJob, WrongWords],
}, { description: "Add a job of your own to a crew, or change one with its ID in `job`. The model \"commander\" lets the commander decide." }) {}
