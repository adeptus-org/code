import { Schema } from "effect"

/** The ID of a crew, which is that of its commander's thread. */
export const CrewId = Schema.String.pipe(Schema.brand("CrewId"))
export type CrewId = typeof CrewId.Type
