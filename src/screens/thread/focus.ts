import { Effect } from "effect"
import type { ClientNeedsOf, NeedsOf } from "@adeptus/core/renderer/template"
import { Page } from "@adeptus/core/web"
import type { Pane, SideTurn, Turn, TurnReader } from "../../model/turn"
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

/** Remembers what had the focus in a pane, and how it was pressed. Made in the pane's `state`: its `on` goes on the
 * pane's element, whose ref calls `track`. */
export const paneFocus = () => {
  let turn: TurnReader | undefined
  let remember = () => {}
  let press: KeyboardEvent | PointerEvent | undefined
  const on = {
    keydown: (event: KeyboardEvent) => {
      press = event
      if (turn) typedAt.set(turn, performance.now())
    },
    pointerdown: (event: PointerEvent) => { press = event },
    // Some browsers blur a node as it is removed. Distinguish that from leaving it voluntarily.
    focusout: () => {
      const [now, again] = [turn, remember]
      queueMicrotask(() => {
        if (now && focused.get(now)?.isConnected) again()
      })
    },
  }
  const track = (element: HTMLElement, now: TurnReader, signal: AbortSignal) => {
    turn = now
    remember = () => {
      const active = element.ownerDocument.activeElement
      if (active && element.contains(active)) {
        focused.set(now, active)
        if (active.closest(".composer-area")) docked.add(active)
      } else focused.delete(now)
    }
    remember()
    // ADEPTUS-WORKAROUND: `on` can't hear the document. The focus can go to another part of the page after its control is
    // gone, and a key can be let go there.
    element.ownerDocument.addEventListener("focusin", remember, { signal })
    // A key can also press nothing here, such as the Escape that cancels a recording. Space makes its click
    // right after this event.
    element.ownerDocument.addEventListener("keyup", () => setTimeout(() => { if (press?.type === "keydown") press = undefined }), { signal })
    // ADEPTUS-WORKAROUND: `on` can't capture. This comes before the control's own handler, which can take it away at once.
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
  }
  return { on, track }
}

/** What a pane tells the conversation in it. */
export interface Sent { free: (() => void) | undefined }
const makePane = () => {
  const { on, track } = paneFocus()
  const sent: Sent = { free: undefined }
  return {
    sent, on: { ...on, submit: () => sent.free?.() },
    watch: Page.ref<HTMLElement, { readonly pane: Pane; readonly id: string; readonly turns: number }>()(
      (element, { pane, id, turns }, _, signal) => Effect.gen(function* () {
        const turn = yield* turnIn(pane)
        track(element, turn, signal)
        yield* turn.watch(id, turns)
      }),
    ),
  }
}
interface PaneProps { readonly key?: string; readonly pane: Pane; readonly label: string; readonly id: string; readonly turns: number }
const PaneSection = Page.component({ state: makePane }, ({ pane, label, id, turns, content }: PaneProps & { readonly content: (sent: Sent) => ReadonlyArray<Page.TemplateNode> }, _services, ui) => {
  const { sent, on, watch } = ui.state.value
  return ui.el("section", { class: "thread", "data-pane": pane, "aria-label": label, ref: watch({ pane, id, turns }), on }, ...content(sent))
})
/** The element of a thread that is read live. Its `content` gives `sent` to its conversation. */
// ADEPTUS-WORKAROUND: Page.component can't be generic. See ../../design/dialog/dialog.ts.
export const paneSection = <const T extends ReadonlyArray<Page.TemplateNode<unknown, unknown>>>(ui: Page.TemplateUI, props: PaneProps & { readonly content: (sent: Sent) => T }): Page.TemplateRoot<NeedsOf<T[number]>, ClientNeedsOf<T[number]> | Turn | SideTurn> =>
  PaneSection(ui, props as unknown as Parameters<typeof PaneSection>[1])
