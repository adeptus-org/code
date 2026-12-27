import { Schema } from "effect"

/** There is only one usual crew. */
export const UsualCrewId = Schema.Literal("usual").pipe(Schema.brand("UsualCrewId"))
export const usualCrew = UsualCrewId.make("usual")
