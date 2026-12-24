import { Page } from "@adeptus/core/web"
import { Drawer as Control } from "@adeptus/ui/drawer"
import { Effect } from "effect"
import { iconAttrs, iconContent } from "../button/button"
import { keyed } from "../keyed"

type Snapshot = Parameters<ReturnType<typeof Control.local>["render"]>[0]

/** Parts that belong to the drawer, for its content to place. */
export interface DrawerParts {
  /** The icon that closes it. */
  readonly close: (label: string, own?: string) => Page.TemplateNode
  /** The title, in a drawer that shows it. */
  readonly heading: Page.TemplateNode
}

interface DrawerProps<N, C> {
  readonly id: string
  readonly key?: string | number | undefined
  /** Its accessible name. */
  readonly title: string
  /** Whether `content` places `heading`. Otherwise only a screen reader hears the title. */
  readonly titled?: boolean | undefined
  readonly open: boolean
  readonly onOpenChange: Snapshot["onOpenChange"]
  /** After it has gone, or shows all of itself. */
  readonly onOpenChangeComplete?: Snapshot["onOpenChangeComplete"]
  /** `side` is at the window's end, and `wide` is one with room for code. `sheet` comes up from the
   * bottom of a phone, as high as its content, and a `tall` one always as high as it can be. */
  readonly look: "side" | "wide" | "sheet" | "tall"
  readonly initialFocus?: string | undefined
  /** What takes the focus when it closes, unless that is what had it before. */
  readonly finalFocus?: string | undefined
  /** Attributes of the element that holds it, also while it is closed. */
  readonly host?: Page.TemplateAttributes<HTMLElement, C> | undefined
  readonly content: (parts: DrawerParts) => ReadonlyArray<Page.TemplateNode<N, C>>
}

const isSheet = (look: DrawerProps<never, never>["look"]) => look === "sheet" || look === "tall"
const sideOf = (look: DrawerProps<never, never>["look"]) => (isSheet(look) ? "bottom" : "end")

const Base = Page.component(
  {
    // ADEPTUS-WORKAROUND: `data-side` keeps the side given here, whatever side `render` gives. A drawer that
    // turns out to be a sheet once the window's width is known can't name one yet, so it is left out.
    state: ({ id, look }: DrawerProps<never, never>) => ({ control: Control.local({ id, driver: "pointer", ...(look === "wide" && { side: "end" as const }) }) }),
  },
  ({ title, titled = false, open, onOpenChange, onOpenChangeComplete, look, initialFocus, finalFocus, host = {}, content }: DrawerProps<never, never>, _services, ui) => {
    const { control } = ui.state.value
    const sheet = isSheet(look)
    return control.render({ open, side: sideOf(look), onOpenChange, ...(onOpenChangeComplete && { onOpenChangeComplete }) }, () => {
      const heading = Control.Title(ui, control, { as: "h2", attrs: titled ? { title } : { class: "visually-hidden" } }, title)
      return ui.el("div", host,
        // The mouse press that a tap ends with would move the focus to the page, after it went back to what
        // opened the drawer.
        Control.Backdrop(ui, control, { attrs: { class: sheet ? "backdrop sheet-backdrop" : "backdrop", on: { mousedown: (event: Event) => Effect.sync(() => event.preventDefault()) } } }),
        Control.Viewport(ui, control, { attrs: { class: "drawer-viewport" } },
          Control.Content(ui, control, {
            slotProps: { ...(finalFocus !== undefined && { finalFocus }), ...(initialFocus !== undefined && { initialFocus }) },
            attrs: { class: sheet ? "sheet" : "drawer", ...((look === "wide" || look === "tall") && { "data-size": look }) },
          },
            ...(sheet ? [ui.el("span", { class: "grabber", "aria-hidden": "true" })] : []),
            ...(titled ? [] : [heading]),
            ...content({
              close: (label, own) => Control.Close(ui, control, { attrs: iconAttrs({ icon: "x", label, class: own }) }, ...iconContent(ui, { icon: "x", label })),
              heading,
            }))))
    })
  },
)

/** What a link opened over the page: at the window's side, or on a phone as a sheet from its bottom. */
// ADEPTUS-WORKAROUND: Page.component can't be generic, so what `content` needs is cast away here and put
// back in the return type. The page still has to provide it.
export const Drawer = <N, C>(ui: Page.TemplateUI, props: DrawerProps<N, C>): Page.TemplateRoot<N, C> => Base(ui, keyed(props as DrawerProps<never, never>))
