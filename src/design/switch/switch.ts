import type { Page } from "@adeptus/core/web"
import { Press } from "../button/button"

/** On or off, at once. It sends the form around it, so it works without JavaScript, and shows what `on` says. Where there is
 * nothing to send yet, `submit` is false and `attrs` says what a press does.
 * ADEPTUS-WORKAROUND: the Switch of `@adeptus/ui` takes a press for itself, so as a submit button it never sends its form. */
export const Switch = (ui: Page.TemplateUI, { id, key, on, label, submit = true, attrs }: {
  readonly id: string
  readonly key?: string | number | undefined
  readonly on: boolean
  /** What it turns on, since no word in it says so. */
  readonly label: string
  readonly submit?: boolean | undefined
  /** What it posts. The form around it also says to what it changes. */
  readonly attrs?: Page.TemplateAttributes<HTMLButtonElement> | undefined
}) => Press(ui, { id, key, submit, attrs: { ...attrs, role: "switch", class: "switch", "aria-checked": on ? "true" : "false", "aria-label": label }, content: [ui.el("span", {})] })
