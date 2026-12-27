import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import { type Held, icon, keepAt, Press } from "../../design"
import { plural } from "../parts/words"

/** What a strip of tabs hides past one of its edges: whether anything, how many of those tabs need the
 * person, and the nearest of them. */
interface Edge { readonly more: boolean; readonly needs: number; readonly nearest?: string | undefined }
export interface Edges { readonly left: Edge; readonly right: Edge }
/** How far from an edge its button hides a sign. Past that the fade leaves enough of it to read, and the styles scroll a tab clear of both. */
const covered = 50
/** `before` and `after` are how far the strip scrolls each way. `signs` are the signs of the tabs that need
 * the person, in order: a tab whose sign can be seen isn't hidden. */
export const edgesOf = ({ left, right, before, after }: { readonly left: number; readonly right: number; readonly before: number; readonly after: number },
  signs: ReadonlyArray<{ readonly id: string; readonly left: number; readonly right: number }>): Edges => {
  // Less than a pixel is only rounding. From there on an open tab no longer lines up with the page.
  const [back, on] = [before > 1, after > 1]
  const past = back ? signs.filter((sign) => sign.left < left + covered) : []
  const ahead = on ? signs.filter((sign) => sign.right > right - covered) : []
  return { left: { more: back, needs: past.length, nearest: past.at(-1)?.id }, right: { more: on, needs: ahead.length, nearest: ahead[0]?.id } }
}
/** The thread of the tab that `part` is in, or "new" for New thread's. */
export const threadOf = (part: Element) => part.closest<HTMLElement>(".tab")?.dataset.thread ?? "new"
/** The part of a tab by its thread. The tabs hold each `tab`, its `link`, its `close` and the `sign` that it needs the person. */
export const partOf = (parts: Held, name: "tab" | "link" | "close", thread: string) => parts.all(name).find((part) => threadOf(part) === thread)
/** What `strip` hides now. */
export const edgesIn = (strip: HTMLElement, parts: Held): Edges => {
  const { left, right } = strip.getBoundingClientRect()
  return edgesOf({ left, right, before: strip.scrollLeft, after: strip.scrollWidth - strip.clientWidth - strip.scrollLeft },
    parts.all("sign").map((sign) => {
      const { left, right } = sign.getBoundingClientRect()
      return { id: threadOf(sign), left, right }
    }))
}
/** How far a tab is from each edge of the strip. */
interface EdgeRoom { readonly before: number; readonly after: number }
/** Scrolls `strip` until all of `tab` is in sight, clear of the edges, and no further. With `room` it only gets
 * that far from each edge. Browsers differ in how far `scrollIntoView` and the focus go. */
export const bring = (strip: HTMLElement, tab: Element | null | undefined, behavior: ScrollBehavior = "auto", room?: EdgeRoom) => {
  if (!tab) return
  const [{ scrollPaddingInlineEnd }, at, { left: from, right: to }] = [getComputedStyle(strip), tab.getBoundingClientRect(), strip.getBoundingClientRect()]
  // The styles may still hold it at the edge. Its own place is after the one before.
  const held = getComputedStyle(tab).position === "sticky" ? tab.previousElementSibling : null
  const left = held ? held.getBoundingClientRect().right : at.left
  const clear = parseFloat(scrollPaddingInlineEnd)
  const { before, after } = room ?? { before: clear, after: clear }
  const by = left < from + before ? left - from - before : Math.max(0, left + at.width - to + after)
  // Safari drops the fraction of a pixel, which would show.
  if (by !== 0) strip.scrollBy({ left: Math.round(by), behavior })
}
/** Brings the open tab in sight, where the styles put it in the first page, and keeps it there while tabs come,
 * go and change their width: it stays as far from each edge as it was, up to where it is clear of it. Once the
 * person has scrolled it out of sight, the strip stays where they left it, until another tab opens. Make it in a component's
 * `state`, and put `ref` on the strip and `scrolled` on its scrolling. */
export const showTab = () => {
  let room: EdgeRoom | "new" | "away" = "new"
  let placed = 0
  let parts: Held | undefined
  const tab = () => parts?.all("link").find((link) => link.matches('[aria-current="page"]'))?.closest("li")
  const look = (strip: HTMLElement) => {
    placed = strip.scrollLeft
    const [box, at, clear] = [strip.getBoundingClientRect(), tab()?.getBoundingClientRect(), parseFloat(getComputedStyle(strip).scrollPaddingInlineEnd)]
    // Less than a pixel is only rounding.
    room = at === undefined || at.left < box.left - 1 || at.right > box.right + 1 ? "away" : { before: Math.min(clear, at.left - box.left), after: Math.min(clear, box.right - at.right) }
  }
  const keep = (strip: HTMLElement) => {
    // A phone hides it.
    if (strip.clientWidth === 0) room = "new"
    else if (room === "new") {
      bring(strip, tab())
      look(strip)
    } else if (room !== "away") {
      bring(strip, tab(), "auto", room)
      placed = strip.scrollLeft
    }
  }
  const watch = Page.ref<HTMLElement, { readonly open: string; readonly parts: Held }>()((strip, props, _, signal) => Effect.sync(() => {
    keepAt(props.parts.spot("strip"), strip, signal)
    parts = props.parts
    room = "new"
    placed = 0
    // It also tells the first size.
    const sized = new ResizeObserver(() => keep(strip))
    for (const part of [strip, ...strip.children]) sized.observe(part)
    const changed = new MutationObserver((changes) => {
      for (const { addedNodes } of changes) for (const node of addedNodes) if (node instanceof Element) sized.observe(node)
      // It can have been the last one, which has nothing to be clear of.
      if (room !== "away") room = "new"
      keep(strip)
    })
    changed.observe(strip, { childList: true })
    signal.addEventListener("abort", () => { sized.disconnect(); changed.disconnect() })
  }))
  // Its own scrolling is no choice of the person's, and tabs may have grown again since.
  return { ref: watch, scrolled: (strip: HTMLElement) => { if (strip.scrollLeft !== placed) look(strip) } }
}
/** At an edge of the strip: how many tabs past it need the person. It scrolls to the nearest one. */
export const edgeButton = (ui: Page.TemplateUI, side: "left" | "right", { needs }: Edge, parts: Held) => {
  const label = `${plural(needs, "tab")} on the ${side} ${needs === 1 ? "needs" : "need"} you. Show the nearest`
  const arrow = icon(ui, side === "left" ? "chevronLeft" : "chevronRight", { size: 12 })
  return Press(ui, { id: "tabs-" + side, content: side === "left" ? [arrow, String(needs)] : [String(needs), arrow], attrs: {
    class: "tab-edge", "data-side": side, "aria-label": label, title: label,
    on: { click: (event: MouseEvent) => Effect.sync(() => {
      const strip = parts.find("strip")!
      // What it hides now: the strip can still be on its way from the last press.
      const { nearest } = edgesIn(strip, parts)[side]
      const tab = nearest === undefined ? undefined : partOf(parts, "tab", nearest)
      const keyed = event.detail === 0
      bring(strip, tab, keyed || matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth")
      // Without another one to go to, the button goes away with the focus.
      if (keyed && edgesIn(strip, parts)[side].needs === 0 && nearest !== undefined) partOf(parts, "link", nearest)?.focus({ preventScroll: true })
    }) },
  } })
}
