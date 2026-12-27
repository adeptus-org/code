import { Page } from "@adeptus/core/web"
import { Popover as Control } from "@adeptus/ui/popover"
import { RadioGroup } from "@adeptus/ui/radio"
import { Effect } from "effect"
import { buttonClass, buttonContent, iconAttrs, iconContent, type IconWords, opens, type Look } from "../button/button"
import { icon, type IconName } from "../icons"
import { keyed } from "../keyed"

type Content = Page.TemplateNode | string

interface Named {
  /** Only once on the page, and the same on the server and in the browser. */
  readonly id: string
  readonly key?: string | number | undefined
}

interface MenuProps extends Named {
  readonly class: string
  readonly button: Page.TemplateAttributes<HTMLButtonElement>
  readonly words: ReadonlyArray<Content>
  /** The selector of what gets the focus once it opens. With `none`, its button keeps it. */
  readonly start: string
  /** Whether a click or a key in it closes it. */
  readonly closes: (event: MouseEvent | KeyboardEvent) => boolean
  readonly onClosed?: Effect.Effect<void> | undefined
  readonly intoView?: boolean | undefined
}

/** A button, and what opens beside it. Its styles say where. */
const Menu = Page.component(
  { state: ({ id }: MenuProps) => ({ control: Control.local({ id }), open: false }) },
  ({ class: own, button, words, start, closes, onClosed = Effect.void, intoView = false, items }: MenuProps & { readonly items: ReadonlyArray<Page.TemplateNode> }, _services, ui) => {
    const { control, open } = ui.state.value
    const turn = (open: boolean) => ui.state.update((s) => ({ ...s, open }))
    const hear = (event: MouseEvent | KeyboardEvent) => closes(event) ? turn(false) : Effect.void
    return control.render({ open, onOpenChange: turn, onOpenChangeComplete: (open) => open ? Effect.void : onClosed }, () =>
      ui.el("div", { class: own, "data-open": open, "data-closed": !open },
        // Safari's Tab key passes over a button without a `tabindex`.
        Control.Trigger(ui, control, { attrs: { tabindex: "0", ...button, on: {
          // ADEPTUS-WORKAROUND: While the focus is on this button, the popover hears Escape only on the document. A form
          // around it has closed by then.
          keydown: (event) => Effect.suspend(() => {
            if (!open || event.key !== "Escape") return Effect.void
            event.preventDefault()
            return turn(false)
          }),
        } } }, ...words),
        // It stays in the page while it is closed: a form sends what is chosen in it, and one of its own is still there
        // when the press that closes the menu sends it.
        Control.Content(ui, control, { slotProps: { keepMounted: true, inline: true, initialFocus: start }, attrs: { class: "menu", on: {
          click: hear,
          keydown: hear,
          // ADEPTUS-WORKAROUND: The popover gives the focus to what is chosen without scrolling to it.
          focusin: ({ target, relatedTarget, currentTarget }) => Effect.sync(() => {
            const menu = currentTarget as HTMLElement
            if (relatedTarget instanceof Node && menu.contains(relatedTarget)) return
            if (target instanceof Element) {
              // Only the menu, and only up or down: `scrollIntoView` also slides what is around it sideways.
              const [box, at, top] = [menu.getBoundingClientRect(), target.getBoundingClientRect(), menu.clientTop]
              menu.scrollTop += Math.min(at.top - box.top - top, Math.max(0, at.bottom - box.top - top - menu.clientHeight))
            }
            if (intoView) menu.scrollIntoView({ block: "nearest" })
          }),
        } } }, ...items)))
  },
)

interface ChoicesProps extends Named {
  readonly look: Look
  readonly text?: ReadonlyArray<Content> | undefined
  /** What the button does, when its text doesn't say so. */
  readonly label?: string | undefined
  /** Runs once it has closed, however that came. */
  readonly onClosed?: Effect.Effect<void> | undefined
  /** Scrolls to all of it once it is open, where what is below its button can end sooner than the menu does. */
  readonly intoView?: boolean | undefined
}

/** A choice made with the pointer and Enter close the menu. The arrow keys and Space only move the choice. */
const chooses = (event: MouseEvent | KeyboardEvent) => event.target instanceof Element && event.target.closest("[role='radio']") !== null
  && (event instanceof KeyboardEvent ? event.key === "Enter" : event.detail > 0)

/** A menu of choices, above its button. Fill it with a `choiceGroup` for each thing to choose. It needs JavaScript to open.
 * Without it, a form still sends what is chosen in it, and a button with a `text` still says so. */
export const choices = (ui: Page.TemplateUI, { look, text, label, ...props }: ChoicesProps, ...items: ReadonlyArray<Page.TemplateNode>) =>
  Menu(ui, {
    ...keyed(props), class: text === undefined ? "choices js-only" : "choices", items, closes: chooses, start: "[role='radio'][aria-checked='true']",
    button: { class: buttonClass({ look }), ...(label !== undefined && { "aria-label": label }) }, words: buttonContent(ui, { text, end: [opens(ui, text === undefined)] }),
  })

const menuTitle = (ui: Page.TemplateUI, title: string) => ui.el("div", { class: "menu-title" }, title)
/** Choices or links of one kind in a menu, under their name. */
export const menuGroup = (ui: Page.TemplateUI, title: string, ...items: ReadonlyArray<Page.TemplateNode>) =>
  ui.el("div", { role: "group", "aria-label": title }, menuTitle(ui, title), ...items)

interface ChoiceGroupProps<A extends string> extends Named {
  /** What its form sends the chosen one as. */
  readonly name: string
  /** That form, when it isn't the one around it. */
  readonly form?: string | undefined
  /** What the choice is about, for a screen reader. */
  readonly label: string
  /** Whether that stands above them too, as the title of a `menuGroup` does. */
  readonly titled?: boolean | undefined
  /** The value of the chosen one. With one that none of them has, none is chosen. */
  readonly chosen: A
  readonly onChoose: (value: A) => Effect.Effect<void>
  /** A name of the screen's own, for its layout. */
  readonly class?: string | undefined
}
interface ChoiceWords<A extends string> {
  readonly value: A
  readonly label: string
  /** A line below the label. */
  readonly about?: string | undefined
  /** A word at its end. */
  readonly note?: string | undefined
  /** Whether that word says that something is wrong with it. */
  readonly fault?: boolean | undefined
  readonly icon?: IconName | Page.TemplateNode | undefined
}
/** Draws the choices of one group. */
interface Choosing<A extends string> {
  /** One of them, with a check when it is the chosen one. */
  readonly choice: (words: ChoiceWords<A>) => Page.TemplateNode
  /** One that the screen draws itself, as a row or a card. */
  readonly radio: (value: A, ...content: ReadonlyArray<Content>) => Page.TemplateNode
}

const Group = Page.component(
  { state: ({ id }: ChoiceGroupProps<string>) => ({ control: RadioGroup.local({ id }) }) },
  ({ id, name, form, label, titled = false, chosen, onChoose, class: own, draw }: ChoiceGroupProps<string> & { readonly draw: (drawing: Choosing<string>) => ReadonlyArray<Page.TemplateNode> }, _services, ui) => {
    const { control } = ui.state.value
    const values: Array<string> = []
    const radio: Choosing<string>["radio"] = (value, ...content) => {
      values.push(value)
      return RadioGroup.Root(ui, control, { slotProps: { value }, attrs: { key: value, id: `${id}-${value}`, class: "choice", on: {
        // In a menu, Enter closes the menu. Elsewhere it sends the form, as in any radio button. An Effect would run only
        // after the control has done that.
        keydown: (event) => {
          if (event.key === "Enter" && (event.currentTarget as Element).closest(".menu")) event.preventDefault()
        },
      } } }, ...content)
    }
    const choice: Choosing<string>["choice"] = ({ value, label, about, note, fault = false, icon: mark }) => radio(value,
      ...(mark === undefined ? [] : [typeof mark === "string" ? icon(ui, mark) : mark]),
      ui.el("span", { class: "choice-words" }, label, ...(about ? [ui.el("small", {}, about)] : [])),
      ...(note ? [ui.el("small", { ...(fault && { "data-tone": "fault" }) }, note)] : []),
      icon(ui, "check"))
    return control.render({ name, form, value: chosen, onValueChange: (value) => value === null ? Effect.void : onChoose(value) }, () =>
      RadioGroup.Group(ui, control, { attrs: { "aria-label": label, ...(own !== undefined && { class: own }) } },
        ...(titled ? [menuTitle(ui, label)] : []), ...draw({ choice, radio }), ...values.map((value) => RadioGroup.Input(ui, control, { slotProps: { value }, attrs: { key: "sent " + value } }))))
  },
)

/** Choices of which one is taken, in a menu or in the page. `draw` draws each of them once, with what stands around them, such
 * as the titles of a `menuGroup`. The form around it sends the chosen one, also without JavaScript, which it needs to
 * choose another. */
// ADEPTUS-WORKAROUND: Page.component can't be generic. See ../dialog/dialog.ts.
export const choiceGroup = <A extends string>(ui: Page.TemplateUI, props: ChoiceGroupProps<A>, draw: (drawing: Choosing<A>) => ReadonlyArray<Page.TemplateNode>) =>
  Group(ui, { ...keyed(props as unknown as ChoiceGroupProps<string>), draw: draw as unknown as (drawing: Choosing<string>) => ReadonlyArray<Page.TemplateNode> })

interface ActionsProps extends Named, Pick<IconWords, "icon" | "label" | "size" | "class"> {
  /** What else its button has, such as a ref. What is pressed in the menu gives the focus back to this button. So what follows
   * the focus finds here what the menu is about. */
  readonly attrs?: Page.TemplateAttributes<HTMLButtonElement> & { readonly on?: undefined }
}

/** An icon that opens a menu below it, which needs JavaScript. Its items are plain links, and buttons without a look
 * (`Press`). A click on one closes it. The class `danger` marks one that destroys. */
// ADEPTUS-WORKAROUND: Page.component can't be generic. See ../dialog/dialog.ts.
export const actions = <R, C>(ui: Page.TemplateUI, { icon, label, size, class: own, attrs, ...props }: ActionsProps, ...items: ReadonlyArray<Page.TemplateNode<R, C>>): Page.TemplateRoot<R, C> =>
  Menu(ui, {
    ...keyed(props), class: own === undefined ? "actions js-only" : "actions js-only " + own, items: items as ReadonlyArray<Page.TemplateNode>, closes: ({ type }) => type === "click", start: "none",
    button: { ...attrs, ...iconAttrs({ icon, label }) }, words: iconContent(ui, { icon, label, size }),
  })
