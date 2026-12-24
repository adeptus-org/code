import { Page } from "@adeptus/core/web"
import { HoverCard as Card } from "@adeptus/ui/hover-card"
import { partEl } from "@adeptus/ui/primitive"
import { Tooltip as Tip } from "@adeptus/ui/tooltip"
import { keyed } from "../keyed"

interface FloatProps<N, C> {
  readonly id: string
  readonly key?: string | number | undefined
  readonly open: boolean
  readonly onOpenChange: Parameters<ReturnType<typeof Tip.local>["render"]>[0]["onOpenChange"]
  /** The link that it belongs to. Pointing at it or focusing it opens the float. */
  readonly link: Page.TemplateAttributes<HTMLAnchorElement>
  readonly words: ReadonlyArray<Page.TemplateNode<N, C>>
  /** A name of the screen's own, for the float. */
  readonly class?: string | undefined
  readonly content: ReadonlyArray<Page.TemplateNode<N, C>>
}
interface TooltipProps<N, C> extends FloatProps<N, C> {
  /** The selector of the part of the link that it points at. */
  readonly anchor: string
  /** The class of the element around the link. */
  readonly host: string
  /** What follows the link. */
  readonly end: ReadonlyArray<Page.TemplateNode<N, C>>
}
interface HoverCardProps<N, C, H> extends FloatProps<N, C> {
  readonly disabled: boolean
  readonly host: Page.TemplateAttributes<HTMLDivElement, H>
  /** Where it opens. Beside the link by default. */
  readonly side?: "right" | "bottom" | undefined
}

const TooltipBase = Page.component(
  { state: ({ id }: TooltipProps<never, never>) => ({ control: Tip.local({ id, delay: 100, closeDelay: 0, type: "description" }) }) },
  ({ open, onOpenChange, link, words, class: own, content, anchor, host, end }: TooltipProps<never, never>, _services, ui) => {
    const { control } = ui.state.value
    return control.render({ open, onOpenChange }, () => ui.el("span", { class: host },
      partEl(ui, control, "trigger", { tag: "a", attrs: link }, ...words),
      Tip.Content(ui, control, { slotProps: { side: "top", sideOffset: 6, collisionPadding: 8, anchor }, attrs: { class: own === undefined ? "tooltip" : "tooltip " + own } }, ...content),
      ...end))
  },
)
/** What a part of a link is, above it, at once. */
// ADEPTUS-WORKAROUND: Page.component can't be generic. See ../dialog/dialog.ts.
export const Tooltip = <N, C>(ui: Page.TemplateUI, props: TooltipProps<N, C>): Page.TemplateRoot<N, C> => TooltipBase(ui, keyed(props as TooltipProps<never, never>))

const HoverCardBase = Page.component(
  { state: ({ id }: HoverCardProps<never, never, never>) => ({ control: Card.local({ id, delay: 400, closeDelay: 150 }) }) },
  ({ open, onOpenChange, link, words, class: own, content, disabled, host, side = "right" }: HoverCardProps<never, never, never>, _services, ui) => {
    const { control } = ui.state.value
    return control.render({ open, disabled, onOpenChange }, () => ui.el("div", host,
      partEl(ui, control, "trigger", { tag: "a", attrs: link }, ...words),
      Card.Content(ui, control, { slotProps: side === "right" ? { side, align: "start", sideOffset: 14, alignOffset: -34 } : { side, align: "start", sideOffset: 8, alignOffset: -4, collisionPadding: 8 }, attrs: { class: own === undefined ? "hover-card" : "hover-card " + own } }, ...content)))
  },
)
/** More about what a link leads to, beside or below it, once the pointer rests there. It can hold links and buttons. */
// ADEPTUS-WORKAROUND: Page.component can't be generic. See ../dialog/dialog.ts.
export const HoverCard = <N, C, H = never>(ui: Page.TemplateUI, props: HoverCardProps<N, C, H>): Page.TemplateRoot<N, C | H> => HoverCardBase(ui, keyed(props as HoverCardProps<never, never, never>))
