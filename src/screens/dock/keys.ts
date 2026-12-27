import { Effect, Stream } from "effect"
import { Page } from "@adeptus/core/web"
import { held, nothingOpen } from "../../design"
import type { Pane } from "../../model/turn"
import { answersOf, isHeld, moment, standsIn, whenChanged } from "../parts/guard"
import { Landmarks } from "../parts/landmarks"
import { docked, droppedIn, parked, touched, typedAt } from "../thread/focus"
import { turnIn } from "../thread/panes"

export interface DockState {
  /** What the dock asked when it held back an Enter or a press, so that it says so until that is answered. */
  readonly asks: string
  readonly by: "key" | "press"
  /** Whether the number keys answer nothing, since the pane's name has the focus of a touched control. */
  readonly quiet: boolean
}

interface Connects {
  readonly pane: Pane
  readonly shows: string
  readonly update: (change: <S extends DockState>(state: S) => S) => Effect.Effect<void>
  /** Whether Escape would cancel a recording now. */
  readonly cancels: () => boolean
}
interface Heard { readonly keydown: (event: KeyboardEvent) => Effect.Effect<void>; readonly click: (event: Event) => Effect.Effect<void> }

/** The dock's keys, and its focus. Escape stops the turn, or the crew of a commander that rests while
 * nothing is written to it, and a number presses the answer it marks.
 * `shows` changes with what the dock asks: when a control that had focus went away with the last one,
 * focus moves to the new text field, where a key that is being typed can't approve anything. After a
 * touch it moves to the pane's name instead, which opens no keyboard, and a number approves nothing there.
 * Made in the dock's `state`. In `parts` it holds its field, the command that it asks about, and its Stop:
 * `stop crew` while a commander rests, and else `stop`. */
export const makeKeys = () => {
  const [parts, answers] = [held(), answersOf()]
  let heard: Heard | undefined
  const on = { ...answers.on, keydown: (event: KeyboardEvent) => heard?.keydown(event), click: (event: Event) => heard?.click(event) }
  const connect = Page.ref<HTMLElement, Connects>()((dock, { pane, shows, update, cancels }, _, signal) =>
  Effect.gen(function* () {
    const turn = yield* turnIn(pane)
    const doc = dock.ownerDocument
    const section = dock.closest("section.thread")!
    // A helper's bar has no field, only the way to its commander.
    const field = parts.find("field")
    const landmarks = yield* Landmarks
    /** Moves the focus that a control of the dock left behind, and answers whether one did. */
    const refocus = () => {
      const last = droppedIn(turn, doc)
      if (!last || !docked.has(last)) return false
      const name = touched.has(last) && !field?.matches(".main") ? landmarks.find(`${pane} title`) : undefined
      if (name) parked.add(name)
      ;(name ?? field)?.focus({ preventScroll: true })
      return true
    }
    const moved = refocus()
    // A control can also go while the dock asks the same, as Stop does when its turn ends. When the
    // field went too, the dock asks something else, and the line above moves focus for the new one.
    whenChanged(dock, () => {
      if (field?.isConnected !== false) refocus()
    }, signal)
    const renew = standsIn(dock, dock, answers, signal)
    // On a phone, a tab shows a pane whose request may have come long before.
    let seen = true
    const shown = new IntersectionObserver((entries) => {
      const now = entries.at(-1)!.isIntersecting
      if (now && !seen) renew()
      seen = now
    })
    shown.observe(dock)
    signal.addEventListener("abort", () => shown.disconnect())
    let since = performance.now()
    // Someone may still be typing a message when a request takes its place. Until they pause, the first
    // Enter doesn't send the rest of it as the answer. The dock then says so, and the next one does.
    let typed = field?.matches("input") && (moved || since - (typedAt.get(turn) ?? -Infinity) < 1000) ? since : undefined
    const holdEnter = (event: KeyboardEvent) => {
      if (typed === undefined) return
      const now = performance.now()
      typed = now - typed < 1000 ? now : undefined
      if (typed === undefined || event.key !== "Enter") return
      event.preventDefault()
      if (!event.repeat) typed = undefined
    }
    /** Whether all of `element` is on screen, inside the dock's own scrolling. */
    const inView = (element: Element) => {
      const box = element.getBoundingClientRect()
      const frame = dock.getBoundingClientRect()
      return box.top >= Math.max(0, frame.top) - 1 && box.bottom <= Math.min(window.innerHeight, frame.bottom) + 1
    }
    // ADEPTUS-WORKAROUND: `on` can't hear the document, and these keys work wherever the focus is.
    doc.addEventListener("keydown", (event) => {
      const active = doc.activeElement
      // An answer needs a moment without any key, whatever that key was. Someone who presses the same
      // one again and again hasn't read it, and in "V1" or "16px" the "1" is no answer.
      const rested = performance.now() - since > moment
      since = performance.now()
      // With two threads on screen, a key is for the one that has focus.
      const mine = section.contains(active) || (active?.contains(section) && !section.closest(".panes[data-split]"))
      if (!mine || event.defaultPrevented || event.repeat || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || !nothingOpen(doc)) return
      // The first Escape cancels a recording, wherever it is. See `Dictation`.
      if (event.key === "Escape" && cancels()) return
      if (event.key === "Escape") {
        // Nobody who drops what they are writing means to stop a whole crew. Its Stop button still does.
        const crew = parts.find("stop crew")
        const writes = dock.contains(active) && (parts.find("field") as HTMLInputElement | HTMLTextAreaElement | undefined)?.value.trim()
        return crew && writes ? undefined : (parts.find("stop") ?? crew)?.click()
      }
      if (active && (parked.has(active) || active.matches("input:not([type='hidden']), textarea, select, [contenteditable]"))) return
      const answer = answers.parts.all().find(({ dataset }) => dataset["digit"] === event.key)
      const command = parts.find("command")
      // The answer was on screen long enough to be read, and all of what it approves is.
      if (answer && rested && inView(answer) && (command === undefined || inView(command))) answer.click()
    }, { signal })
    const hold = (by: DockState["by"]) => update((state) => ({ ...state, asks: shows, by }))
    const mine: Heard = {
      keydown: (event) => Effect.suspend(() => {
        if (event.target !== field) return Effect.void
        holdEnter(event)
        return field?.matches("input") && event.key === "Enter" && event.defaultPrevented ? hold("key") : Effect.void
      }),
      click: (event) => isHeld(event) ? hold("press") : Effect.void,
    }
    heard = mine
    signal.addEventListener("abort", () => { if (heard === mine) heard = undefined })
    const quieted = Stream.mergeAll([Stream.succeed(null), Stream.fromEventListener(doc, "focusin"), Stream.fromEventListener(doc, "focusout")], { concurrency: "unbounded" }).pipe(
      Stream.map(() => doc.activeElement !== null && parked.has(doc.activeElement)),
      Stream.changes,
      Stream.map((quiet) => update((state) => state.quiet === quiet ? state : { ...state, quiet })))
    yield* Stream.runForEach(quieted, (change) => change)
  }))
  return { parts, answers, on, connect }
}
