import { Context, Effect, Layer, Option, Schema, SubscriptionRef } from "effect"
import { Page } from "@adeptus/core/web"
import { defaultEffort, Effort, Model, pinnedModel } from "../../model/threads"
import { readStored, saveStored } from "../parts/storage"
import { decodeDraft } from "./drafts"
import { type Asked, effortOn } from "./models"

/** The model and effort picked for a thread's next message, until one runs on them. The message box shows them, and so
 * does the commander's row in its crew. `was` is what the thread ran on when they were picked. */
const PickedModel = Schema.Struct({ model: Schema.optional(Model), effort: Schema.optional(Effort), was: Schema.String })
type PickedModel = Omit<typeof PickedModel.Type, "was">
export type RunsOn = Pick<Asked, "model" | "effort">
export const picksKey = "adeptus-code:picks"
const decodePicks = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, PickedModel)))
export const readPicks = () => Option.getOrElse(Option.flatMap(readStored(picksKey), decodePicks), () => ({}) as Readonly<Record<string, typeof PickedModel.Type>>)
const wasOn = ({ model, effort }: RunsOn) => [pinnedModel(model), effort].join(" ")
export class Picks extends Context.Service<Picks, {
  readonly all: SubscriptionRef.SubscriptionRef<Readonly<Record<string, PickedModel>>>
  /** Picks for `box`: a thread's ID, or New thread's. `runs` is what that runs on until then. */
  readonly pick: (box: string, picked: PickedModel, runs: RunsOn) => Effect.Effect<void>
  /** Takes back what this tab picked before the page was loaded again, unless the thread ran on something else since. */
  readonly recall: (box: string, runs: RunsOn) => Effect.Effect<void>
}>()("harness/Picks") {
  static readonly layer = Layer.effect(Picks, Effect.gen(function* () {
    const all = yield* SubscriptionRef.make<Readonly<Record<string, PickedModel>>>({})
    const set = (box: string, picked: PickedModel) => SubscriptionRef.update(all, (each) => ({ ...each, [box]: { ...each[box], ...picked } }))
    return {
      all,
      pick: (box, picked, runs) => Effect.andThen(set(box, picked), Effect.sync(() => {
        const picks = readPicks()
        saveStored(picksKey, JSON.stringify({ ...picks, [box]: { ...picks[box], ...picked, was: wasOn(runs) } }))
        // The message box may not be on the page. Once it is, its draft would bring back what was picked with it.
        const key = "adeptus-code:draft:" + box
        Option.map(Option.flatMap(readStored(key), decodeDraft), (draft) => saveStored(key, JSON.stringify({ ...draft, ...picked })))
      })),
      recall: (box, runs) => Effect.suspend(() => {
        const { [box]: saved, ...others } = readPicks()
        if (saved === undefined) return Effect.void
        const { was, ...picked } = saved
        if (was === wasOn(runs)) return set(box, picked)
        saveStored(picksKey, JSON.stringify(others))
        return Effect.void
      }),
    }
  }))
}
export const recallPicks = Page.ref<HTMLElement, { readonly id: string; readonly runs: RunsOn }>()((_, { id, runs }) => Effect.flatMap(Picks, ({ recall }) => recall(id, runs)))

/** What the next message of a thread runs on. One that last ran on "default" or the retired "opus" goes on with Opus 5.6. */
export const runsNext = (picked: PickedModel | undefined, runs: RunsOn) => {
  const model = pinnedModel(picked?.model ?? runs.model)
  return { model, effort: effortOn(model, picked?.effort ?? runs.effort ?? defaultEffort) }
}
