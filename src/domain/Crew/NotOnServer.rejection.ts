import * as Domain from "@alchemy.run/domain"
import { Schema } from "effect"

// The `message` of each rejection is what the person reads.

/** No conversation has this crew. */
export class NotOnServer extends Domain.Rejection("NotOnServer", { message: Schema.String }, { httpApiStatus: 404, description: "No conversation on this server has this ID." }) {}
export const notOnServer = () => new NotOnServer({ message: "This thread is not on the server any more." })
