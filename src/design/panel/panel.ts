import type { Page } from "@adeptus/core/web"
import { buttonClass, buttonContent, buttonLink, type ButtonWords } from "../button/button"

/** Takes up the room between what stands at the start of a row and what stands at its end. */
export const spacer = (ui: Page.TemplateUI) => ui.el("span", { class: "spacer" })

/** The top of a thread or page: its title, and its actions at the end. `class` is for its layout. */
export const toolbar = <const C extends ReadonlyArray<Page.TemplateNode<unknown, unknown>>, R = never>(ui: Page.TemplateUI, { class: own, ...attrs }: Page.TemplateAttributes<HTMLElement, R> & { readonly class?: string }, ...content: C) =>
  ui.el("header", { ...attrs, class: own === undefined ? "toolbar" : "toolbar " + own }, ...content)

/** The top of a panel or drawer: an `h2` or `tabs`, and at its end the actions, with the one that closes
 * it last. */
export const panelHead = <const C extends ReadonlyArray<Page.TemplateNode<unknown, unknown>>, const E extends ReadonlyArray<Page.TemplateNode<unknown, unknown>>>(ui: Page.TemplateUI, start: C, ...end: E) =>
  ui.el("div", { class: "panel-head" }, ...start, spacer(ui), ...end)

export interface Tab extends Pick<ButtonWords, "end"> {
  /** Without one there is nothing to show yet, so it is off. A screen reader hears that too. */
  readonly href: string | undefined
  readonly text: string
  /** Whether it shows now. */
  readonly current: boolean
  readonly attrs?: Page.TemplateAttributes<HTMLAnchorElement> | undefined
}
/** Links between the views of one place. Each has a URL, so these aren't the ARIA tabs of `@adeptus/ui`. */
export const tabs = (ui: Page.TemplateUI, { label, class: own, items }: { readonly label: string; readonly class?: string; readonly items: ReadonlyArray<Tab> }) =>
  ui.el("nav", { class: own === undefined ? "tabs" : "tabs " + own, "aria-label": label },
    ...items.map(({ href, current, attrs, ...item }) => href === undefined
      ? ui.el("a", { ...attrs, class: buttonClass({ look: "flat" }), role: "link", "aria-disabled": "true" }, ...buttonContent(ui, item))
      : buttonLink(ui, { look: "flat", href, ...item, attrs: { ...attrs, ...(current && { "aria-current": "true" }) } })))
