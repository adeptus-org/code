import * as Domain from "@alchemy.run/domain"
import { Schema } from "effect"
import { Effort, Job, Model } from "../../model/threads"
import { OfConversation } from "../OfConversation.middleware"
import { CrewId } from "./Crew.id"
import { NoSuchJob } from "./NoSuchJob.rejection"
import { NotOnServer } from "./NotOnServer.rejection"

/** The job as it is from then on. */
export class JobSet extends Domain.Event("JobSet", { job: Job }) {}

export class ModelAlwaysSet extends Domain.Rejection("ModelAlwaysSet", { message: Schema.String }, { httpApiStatus: 409, description: "The commander can't decide the model of this job." }) {}
export class EffortAlone extends Domain.Rejection("EffortAlone", { message: Schema.String }, { httpApiStatus: 409, description: "An effort was given for a job without a model." }) {}

/** Turns a job on or off, or sets its model and effort. What is left out stays. */
export class SetJob extends Domain.Command("SetJob", {
  middleware: [OfConversation],
  input: {
    crew: CrewId, job: Schema.String, on: Schema.optional(Schema.Boolean),
    model: Schema.optional(Schema.Union([Schema.Literal("commander"), Model])), effort: Schema.optional(Effort),
  },
  events: [JobSet],
  rejects: [NotOnServer, NoSuchJob, ModelAlwaysSet, EffortAlone],
}, { description: "Turn a job of a crew on or off, or set its model and effort. What is left out stays. The model \"commander\" lets the commander decide." }) {}
