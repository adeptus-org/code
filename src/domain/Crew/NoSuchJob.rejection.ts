import * as Domain from "@alchemy.run/domain"
import { Schema } from "effect"

export class NoSuchJob extends Domain.Rejection("NoSuchJob", { message: Schema.String }, { httpApiStatus: 404, description: "The crew has no job with this ID." }) {}
