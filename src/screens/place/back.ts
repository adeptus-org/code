import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import { LiveFeed } from "../../model/turn"

/** Reads a crew again while `element` shows it. The feed tells when a turn starts or ends, not what
 * an agent does in between. */
const readAgain = (element: HTMLElement) => Effect.flatMap(LiveFeed, ({ readThreads }) =>
  Effect.suspend(() => element.ownerDocument.hidden || !element.checkVisibility() ? Effect.void : readThreads).pipe(Effect.delay("3 seconds"), Effect.forever))

/** Whether the page on its way was asked for with Back or Forward. */
export let returning = false
export const noticeReturn = (signal: AbortSignal) => Effect.sync(() => {
  window.addEventListener("popstate", () => { returning = true }, { signal })
  document.addEventListener("click", () => { returning = false }, { signal, capture: true })
})
const places = new Map<string, number>()
/** Back and Forward show the crew view where the reader left it. A link to it starts at the top. While
 * the crew is `busy`, it reads it again. */
export const keepPlace = Page.ref<HTMLElement, { readonly at: string; readonly busy: boolean }>()((element, { at, busy }, _, signal) => Effect.suspend(() => {
  // On a low screen the whole thread scrolls, not the view in it.
  const thread = element.closest<HTMLElement>(".thread")
  const scroller = () => thread && getComputedStyle(element).overflowY === "visible" ? thread : element
  // The page of a phone also has the view that its sheet shows, out of sight.
  if (element.checkVisibility()) {
    if (returning) scroller().scrollTop = places.get(at) ?? 0
    returning = false
  }
  for (const each of thread ? [element, thread] : [element])
    each.addEventListener("scroll", () => { if (element.isConnected && each === scroller()) places.set(at, each.scrollTop) }, { signal, passive: true })
  return busy ? readAgain(element) : Effect.void
}))
