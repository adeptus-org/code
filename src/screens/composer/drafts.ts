import { Option, Schema } from "effect"
import { Choice } from "../../model/turn"
import type { OpenThread } from "../../model/threads"

export const decodeDraft = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({
  ...Choice,
  text: Schema.String,
  turns: Schema.optional(Schema.Number),
  submitted: Schema.optional(Schema.String),
  // The messages that waited when `submitted` was sent, so it is told from one with the same words.
  known: Schema.optional(Schema.Array(Schema.String)),
  // The helper that it is about, where the address doesn't say so.
  about: Schema.optional(Schema.String),
})))

type Draft = Option.Option.Value<ReturnType<typeof decodeDraft>>
/** The place of New thread's draft, where a thread's has its ID. */
export const newDraft = "new"
/** What stays of New thread's draft once `thread` is open: what was typed after it was sent, if this is the
 * thread that it started. Undefined if the draft has nothing to do with it. */
export const leftOf = ({ text, submitted }: Pick<Draft, "text" | "submitted">, { turns, latest }: Pick<OpenThread, "turns" | "latest">): string | undefined =>
  submitted?.trim() && turns === 1 && latest.trim() === submitted.trim() ? text.slice(text.startsWith(submitted) ? submitted.length : text.length).trim() : undefined

// If session storage is unavailable, still let the reader copy a draft on deletion.
export const unsavedDrafts = new Map<string, string>()
