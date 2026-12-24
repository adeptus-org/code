import { Effect, Stream } from "effect"
import { Page } from "@adeptus/core/web"
import { nothingOpen } from "../../design"
import type { Pane } from "../../model/turn"
import { isHeld, moment, standsIn, whenChanged } from "../parts/guard"
import { docked, droppedIn, parked, touched, typedAt } from "../thread/focus"
import { turnIn } from "../thread/panes"

export interface DockState {
  /** What the dock asked when it held back an Enter or a press, so that it says so until that is answered. */
  readonly asks: string
  readonly by: "key" | "press"
  /** Whether the number keys answer nothing, since the pane's name has the focus of a touched control. */
  readonly quiet: boolean
}

/** The dock's keys, and its focus. Escape stops the turn, and a number presses the answer it marks.
 * `shows` changes with what the dock asks: when a control that had focus went away with the last one,
 * focus moves to the new text field, where a key that is being typed can't approve anything. After a
 * touch it moves to the pane's name instead, which opens no keyboard, and a number approves nothing there. */
export const dockKeys = Page.ref<HTMLElement, { readonly pane: Pane; readonly shows: string; readonly update: (change: (state: DockState) => DockState) => Effect.Effect<void> }>()((dock, { pane, shows, update }, _, signal) =>
  Effect.gen(function* () {
    const turn = yield* turnIn(pane)
    const doc = dock.ownerDocument
    const section = dock.closest("section.thread")!
    // A helper's bar has no field, only the way to its commander.
    const field = dock.querySelector<HTMLElement>("textarea, input[name='prompt']:not([type='hidden']), .bar .main")
    /** Moves the focus that a control of the dock left behind, and answers whether one did. */
    const refocus = () => {
      const last = droppedIn(turn, doc)
      if (!last || !docked.has(last)) return false
      const name = touched.has(last) && !field?.matches(".main") ? section.querySelector<HTMLElement>("h1, h2") : null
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
    const renew = standsIn(dock, dock, signal)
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
    field?.addEventListener("keydown", (event) => {
      if (typed === undefined) return
      const now = performance.now()
      typed = now - typed < 1000 ? now : undefined
      if (typed === undefined || event.key !== "Enter") return
      event.preventDefault()
      if (!event.repeat) typed = undefined
    }, { signal })
    /** Whether all of `element` is on screen, inside the dock's own scrolling. */
    const inView = (element: Element) => {
      const box = element.getBoundingClientRect()
      const frame = dock.getBoundingClientRect()
      return box.top >= Math.max(0, frame.top) - 1 && box.bottom <= Math.min(window.innerHeight, frame.bottom) + 1
    }
    doc.addEventListener("keydown", (event) => {
      const active = doc.activeElement
      // An answer needs a moment without any key, whatever that key was. Someone who presses the same
      // one again and again hasn't read it, and in "V1" or "16px" the "1" is no answer.
      const rested = performance.now() - since > moment
      since = performance.now()
      // With two threads on screen, a key is for the one that has focus.
      const mine = section.contains(active) || (active?.contains(section) && !doc.querySelector(".panes[data-split]"))
      if (!mine || event.defaultPrevented || event.repeat || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || !nothingOpen(doc)) return
      // The first Escape cancels a recording, wherever it is. See `Dictation`.
      if (event.key === "Escape" && doc.querySelector(".voice-cancel")) return
      if (event.key === "Escape") return dock.querySelector<HTMLButtonElement>("button:is(.stop, .halt)")?.click()
      if (active && (parked.has(active) || active.matches("input:not([type='hidden']), textarea, select, [contenteditable]"))) return
      const answer = dock.querySelector<HTMLButtonElement>(`button[data-digit="${CSS.escape(event.key)}"]`)
      const command = dock.querySelector(".code-block")
      // The answer was on screen long enough to be read, and all of what it approves is.
      if (answer && rested && inView(answer) && (command === null || inView(command))) answer.click()
    }, { signal })
    const enters = field?.matches("input") ? Stream.fromEventListener<KeyboardEvent>(field, "keydown").pipe(
      Stream.filter((event) => event.key === "Enter" && event.defaultPrevented)) : Stream.empty
    const hold = (by: DockState["by"]) => () => update((state) => ({ ...state, asks: shows, by }))
    const quieted = Stream.mergeAll([Stream.succeed(null), Stream.fromEventListener(doc, "focusin"), Stream.fromEventListener(doc, "focusout")], { concurrency: "unbounded" }).pipe(
      Stream.map(() => doc.activeElement !== null && parked.has(doc.activeElement)),
      Stream.changes,
      Stream.map((quiet) => update((state) => state.quiet === quiet ? state : { ...state, quiet })))
    yield* Stream.mergeAll([Stream.map(enters, hold("key")), Stream.map(Stream.filter(Stream.fromEventListener<Event>(dock, "click"), isHeld), hold("press")), quieted], { concurrency: "unbounded" }).pipe(
      Stream.runForEach((change) => change))
  }),
)
