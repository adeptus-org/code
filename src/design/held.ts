import { Page } from "@adeptus/core/web"
import { Effect } from "effect"

/** A name to hold an element by, and what holds it until the function that it answers with is called. */
export interface Spot { readonly name: string; readonly keep: (name: string, element: HTMLElement) => () => void }
/** The elements that a component reads at an event, to focus, scroll or measure them. Make it in the component's
 * `state`, and give each element a name with `ref`. */
export interface Held {
  /** Holds the element while it is on the page, and with `also` in other places too. */
  readonly ref: (name?: string, ...also: ReadonlyArray<Spot>) => ReturnType<typeof hold>
  /** For an element that has a ref of its own, which then holds it with `keepAt`. */
  readonly spot: (name?: string) => Spot
  /** The first one of that name on the page. */
  readonly find: (name?: string) => HTMLElement | undefined
  /** All of that name, as they stand on the page. */
  readonly all: (name?: string) => ReadonlyArray<HTMLElement>
}

export const keepAt = ({ name, keep }: Spot, element: HTMLElement, signal: AbortSignal) => signal.addEventListener("abort", keep(name, element), { once: true })
// ADEPTUS-WORKAROUND: An element takes one ref, and refs can't be put together, so one ref holds it in several places.
const hold = Page.ref<HTMLElement, { readonly spots: ReadonlyArray<Spot> }>()((element, { spots }, _, signal) => Effect.sync(() => {
  for (const spot of spots) keepAt(spot, element, signal)
}))

export const held = (): Held => {
  const elements = new Map<HTMLElement, { readonly name: string }>()
  const keep: Spot["keep"] = (name, element) => {
    const own = { name }
    elements.set(element, own)
    // It can be held again before this ends, also by the same name.
    return () => { if (elements.get(element) === own) elements.delete(element) }
  }
  const all = (name = "") => [...elements].flatMap(([element, own]) => own.name === name && element.isConnected ? [element] : [])
    .sort((a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)
  const spot = (name = ""): Spot => ({ name, keep })
  return { ref: (name, ...also) => hold({ spots: [spot(name), ...also] }), spot, all, find: (name) => all(name)[0] }
}
