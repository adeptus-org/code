import type { ClientNeedsOf, NeedsOf } from "@adeptus/core/renderer/template"
import { Page } from "@adeptus/core/web"
import { Collapsible as Control } from "@adeptus/ui/collapsible"
import type { Effect } from "effect"
import { icon } from "../icons"
import { keyed } from "../keyed"

interface DisclosureProps {
  /** Only once on the page, and the same on the server and in the browser. */
  readonly id: string
  readonly key?: string | number | undefined
  /** `line` is a quiet line of a text. `row` is a row of a list, as high as a finger needs. */
  readonly look?: "line" | "row" | undefined
  /** Its first line, after the chevron. It is a button, so it can't have a link in it. */
  readonly words: ReadonlyArray<Page.TemplateNode | string>
  /** For a first line with a link in it: the button lies over the line, and the link on top of that. Such a line has no
   * chevron, so the screen says by itself that it opens. */
  readonly over?: boolean | undefined
  /** Whether it is open, until the reader opens or closes it. Once this changes, it goes by this again. */
  readonly open?: boolean | undefined
  /** With this, the screen keeps whether it is open, and `open` always says so. */
  readonly onOpenChange?: ((open: boolean) => Effect.Effect<void>) | undefined
  /** A name of the screen's own, for its layout. */
  readonly class?: string | undefined
  /** The same for its first line, when the screen draws that itself. */
  readonly head?: string | undefined
  readonly attrs?: Page.TemplateAttributes<HTMLDivElement> | undefined
}

/** Safari's Tab key passes over a button without a `tabindex`. It stopped at a `summary`. */
const tabStop = { tabindex: "0" }

const Base = Page.component(
  { state: ({ id }: DisclosureProps) => ({ control: Control.local({ id }), left: undefined as { readonly open: boolean; readonly under: boolean } | undefined }) },
  ({ id, look, words, over = false, open: given = false, onOpenChange, class: own, head, attrs, content }: DisclosureProps & { readonly content: ReadonlyArray<Page.TemplateNode> }, _services, ui) => {
    /** `left` is how the reader left it, and what `open` was `under` that. */
    const { control, left } = ui.state.value
    const open = onOpenChange === undefined && left?.under === given ? left.open : given
    const keep = (next: boolean) => ui.state.update((s) => ({ ...s, left: { open: next, under: given } }))
    const line = id + "-line"
    // The control's own root would only say again whether it is open, and a long conversation has hundreds of these.
    return control.render({ open, onOpenChange: onOpenChange ?? keep }, () =>
      ui.el("div", { ...attrs, class: own === undefined ? "disclosure" : "disclosure " + own, ...(look && { "data-look": look }), "data-open": open, "data-closed": !open },
        over ? ui.el("div", { id: line, class: head === undefined ? "disclosure-over" : "disclosure-over " + head }, Control.Trigger(ui, control, { attrs: { ...tabStop, "aria-labelledby": line } }), ...words)
          : Control.Trigger(ui, control, { attrs: { ...tabStop, ...(head !== undefined && { class: head }) } }, icon(ui, "chevronRight", { size: 12 }), ...words),
        // The browser's own search finds what is folded away, and opens it.
        Control.Panel(ui, control, { slotProps: { hiddenUntilFound: true } }, ...content)))
  },
)

/** Content that opens below a line. That needs JavaScript: a page without it shows all of the content. */
// ADEPTUS-WORKAROUND: Page.component can't be generic. See ../dialog/dialog.ts.
export const disclosure = <const C extends ReadonlyArray<Page.TemplateNode<unknown, unknown>>>(ui: Page.TemplateUI, props: DisclosureProps, ...content: C): Page.TemplateRoot<NeedsOf<C[number]>, ClientNeedsOf<C[number]>> =>
  Base(ui, { ...keyed(props), content: content as ReadonlyArray<Page.TemplateNode> })
