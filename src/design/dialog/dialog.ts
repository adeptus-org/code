import { Page } from "@adeptus/core/web"
import { AlertDialog } from "@adeptus/ui/alert-dialog"
import { Dialog as Control } from "@adeptus/ui/dialog"
import { iconAttrs, iconContent, type IconWords } from "../button/button"
import { keyed } from "../keyed"

type Snapshot = Parameters<ReturnType<typeof Control.local>["render"]>[0]
type FinalFocus = string | (() => HTMLElement | null | undefined)

interface DialogProps<N, C> {
  readonly id: string
  readonly key?: string | number | undefined
  readonly title: string
  /** For a dialog whose first field says what it is. A screen reader still hears the title. */
  readonly hideTitle?: boolean | undefined
  readonly open: boolean
  readonly onOpenChange: Snapshot["onOpenChange"]
  /** After it has gone, or shows all of itself. */
  readonly onOpenChangeComplete?: Snapshot["onOpenChangeComplete"]
  /** What takes the focus when it closes, unless that is the button that opened it. */
  readonly finalFocus?: FinalFocus | undefined
  /** A button that opens it, and the keys that do. A dialog that the address opens has none. */
  readonly trigger?: (IconWords & { readonly shortcut: string; readonly title: string }) | undefined
  /** Names of the screen's own, for the frame and for what holds the button. */
  readonly class?: string | undefined
  readonly host?: string | undefined
  readonly content: ReadonlyArray<Page.TemplateNode<N, C>>
}

const Base = Page.component(
  { state: ({ id }: DialogProps<never, never>) => ({ control: Control.local({ id }) }) },
  ({ title, hideTitle = false, open, onOpenChange, onOpenChangeComplete, finalFocus, trigger, class: own, host, content }: DialogProps<never, never>, _services, ui) => {
    const { control } = ui.state.value
    return control.render({ open, onOpenChange, ...(onOpenChangeComplete && { onOpenChangeComplete }) }, () => ui.el("div", host === undefined ? {} : { class: host },
      ...(trigger ? [Control.Trigger(ui, control, { slotProps: { shortcut: trigger.shortcut }, attrs: { ...iconAttrs(trigger), title: trigger.title } }, ...iconContent(ui, trigger))] : []),
      Control.Backdrop(ui, control, { attrs: { class: "backdrop" } }),
      Control.Content(ui, control, { ...(finalFocus !== undefined && { slotProps: { finalFocus } }), attrs: { class: own === undefined ? "dialog" : "dialog " + own } },
        Control.Title(ui, control, hideTitle ? { attrs: { class: "visually-hidden" } } : {}, title),
        ...content)))
  },
)

/** A box in the middle of the page, over a dimmed page. */
// ADEPTUS-WORKAROUND: Page.component can't be generic, so what `content` needs is cast away here and put
// back in the return type. The page still has to provide it.
export const Dialog = <N, C>(ui: Page.TemplateUI, props: DialogProps<N, C>): Page.TemplateRoot<N, C> => Base(ui, keyed(props as DialogProps<never, never>))

const ConfirmBase = Page.component(
  { state: ({ id }: ConfirmProps) => ({ control: AlertDialog.local({ id }) }) },
  ({ title, about, open, onOpenChange, finalFocus, content }: ConfirmProps, _services, ui) => {
    const { control } = ui.state.value
    return control.render({ open, onOpenChange }, () => ui.el("div", {},
      AlertDialog.Backdrop(ui, control, { attrs: { class: "backdrop" } }),
      AlertDialog.Content(ui, control, { slotProps: { finalFocus }, attrs: { class: "dialog" } },
        AlertDialog.Title(ui, control, {}, title),
        AlertDialog.Description(ui, control, { attrs: { class: "dialog-about" } }, about),
        ...content)))
  },
)
/** A dialog that asks before something is destroyed. A click beside it doesn't close it. */
export const ConfirmDialog = (ui: Page.TemplateUI, props: ConfirmProps) => ConfirmBase(ui, keyed(props))

interface ConfirmProps {
  readonly id: string
  readonly key?: string | number | undefined
  readonly title: string
  /** What is lost, and what stays. */
  readonly about: string
  readonly open: boolean
  readonly onOpenChange: Parameters<ReturnType<typeof AlertDialog.local>["render"]>[0]["onOpenChange"]
  readonly finalFocus: FinalFocus
  readonly content: ReadonlyArray<Page.TemplateNode>
}

/** The form of a dialog: its fields, then its buttons at the end of a row. */
export const dialogForm = (ui: Page.TemplateUI, attrs: Page.TemplateAttributes<HTMLFormElement>, fields: ReadonlyArray<Page.TemplateNode>, ...buttons: ReadonlyArray<Page.TemplateNode>) =>
  ui.el("form", { method: "post", ...attrs, class: "dialog-form" }, ...fields, ui.el("div", { class: "dialog-buttons" }, ...buttons))

/** Whether no menu, card or dialog is open that a key would be meant for. */
// ADEPTUS-WORKAROUND: @adeptus/ui doesn't tell which of its layers are open, so this searches the page.
export const nothingOpen = (doc: Document) =>
  Array.from(doc.querySelectorAll("details[open] > .menu, .hover-card, .tooltip, [role='dialog'], [role='alertdialog']")).every((element) => element.getClientRects().length === 0 || element.closest("[inert]"))
