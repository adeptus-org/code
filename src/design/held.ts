import { Page } from "@adeptus/core/web"
import { Effect } from "effect"

/** The elements that a component reads at an event, to focus, scroll or measure them. Make it in the component's
 * `state`, and give each element a name with `ref`. */
export interface Held {
  readonly ref: (name?: string) => ReturnType<typeof hold>
  /** The first one of that name on the page. */
  readonly find: (name?: string) => HTMLElement | undefined
  readonly all: (name?: string) => ReadonlyArray<HTMLElement>
}
type Keep = (name: string, element: HTMLElement) => () => void

const hold = Page.ref<HTMLElement, { readonly name: string; readonly keep: Keep }>()((element, { name, keep }, _, signal) => Effect.sync(() => {
  signal.addEventListener("abort", keep(name, element), { once: true })
}))

export const held = (): Held => {
  const elements = new Map<HTMLElement, string>()
  const keep: Keep = (name, element) => {
    elements.set(element, name)
    // A new name for the same element can come before the old one ends.
    return () => { if (elements.get(element) === name) elements.delete(element) }
  }
  const all = (name = "") => [...elements].flatMap(([element, own]) => own === name && element.isConnected ? [element] : [])
    .sort((a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)
  return { ref: (name = "") => hold({ name, keep }), all, find: (name) => all(name)[0] }
}
