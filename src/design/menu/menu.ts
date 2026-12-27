import { Page } from "@adeptus/core/web"
import { Effect } from "effect"
import { buttonClass, buttonContent, iconAttrs, opens, type Look } from "../button/button"
import { icon, type IconName } from "../icons"

// Both menus are native disclosures, so they also work without JavaScript.
// ADEPTUS-WORKAROUND: The Collapsible and RadioGroup of @adeptus/ui don't, so the native elements stay, and
// adeptus-dom/no-raw-control shows them as errors.

/** A choice made with the pointer, Enter and Escape close it. The arrow keys only move the choice. */
const choiceMenu = Page.ref<HTMLDetailsElement>()((menu, _, signal) => Effect.sync(() => {
  const close = () => {
    menu.open = false
    menu.querySelector("summary")?.focus()
  }
  menu.ownerDocument.addEventListener("click", (event) => {
    if (!(event.target instanceof Element) || menu.querySelector("summary")?.contains(event.target)) return
    if (!menu.contains(event.target)) menu.open = false
    else if (event.detail > 0 && event.target.closest("label")) close()
  }, { signal })
  menu.addEventListener("keydown", (event) => {
    if (!menu.open || (event.key !== "Escape" && event.key !== "Enter") || !(event.target instanceof HTMLInputElement || event.key === "Escape")) return
    // The page may use both keys too: Escape to stop what runs, and Enter to send the form.
    event.preventDefault()
    close()
  }, { signal })
  // Pressing a label would move focus to the page, which closes the menu before the click arrives.
  menu.addEventListener("mousedown", (event) => {
    if (event.target instanceof Element && event.target.closest("label")) event.preventDefault()
  }, { signal })
  menu.addEventListener("focusout", (event) => {
    if (event.relatedTarget instanceof Node && !menu.contains(event.relatedTarget)) menu.open = false
  }, { signal })
  menu.addEventListener("toggle", () => {
    if (menu.open) menu.querySelector<HTMLInputElement>("input:checked")?.focus()
  }, { signal })
}))

interface ChoicesProps {
  readonly look: Look
  readonly text?: ReadonlyArray<Page.TemplateNode | string> | undefined
  /** What the button does, when its text doesn't say so. */
  readonly label?: string | undefined
  /** The name of the choices, unless `menuGroup` names them. */
  readonly group?: string | undefined
  /** Runs when it opened or closed, however that came. */
  readonly onToggle?: ((menu: HTMLDetailsElement) => Effect.Effect<void>) | undefined
}

/** A menu of radio buttons, above its button. Fill it with `choice`, in a `menuGroup` when there are
 * several kinds. */
export const choices = (ui: Page.TemplateUI, { look, text, label, group, onToggle }: ChoicesProps, ...items: ReadonlyArray<Page.TemplateNode>) =>
  ui.el("details", { class: "choices", ref: choiceMenu(), ...(onToggle && { on: { toggle: (event: Event) => onToggle(event.currentTarget as HTMLDetailsElement) } }) },
    ui.el("summary", { class: buttonClass({ look }), ...(label !== undefined && { "aria-label": label }) }, ...buttonContent(ui, { text, end: [opens(ui, text === undefined)] })),
    ui.el("div", { class: "menu", ...(group !== undefined && { role: "group", "aria-label": group }) }, ...items))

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

/** A click anywhere closes it, also on what is in it, and so does Escape. */
const dismissActions = Page.ref<HTMLDetailsElement>()((menu, _, signal) => Effect.sync(() => {
  menu.ownerDocument.addEventListener("click", (event) => {
    if (event.target instanceof Element && !menu.querySelector("summary")?.contains(event.target)) menu.open = false
  }, { signal })
  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && menu.open) {
      // The page may use Escape too, to stop what runs.
      event.preventDefault()
      menu.open = false
      menu.querySelector("summary")?.focus()
    }
  }, { signal })
}))

/** An icon that opens a menu below it. Its items are plain links, and buttons without a look (`Press`).
 * The class `danger` marks one that destroys. */
export const actions = <R, C>(ui: Page.TemplateUI, { label, icon: name, size = 16, class: own }: { readonly label: string; readonly icon: IconName; readonly size?: number; readonly class?: string }, ...items: ReadonlyArray<Page.TemplateNode<R, C>>) =>
  ui.el("details", { class: own === undefined ? "actions" : "actions " + own, ref: dismissActions() },
    ui.el("summary", iconAttrs({ icon: name, label }), icon(ui, name, { size, alone: true })),
    ui.el("div", { class: "menu" }, ...items))
