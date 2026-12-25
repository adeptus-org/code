import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import { guardOf } from "./guard"

// After a navigation the router focuses the element marked data-router-focus, so
// keyboard and screen reader users land on the new page instead of the body.
export const focusHere = { tabindex: "-1", "data-router-focus": "" }

/** Moves the focus of an element that goes away to the one that `find` names for it. Make it once, outside a view: a new one at each
 * redraw forgets what had the focus. */
export const followFocus = (find: (list: HTMLElement, last: Element) => HTMLElement | null) => Page.ref<HTMLElement>()((list, _, signal) => Effect.acquireRelease(Effect.sync(() => {
  let last: Element | undefined
  list.addEventListener("focusin", ({ target }) => { last = target instanceof Element ? target : undefined }, { signal })
  // A browser blurs what is removed or folded away, which isn't leaving it.
  list.addEventListener("focusout", () => queueMicrotask(() => { if (last?.checkVisibility() && !list.contains(document.activeElement)) last = undefined }), { signal })
  const changed = new MutationObserver(() => {
    // It falls to the page, or to the drawer around the list.
    if (last === undefined || last.isConnected || !document.activeElement?.contains(list)) return
    find(list, last)?.focus({ preventScroll: true })
  })
  changed.observe(list, { childList: true, subtree: true })
  return changed
}), (changed) => Effect.sync(() => changed.disconnect())).pipe(Effect.asVoid))
/** From a form that is done to what it did. */
export const keepSaid = followFocus((part) => part.querySelector<HTMLElement>(".notice"))
/** From a row such as what a helper does now to the newest row of the same thread. */
export const keepRow = followFocus((list, last) =>
  list.querySelector<HTMLElement>(`li[data-by="${CSS.escape(last.closest("li")?.dataset.by ?? "")}"] > a`) ?? list.querySelector<HTMLElement>("li > a"))

/** Moves the focus without moving the page under a pointer. Someone who uses the keyboard sees where it went. */
const focusQuietly = (element: HTMLElement) => {
  element.focus({ preventScroll: true })
  if (!element.matches(":focus-visible")) return
  // This scroll isn't the person's, even while they scroll.
  guardOf(element.ownerDocument).regions.forEach((region) => region.doubt())
  element.scrollIntoView({ block: "center" })
}

/** Moves focus to the first heading inside when the control that had it goes away, as Connect,
 * Cancel and the code field do when the sign-in moves on. Otherwise it would fall to the page's body.
 * A button that was disabled only while its form was sent gets focus back. */
export const keepFocus = Page.ref<HTMLElement>()((card) =>
  Effect.asVoid(Effect.acquireRelease(
    Effect.sync(() => {
      let focused: EventTarget | null = null
      const enter = (event: FocusEvent) => { focused = event.target }
      // Leaving a control that is still here is the reader's own move, unless they left the window,
      // such as to sign in: then it stays the active element. A button that is disabled while its
      // form is sent loses focus without anyone moving it.
      const leave = ({ target }: FocusEvent) => queueMicrotask(() => {
        if (focused === target && target instanceof Element && target.isConnected && !target.matches(":disabled") && card.ownerDocument.activeElement !== target) focused = null
      })
      const changed = new MutationObserver(() => {
        if (!(focused instanceof HTMLElement) || focused.matches(":disabled") && focused.isConnected) return
        const lost = card.ownerDocument.activeElement === card.ownerDocument.body
        if (focused.isConnected) return lost ? focusQuietly(focused) : undefined
        focused = null
        const heading = card.querySelector<HTMLElement>("h1, h2")
        if (lost && heading) focusQuietly(heading)
      })
      card.addEventListener("focusin", enter)
      card.addEventListener("focusout", leave)
      changed.observe(card, { childList: true, subtree: true, attributeFilter: ["disabled"] })
      return () => {
        changed.disconnect()
        card.removeEventListener("focusin", enter)
        card.removeEventListener("focusout", leave)
      }
    }),
    (stop) => Effect.sync(stop),
  )),
)
