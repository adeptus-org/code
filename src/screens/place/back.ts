import { Context, Effect, Layer } from "effect"
import { Page } from "@adeptus/core/web"
import { LiveFeed } from "../../model/turn"

/** Reads a crew again while `element` shows it. The feed tells when a turn starts or ends, not what
 * an agent does in between. */
const readAgain = (element: HTMLElement) => Effect.flatMap(LiveFeed, ({ readThreads }) =>
  Effect.suspend(() => element.ownerDocument.hidden || !element.checkVisibility() ? Effect.void : readThreads).pipe(Effect.delay("3 seconds"), Effect.forever))

/** The way back to the views of this browser. */
export class WayBack extends Context.Service<WayBack, {
  /** Whether the page on its way was asked for with Back or Forward. */
  returning: boolean
  /** How far the reader had scrolled each view of a crew. */
  readonly places: Map<string, number>
}>()("harness/WayBack") {
  static readonly layer = Layer.sync(WayBack, () => ({ returning: false, places: new Map<string, number>() }))
}
// ADEPTUS-WORKAROUND: The router doesn't tell Back from a link, and `on` can't hear the window or the document.
export const noticeReturn = (signal: AbortSignal) => Effect.map(WayBack, (way) => {
  window.addEventListener("popstate", () => { way.returning = true }, { signal })
  document.addEventListener("click", () => { way.returning = false }, { signal, capture: true })
})
/** Back and Forward show the crew view where the reader left it. A link to it starts at the top. While
 * the crew is `busy`, it reads it again. */
export const keepPlace = Page.ref<HTMLElement, { readonly at: string; readonly busy: boolean }>()((element, { at, busy }, _, signal) => Effect.flatMap(WayBack, (way) => {
  // On a low screen the whole thread scrolls, not the view in it.
  const thread = element.closest<HTMLElement>(".thread")
  const scroller = () => thread && getComputedStyle(element).overflowY === "visible" ? thread : element
  // The page of a phone also has the view that its sheet shows, out of sight.
  if (element.checkVisibility()) {
    if (way.returning) scroller().scrollTop = way.places.get(at) ?? 0
    way.returning = false
  }
  // ADEPTUS-WORKAROUND: `on` can't hear the scroll of an element around this one.
  for (const each of thread ? [element, thread] : [element])
    each.addEventListener("scroll", () => { if (element.isConnected && each === scroller()) way.places.set(at, each.scrollTop) }, { signal, passive: true })
  return busy ? readAgain(element) : Effect.void
}))
