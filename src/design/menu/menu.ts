import { Page } from "@adeptus/core/web"
import { Effect } from "effect"
import { buttonClass, buttonContent, iconAttrs, opens, type Look } from "../button/button"
import { held, type Spot } from "../held"
import { icon, type IconName } from "../icons"

// Both menus are native disclosures, so they also work without JavaScript.
// ADEPTUS-WORKAROUND: The Collapsible and RadioGroup of @adeptus/ui don't, so the native elements stay, and
// adeptus-dom/no-raw-control shows them as errors.

/** A press anywhere else closes a menu. */
// ADEPTUS-WORKAROUND: `on` hears only its own element, so a press outside needs a listener on the document.
const closeOutside = Page.ref<HTMLDetailsElement>()((menu, _, signal) => Effect.sync(() => {
  menu.ownerDocument.addEventListener("click", ({ target }) => {
    if (target instanceof Element && !menu.contains(target)) menu.open = false
  }, { signal })
}))
const menuOf = (event: Event) => event.currentTarget as HTMLDetailsElement
const parts = () => ({ parts: held() })

interface ChoicesProps {
  readonly look: Look
  readonly text?: ReadonlyArray<Page.TemplateNode | string> | undefined
  /** What the button does, when its text doesn't say so. */
  readonly label?: string | undefined
  /** The name of the choices, unless `menuGroup` names them. */
  readonly group?: string | undefined
  /** Runs when it opened or closed, however that came. */
  readonly onToggle?: ((menu: HTMLDetailsElement) => Effect.Effect<void>) | undefined
  /** Scrolls to all of it once it is open, where what is below its button can end sooner than the menu does. */
  readonly intoView?: boolean | undefined
}

const Choices = Page.component(
  { state: parts },
  ({ look, text, label, group, onToggle, intoView = false, items }: ChoicesProps & { readonly items: ReadonlyArray<Page.TemplateNode> }, _services, ui) => {
    const { parts } = ui.state.value
    const close = (menu: HTMLDetailsElement) => {
      menu.open = false
      parts.find("button")?.focus()
    }
    return ui.el("details", { class: "choices", ref: closeOutside(), on: {
      // A choice made with the pointer, Enter and Escape close it. The arrow keys only move the choice.
      click: (event) => Effect.sync(() => {
        if (event.detail > 0 && event.target instanceof Element && event.target.closest("label")) close(menuOf(event))
      }),
      keydown: (event) => Effect.sync(() => {
        const menu = menuOf(event)
        if (!menu.open || (event.key !== "Escape" && event.key !== "Enter") || !(event.target instanceof HTMLInputElement || event.key === "Escape")) return
        // The page may use both keys too: Escape to stop what runs, and Enter to send the form.
        event.preventDefault()
        close(menu)
      }),
      // Pressing a label would move focus to the page, which closes the menu before the click arrives.
      mousedown: (event) => Effect.sync(() => {
        if (event.target instanceof Element && event.target.closest("label")) event.preventDefault()
      }),
      focusout: (event) => Effect.sync(() => {
        const menu = menuOf(event)
        if (event.relatedTarget instanceof Node && !menu.contains(event.relatedTarget)) menu.open = false
      }),
      toggle: (event) => Effect.suspend(() => {
        const menu = menuOf(event)
        // ADEPTUS-WORKAROUND: The RadioGroup of @adeptus/ui would know what is chosen, but it needs JavaScript.
        if (menu.open) menu.querySelector<HTMLInputElement>("input:checked")?.focus()
        if (menu.open && intoView) parts.find("menu")?.scrollIntoView({ block: "nearest" })
        return onToggle?.(menu) ?? Effect.void
      }),
    } },
      ui.el("summary", { ref: parts.ref("button"), class: buttonClass({ look }), ...(label !== undefined && { "aria-label": label }) }, ...buttonContent(ui, { text, end: [opens(ui, text === undefined)] })),
      ui.el("div", { ref: parts.ref("menu"), class: "menu", ...(group !== undefined && { role: "group", "aria-label": group }) }, ...items))
  },
)

/** A menu of radio buttons, above its button. Fill it with `choice`, in a `menuGroup` when there are
 * several kinds. */
export const choices = (ui: Page.TemplateUI, props: ChoicesProps, ...items: ReadonlyArray<Page.TemplateNode>) => Choices(ui, { ...props, items })

/** Choices or links of one kind in a menu, under their name. */
export const menuGroup = (ui: Page.TemplateUI, title: string, ...items: ReadonlyArray<Page.TemplateNode>) =>
  ui.el("div", { role: "group", "aria-label": title }, ui.el("div", { class: "menu-title" }, title), ...items)

interface Radio<A extends string> {
  readonly id: string
  readonly name: string
  readonly value: A
  readonly chosen: boolean
  /** The form it goes with, when it isn't the one around it. */
  readonly form?: string | undefined
  readonly onChoose: (value: A) => Effect.Effect<void>
}

/** A radio button that a screen draws itself, as a row or a card. */
export const radio = <A extends string>(ui: Page.TemplateUI, { id, name, value, chosen, form, onChoose, class: own }: Radio<A> & { readonly class?: string }, ...content: ReadonlyArray<Page.TemplateNode | string>) =>
  ui.el("label", { key: value, for: `${id}-${value}`, class: own === undefined ? "choice" : "choice " + own },
    ui.el("input", { type: "radio", id: `${id}-${value}`, name, value, checked: chosen, ...(form && { form }), on: { change: () => onChoose(value) } }),
    ...content)

/** One choice, with a check when it is the chosen one. */
export const choice = <A extends string>(ui: Page.TemplateUI, { label, about, note, fault = false, icon: mark, ...input }: Radio<A> & {
  readonly label: string
  /** A line below the label. */
  readonly about?: string | undefined
  /** A word at its end. */
  readonly note?: string | undefined
  /** Whether that word says that something is wrong with it. */
  readonly fault?: boolean | undefined
  readonly icon?: IconName | Page.TemplateNode | undefined
}) =>
  radio(ui, input,
    ...(mark === undefined ? [] : [typeof mark === "string" ? icon(ui, mark) : mark]),
    ui.el("span", { class: "choice-words" }, label, ...(about ? [ui.el("small", {}, about)] : [])),
    ...(note ? [ui.el("small", { ...(fault && { "data-tone": "fault" }) }, note)] : []),
    icon(ui, "check"))

interface ActionsProps {
  readonly label: string
  readonly icon: IconName
  readonly size?: number
  readonly class?: string
  /** Where else its button is held, for what gives the focus back to it. */
  readonly button?: Spot
}
const Actions = Page.component(
  { state: parts },
  ({ label, icon: name, size = 16, class: own, button: also, items }: ActionsProps & { readonly items: ReadonlyArray<Page.TemplateNode<never, never>> }, _services, ui) => {
    const { parts } = ui.state.value
    const button = () => parts.find("button")
    return ui.el("details", { class: own === undefined ? "actions" : "actions " + own, ref: closeOutside(), on: {
      // A click on what is in it closes it too, and so does Escape.
      click: (event) => Effect.sync(() => {
        if (event.target instanceof Element && !button()?.contains(event.target)) menuOf(event).open = false
      }),
      keydown: (event) => Effect.sync(() => {
        const menu = menuOf(event)
        if (event.key !== "Escape" || !menu.open) return
        // The page may use Escape too, to stop what runs.
        event.preventDefault()
        menu.open = false
        button()?.focus()
      }),
    } },
      ui.el("summary", { ref: parts.ref("button", ...(also ? [also] : [])), ...iconAttrs({ icon: name, label }) }, icon(ui, name, { size, alone: true })),
      ui.el("div", { class: "menu" }, ...items))
  },
)
/** An icon that opens a menu below it. Its items are plain links, and buttons without a look (`Press`).
 * The class `danger` marks one that destroys. */
// ADEPTUS-WORKAROUND: Page.component can't be generic. See ../dialog/dialog.ts.
export const actions = <R, C>(ui: Page.TemplateUI, props: ActionsProps, ...items: ReadonlyArray<Page.TemplateNode<R, C>>): Page.TemplateRoot<R, C> =>
  Actions(ui, { ...props, items: items as ReadonlyArray<Page.TemplateNode<never, never>> })
