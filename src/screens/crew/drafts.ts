import { Context, Effect, Layer, Option, Schema, SubscriptionRef } from "effect"
import { Page } from "@adeptus/core/web"
import type { JobChange, JobChanges } from "../../model/crew"
import { May, Starts } from "../../model/prompt"
import { Effort, Model } from "../../model/threads"
import { readStored, saveStored } from "../parts/storage"

/** What the person changed of the usual crew for the conversation that they are about to start. Like the draft of its
 * message it stays in this browser tab, until the conversation has started. */
export const newCrewKey = "adeptus-code:crew:new"
const decodeChanges = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Struct({
  on: Schema.optional(Schema.Boolean), model: Schema.optional(Schema.Union([Schema.Literal("commander"), Model])), effort: Schema.optional(Effort),
  words: Schema.optional(Schema.Struct({ name: Schema.String, does: Schema.String, may: May, starts: Starts })), gone: Schema.optional(Schema.Boolean),
}))))
export class NewCrew extends Context.Service<NewCrew, {
  readonly changes: SubscriptionRef.SubscriptionRef<JobChanges>
  readonly change: (job: string, change: JobChange) => Effect.Effect<void>
  /** Takes back what this tab changed before the page was left or loaded again. */
  readonly recall: Effect.Effect<void>
}>()("harness/NewCrew") {
  static readonly layer = Layer.effect(NewCrew, Effect.gen(function* () {
    const changes = yield* SubscriptionRef.make<JobChanges>({})
    return {
      changes,
      change: (job, change) => Effect.flatMap(
        SubscriptionRef.updateAndGet(changes, (each) => ({ ...each, [job]: { ...each[job], ...change } })),
        (all) => Effect.sync(() => { saveStored(newCrewKey, JSON.stringify(all)) })),
      recall: Effect.suspend(() => Option.match(Option.flatMap(readStored(newCrewKey), decodeChanges), {
        onNone: () => Effect.void,
        onSome: (saved) => SubscriptionRef.set(changes, saved),
      })),
    }
  }))
}
/** What the form of a job has, sent or not. */
export const JobDraft = Schema.Struct({ name: Schema.String, does: Schema.String, may: May, starts: Starts, model: Schema.Union([Schema.Literal("commander"), Model]), effort: Effort })
export type JobDraft = typeof JobDraft.Type
/** By the ID of the job, or `newJob`. */
export type JobDrafts = Readonly<Record<string, JobDraft>>
export const newJob = "new"
export const jobsKey = (crew: string) => "adeptus-code:jobs:" + crew
const decodeJobs = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, JobDraft)))
/** What was typed in the forms of a crew's jobs and isn't saved. Closing a form by Escape or by going elsewhere keeps it,
 * in this browser tab, and only Cancel, Delete and saving it take it away. */
export class Drafts extends Context.Service<Drafts, {
  /** By the crew: a thread's ID, or New thread's. */
  readonly all: SubscriptionRef.SubscriptionRef<Readonly<Record<string, JobDrafts>>>
  readonly keep: (crew: string, job: string, draft: JobDraft | undefined) => Effect.Effect<void>
  readonly recall: (crew: string) => Effect.Effect<void>
}>()("harness/JobDrafts") {
  static readonly layer = Layer.effect(Drafts, Effect.gen(function* () {
    const all = yield* SubscriptionRef.make<Readonly<Record<string, JobDrafts>>>({})
    return {
      all,
      keep: (crew, job, draft) => Effect.flatMap(
        SubscriptionRef.updateAndGet(all, (each) => {
          const { [job]: _, ...others } = each[crew] ?? {}
          return { ...each, [crew]: draft ? { ...others, [job]: draft } : others }
        }),
        ({ [crew]: kept = {} }) => Effect.sync(() => { saveStored(jobsKey(crew), Object.keys(kept).length ? JSON.stringify(kept) : "") })),
      recall: (crew) => Effect.suspend(() => Option.match(Option.flatMap(readStored(jobsKey(crew)), decodeJobs), {
        onNone: () => Effect.void,
        onSome: (saved) => SubscriptionRef.update(all, (each) => ({ ...each, [crew]: { ...saved, ...each[crew] } })),
      })),
    }
  }))
}
export const recallJobs = Page.ref<HTMLElement, { readonly crew: string }>()((_, { crew }) => Effect.flatMap(Drafts, ({ recall }) => recall(crew)))
