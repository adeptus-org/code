import { Page } from "@adeptus/core/web"
import { Switch as Control } from "@adeptus/ui/switch"
import { Effect } from "effect"
import { keyed } from "../keyed"

interface SwitchProps {
  readonly id: string
  readonly key?: string | number | undefined
  readonly on: boolean
  /** What it turns on, since no word in it says so. */
  readonly label: string
  /** What a press does where there is nothing to send yet. Without it, a press sends the form. */
  readonly onChange?: ((on: boolean) => Effect.Effect<void>) | undefined
  /** What it posts. The form around it also says to what it changes. */
  readonly attrs?: Page.TemplateAttributes<HTMLButtonElement> | undefined
}

const Base = Page.component(
  { state: ({ id, on }: SwitchProps) => ({ control: Control.local({ id, checked: on }) }) },
  ({ on, label, onChange, attrs }: SwitchProps, _services, ui) => {
    const { control } = ui.state.value
    // The control takes Enter only as a submit button. A switch should answer to the same keys wherever it is.
    const enter = onChange && { on: { keydown: (event: KeyboardEvent) => event.key === "Enter" && !event.repeat ? onChange(!on) : Effect.void } }
    return control.render({ checked: on, ...(onChange && { onCheckedChange: onChange }) }, () =>
      Control.Root(ui, control, { attrs: { ...attrs, ...enter, type: onChange ? "button" : "submit", class: "switch", "aria-label": label } }, Control.Thumb(ui, control, {})))
  },
)
/** On or off, at once. It sends the form around it, so it works without JavaScript, and shows what `on` says. */
export const Switch = (ui: Page.TemplateUI, props: SwitchProps) => Base(ui, keyed(props))
