import { Effect, Option } from "effect"
import { Page } from "@adeptus/core/web"
import { Choice } from "../../model/turn"
import type { OpenThread } from "../../model/threads"
import { Dictation } from "../voice/voice"
import { jobsKey, newCrewKey } from "../crew/drafts"
import { readStored, saveStored } from "../parts/storage"
import { decodeDraft, leftOf, newDraft, unsavedDrafts } from "./drafts"
import { picksKey, readPicks } from "./picks"

/** Tells the message box which helper is open, and whether a message is being written: that one stays about what it was. */
export const nameOpen = Page.ref<HTMLElement, { readonly draft: string | undefined; readonly opened: (writing: boolean) => Effect.Effect<void> }>()((write, { draft, opened }) => Effect.suspend(() => {
  const saved = draft === undefined ? undefined : Option.getOrUndefined(Option.flatMap(readStored("adeptus-code:draft:" + draft), decodeDraft))
  return opened(Boolean(write.querySelector("textarea")?.value || saved?.text))
}))

/** Once its message has started a conversation, New thread begins anew: with the usual crew and models. */
const forgetNew = Effect.sync(() => {
  const { [newDraft]: _, ...others } = readPicks()
  saveStored(picksKey, JSON.stringify(others))
  saveStored(newCrewKey, "")
  saveStored(jobsKey(newDraft), "")
})
export const keepDraft = Page.ref<HTMLElement, Pick<OpenThread, "id" | "turns" | "latest" | "queued"> & Choice & {
  about: string | undefined
  restore: (choice: Choice & { readonly about: string | undefined }) => Effect.Effect<void>
  /** The last message that the server took, which can be a moment before the page has read it. Until
   * the text goes, the next message would repeat it. */
  accepted: string | undefined
  /** Whether the server didn't take the last message, so the draft wasn't sent after all. */
  refused: boolean
  /** Runs once the server has the message. */
  sent: Effect.Effect<void>
}>()(
  (composer, { id, turns, latest, queued, mode, model, effort, about, restore, accepted, refused, sent }, _, signal) => Effect.gen(function* () {
    const key = "adeptus-code:draft:" + id
    const field = composer.querySelector<HTMLTextAreaElement>('textarea[name="prompt"]')!
    const saved = Option.getOrUndefined(Option.flatMap(readStored(key), decodeDraft))
    let submitted = refused ? undefined : saved?.submitted
    if (saved?.submitted !== submitted) saveStored(key, JSON.stringify({ ...saved, submitted }))
    // A start can leave New thread before its message box hears that it worked. If the box hears first, it
    // is empty by now, and `Dictation` knows what it sent.
    if (id !== newDraft) {
      const begun = Option.getOrUndefined(Option.flatMap(readStored("adeptus-code:draft:" + newDraft), decodeDraft))
      const left = begun && leftOf(begun, { turns, latest })
      if (left !== undefined) {
        saveStored("adeptus-code:draft:" + newDraft, left && JSON.stringify({ ...begun, text: left, submitted: undefined }))
        yield* forgetNew
        // What was being said there was for this thread.
        yield* Effect.flatMap(Dictation, ({ move }) => move(newDraft, id))
      } else if (turns === 1) yield* Effect.flatMap(Dictation, ({ began }) => began(newDraft, id, latest))
    }
    let known = saved?.known
    const write = () => {
      if (submitted && !field.value.startsWith(submitted)) submitted = undefined
      const result = saveStored(key, field.value && JSON.stringify({ text: field.value, mode, model, effort, turns, submitted, known, about }))
      if (Option.isNone(result)) unsavedDrafts.set(id, field.value)
      else unsavedDrafts.delete(id)
    }
    const differs = (choice: Choice & { readonly about?: string | undefined }) => about !== choice.about || mode !== choice.mode || model !== choice.model || effort !== choice.effort
    // The user can keep typing while the server accepts the prefix sent with Cmd+Enter.
    const waits = queued.some(({ id, text }) => text === submitted?.trim() && !known?.includes(id))
    if (submitted && saved?.turns !== undefined && (waits || accepted?.trim() === submitted.trim() || (turns > saved.turns && latest === submitted.trim()))) {
      if (!field.value) field.value = saved.text
      if (field.value.startsWith(submitted)) field.setRangeText("", 0, submitted.length, "preserve")
      if (id === newDraft) yield* Effect.andThen(forgetNew, Effect.flatMap(Dictation, ({ starts }) => starts(submitted!)))
      submitted = undefined
      write()
      field.dispatchEvent(new Event("input", { bubbles: true }))
      // Send goes away with the text.
      if (composer.contains(document.activeElement)) field.focus()
      yield* Effect.forkDetach(sent)
    } else if (saved && (!field.value || saved.turns !== turns)) {
      if (saved.turns !== turns) submitted = undefined
      saveStored(key, JSON.stringify({ ...saved, turns, submitted }))
      if (!field.value) {
        field.value = saved.text
        field.dispatchEvent(new Event("input", { bubbles: true }))
      }
      if (differs(saved)) return yield* restore({ mode: saved.mode, model: saved.model, effort: saved.effort, about: saved.about })
    } else if (saved && differs(saved)) {
      write()
    }
    // Before the message box draws itself again, which ends this listener.
    field.addEventListener("input", write, { capture: true, signal })
    field.form!.addEventListener("submit", () => {
      submitted = field.value
      known = queued.map(({ id }) => id)
      write()
    }, { capture: true, signal })
  }),
)
