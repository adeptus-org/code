import * as Domain from "@alchemy.run/domain"
import { Schema } from "effect"

export class BuiltInJob extends Domain.Rejection("BuiltInJob", { message: Schema.String }, { httpApiStatus: 409, description: "Every crew has this job, so it can't be reworded or deleted." }) {}
