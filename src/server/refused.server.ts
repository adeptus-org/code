import { Schema } from "effect"

/** What was asked for can't be, and only the words matter: `message` says why, and what to do instead, for the person
 * or the agent that asked. The rejections of the domain have a `message` too, so both are read the same way. Whoever
 * has to act on one refusal, and not on another, gives it a class of its own. */
export class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()("Refused", { message: Schema.String }) {}
