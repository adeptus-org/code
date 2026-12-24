import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import type { Pane, TurnReader } from "../../model/turn"
import { turnIn } from "./panes"

// Removing a focused control can leave focus on the body before the replacement ref runs.
export const focused = new WeakMap<TurnReader, Element>()
/** The controls of a dock that have had focus. */
export const docked = new WeakSet<Element>()
/** When a key was last pressed in a pane. */
export const typedAt = new WeakMap<TurnReader, number>()
/** The controls that were last pressed by neither a key nor a mouse, so a text field that takes their
 * focus could open a keyboard on the screen. A screen reader's click without a press counts as one. */
export const touched = new WeakSet<Element>()
/** The names of panes that took the focus of such a control. */
export const parked = new WeakSet<Element>()
/** The pane's control that had focus, if it is gone and left that to the page's body. */
export const droppedIn = (turn: TurnReader, doc: Document) => {
  const last = focused.get(turn)
  return last?.isConnected === false && doc.activeElement === doc.body ? last : undefined
}

export const trackPaneFocus = (element: HTMLElement, turn: TurnReader, signal: AbortSignal) => {
  const remember = () => {
    const active = element.ownerDocument.activeElement
    if (active && element.contains(active)) {
      focused.set(turn, active)
      if (active.closest(".composer-area")) docked.add(active)
    } else focused.delete(turn)
  }
  remember()
  element.ownerDocument.addEventListener("focusin", remember, { signal })
  let press: KeyboardEvent | PointerEvent | undefined
  element.addEventListener("keydown", (event) => {
    press = event
    typedAt.set(turn, performance.now())
  }, { signal })
  // A key can also press nothing here, such as the Escape that cancels a recording. Space makes its click
  // right after this event.
  element.ownerDocument.addEventListener("keyup", () => setTimeout(() => { if (press?.type === "keydown") press = undefined }), { signal })
  element.addEventListener("pointerdown", (event) => { press = event }, { signal })
  // Before the control's own handler, which can take it away at once.
  element.addEventListener("click", ({ target }) => {
    // A press makes one click. The next click can come without any.
    const by = press
    press = undefined
    const control = (target as Element).closest("button, a")
    if (!control) return
    // TalkBack can press as a mouse does, but without pressure.
    const plain = by && control.contains(by.target as Node) && (!("pointerType" in by) || by.pointerType === "mouse" && by.pressure > 0)
    if (plain) touched.delete(control)
    else touched.add(control)
  }, { capture: true, signal })
  // Some browsers blur a node as it is removed. Distinguish that from leaving it voluntarily.
  element.addEventListener("focusout", () => queueMicrotask(() => {
    if (focused.get(turn)?.isConnected) remember()
  }), { signal })
}

export const watch = Page.ref<HTMLElement, { readonly pane: Pane; readonly id: string; readonly turns: number }>()(
  (element, { pane, id, turns }, _, signal) => Effect.gen(function* () {
    const turn = yield* turnIn(pane)
    trackPaneFocus(element, turn, signal)
    yield* turn.watch(id, turns)
  }),
)
