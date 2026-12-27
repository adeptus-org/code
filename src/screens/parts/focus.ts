import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import { type Held, held, keepAt, type Spot } from "../../design"
import { guardOf } from "./guard"

// After a navigation the router focuses the element marked data-router-focus, so
// keyboard and screen reader users land on the new page instead of the body.
export const focusHere = { tabindex: "-1", "data-router-focus": "" }

/** Hears what has the focus in an element and looks when something in it changes. Make it in a component's `state`, and put `ref` and
 * `on` on that element. */
const watchFocus = ({ on, changed, attributes, also }: { readonly also?: Spot | undefined; readonly on: { readonly focusin: (event: FocusEvent) => void; readonly focusout: (event: FocusEvent) => void }; readonly changed: (around: HTMLElement) => void; readonly attributes?: Array<string> }) => {
  const watch = Page.ref<HTMLElement>()((around, _, signal) => Effect.asVoid(Effect.acquireRelease(Effect.sync(() => {
    if (also) keepAt(also, around, signal)
    const observer = new MutationObserver(() => changed(around))
    observer.observe(around, { childList: true, subtree: true, ...(attributes && { attributeFilter: attributes }) })
    return observer
  }), (observer) => Effect.sync(() => observer.disconnect()))))
  return { ref: watch(), on }
}

/** Moves the focus of an element that goes away to the one that `find` names for it, out of the `parts` that are held. Make it in a
 * component's `state`, and put its `around` on the element that both are in. */
export const followFocus = (find: (parts: Held, last: Element) => HTMLElement | null | undefined = (parts) => parts.find()) => {
  const parts = held()
  let last: Element | undefined
  return { parts, around: watchFocus({
    on: {
      focusin: ({ target }) => { last = target instanceof Element ? target : undefined },
      // A browser blurs what is removed or folded away, which isn't leaving it.
      focusout: ({ currentTarget: list }) => queueMicrotask(() => { if (last?.checkVisibility() && list instanceof Element && !list.contains(document.activeElement)) last = undefined }),
    },
    changed: (list) => {
      // It falls to the page, or to the drawer around the list.
      if (last === undefined || last.isConnected || !document.activeElement?.contains(list)) return
      find(parts, last)?.focus({ preventScroll: true })
    },
  }) }
}

/** Moves the focus without moving the page under a pointer. Someone who uses the keyboard sees where it went. */
const focusQuietly = (element: HTMLElement) => {
  element.focus({ preventScroll: true })
  if (!element.matches(":focus-visible")) return
  // This scroll isn't the person's, even while they scroll.
  guardOf(element.ownerDocument).regions.forEach((region) => region.doubt())
  element.scrollIntoView({ block: "center" })
}

/** Moves focus to the held heading when the control that had it goes away, as Connect,
 * Cancel and the code field do when the sign-in moves on. Otherwise it would fall to the page's body.
 * A button that was disabled only while its form was sent gets focus back. Made and used as `followFocus` is. `also` holds
 * the element around it all, whose ref this takes. */
export const keepFocus = (also?: Spot) => {
  const parts = held()
  let focused: EventTarget | null = null
  return { parts, around: watchFocus({
    on: {
      focusin: ({ target }) => { focused = target },
      // Leaving a control that is still here is the reader's own move, unless they left the window,
      // such as to sign in: then it stays the active element. A button that is disabled while its
      // form is sent loses focus without anyone moving it.
      focusout: ({ target }) => queueMicrotask(() => {
        if (focused === target && target instanceof Element && target.isConnected && !target.matches(":disabled") && document.activeElement !== target) focused = null
      }),
    },
    also,
    attributes: ["disabled"],
    changed: () => {
      if (!(focused instanceof HTMLElement) || focused.matches(":disabled") && focused.isConnected) return
      const lost = document.activeElement === document.body
      if (focused.isConnected) return lost ? focusQuietly(focused) : undefined
      focused = null
      const heading = parts.find()
      if (lost && heading) focusQuietly(heading)
    },
  }) }
}
