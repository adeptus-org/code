import { Page } from "@adeptus/core/web"
import { Button as Control } from "@adeptus/ui/button"
import { icon, type IconName } from "../icons"
import { keyed } from "../keyed"

type Content = Page.TemplateNode | string

// A button's content, wrapped so that its padding follows what sits at each end. See button.css.
const ico = (ui: Page.TemplateUI, mark: IconName | Page.TemplateNode, size = 16, alone = false) => ui.el("span", { class: "ico" }, typeof mark === "string" ? icon(ui, mark, { size, alone }) : mark)
const tx = (ui: Page.TemplateUI, ...content: ReadonlyArray<Content>) => ui.el("span", { class: "tx" }, ...content)

/** `plain` and `main` commit to something, and only one action of a group is `main`. `danger` is a main
 * one that destroys. `stop` ends what runs. `flat` and `text` have no edges: `flat` is small, for a name
 * or a tab, and `text` stands beside a text field or in a line. `chip` is a flat one in a border, as
 * wide as its words. `split` is for the two parts of a `split`. */
export type Look = keyof typeof looks
const looks = {
  plain: "button", main: "button main", danger: "button main danger", stop: "button stop",
  flat: "picker", text: "text-button", chip: "chip", split: "split-part",
} as const

export interface ButtonWords {
  readonly look?: Look | undefined
  /** Fills its row, with its content centered. */
  readonly wide?: boolean | undefined
  /** An icon's name, or a picture of the screen's own, 16px high. */
  readonly icon?: IconName | Page.TemplateNode | undefined
  readonly text?: string | ReadonlyArray<Content> | undefined
  /** What follows the text: a key, a sign or a tile. */
  readonly end?: ReadonlyArray<Page.TemplateNode> | undefined
  /** A name of the screen's own, for its layout or to find the button. */
  readonly class?: string | undefined
}

export const buttonClass = ({ look = "plain", wide = false, class: own }: ButtonWords) => [looks[look], wide && "wide", own].filter(Boolean).join(" ")
export const buttonContent = (ui: Page.TemplateUI, { icon, text, end = [] }: ButtonWords) => [
  ...(icon === undefined ? [] : [ico(ui, icon)]),
  ...(text === undefined ? [] : [tx(ui, ...(typeof text === "string" ? [text] : text))]),
  ...end,
]
/** The chevron at the end of a button that opens a menu. */
export const opens = (ui: Page.TemplateUI, alone = false) => ico(ui, "chevronDown", 12, alone)

interface Pressed {
  /** Not used in the page's HTML, but no two buttons of a page share it. */
  readonly id: string
  readonly submit?: boolean | undefined
  /** It can't be pressed now, and keeps the focus meanwhile. */
  readonly busy?: boolean | undefined
  /** It can't be pressed at all, also without JavaScript. */
  readonly disabled?: boolean | undefined
  readonly key?: string | number | undefined
  /** Everything else: what it posts, `aria-*`, `data-*`, `on`. */
  readonly attrs?: Page.TemplateAttributes<HTMLButtonElement> | undefined
}

const Base = Page.component(
  { state: ({ id, submit = false }: Pressed & { readonly content: ReadonlyArray<Content> }) => ({ control: Control.local({ id, type: submit ? "submit" : "button" }) }) },
  ({ busy = false, disabled = false, attrs = {}, content }: Pressed & { readonly content: ReadonlyArray<Content> }, _services, ui) => {
    const { control } = ui.state.value
    return control.render({ disabled: disabled || busy, focusableWhenDisabled: !disabled }, () => Control.Root(ui, control, { attrs }, ...content))
  },
)
/** A button without a look, for one that a screen draws itself, such as a row that opens. */
export const Press = (ui: Page.TemplateUI, props: Parameters<typeof Base>[1]) => Base(ui, keyed(props))

export const Button = (ui: Page.TemplateUI, { look, wide, icon, text, end, class: own, attrs, ...pressed }: Pressed & ButtonWords) =>
  Press(ui, { ...pressed, attrs: { ...attrs, class: buttonClass({ look, wide, class: own }) }, content: buttonContent(ui, { icon, text, end }) })

interface Linked<C> {
  readonly href: string
  readonly attrs?: Page.TemplateAttributes<HTMLAnchorElement, C> | undefined
}

/** A link that looks like a button. */
export const buttonLink = <C = never>(ui: Page.TemplateUI, { href, attrs, ...words }: Linked<C> & ButtonWords) =>
  ui.el("a", { ...attrs, href, class: buttonClass(words) }, ...buttonContent(ui, words))

export interface IconWords {
  readonly icon: IconName
  /** What it does, since no word beside it says so. */
  readonly label: string
  readonly size?: number | undefined
  readonly class?: string | undefined
  /** What follows the icon where there is room for it. */
  readonly end?: ReadonlyArray<Page.TemplateNode> | undefined
}
export const iconAttrs = ({ label, class: own }: IconWords) => ({ class: own === undefined ? "icon-button" : "icon-button " + own, "aria-label": label })
export const iconContent = (ui: Page.TemplateUI, { icon: name, size = 16, end = [] }: IconWords) => [icon(ui, name, { size, alone: true }), ...end]

/** A button with only an icon. */
export const IconButton = (ui: Page.TemplateUI, { icon, label, size, class: own, end, attrs, ...pressed }: Pressed & IconWords) =>
  Press(ui, { ...pressed, attrs: { ...attrs, ...iconAttrs({ icon, label, class: own }) }, content: iconContent(ui, { icon, label, size, end }) })

export const iconLink = <C = never>(ui: Page.TemplateUI, { href, attrs, ...words }: Linked<C> & IconWords) =>
  ui.el("a", { ...attrs, href, ...iconAttrs(words) }, ...iconContent(ui, words))

/** One action, and a menu at its end that changes what it does. Both are drawn with the look `split`. */
export const split = (ui: Page.TemplateUI, key: string, action: Page.TemplateNode, menu: Page.TemplateNode) =>
  ui.el("span", { key, class: "split" }, action, menu)

/** A key that presses the button. */
export const keycap = (ui: Page.TemplateUI, name: string) => ui.el("span", { class: "key", "aria-hidden": "true" }, name)
/** The key that does the same as a button, in its text or, with `alone`, at its end. A touch screen has
 * no such key, and it needs JavaScript. */
export const hint = (ui: Page.TemplateUI, key: string, alone = false) => ui.el(alone ? "span" : "small", { class: alone ? "ico hint" : "hint", "aria-hidden": "true" }, key)
