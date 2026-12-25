import { Page } from "@adeptus/core/web"
import { Field } from "@adeptus/ui/field"
import { Input, Textarea } from "@adeptus/ui/input"
import { keyed } from "../keyed"

interface Asked {
  /** No two fields of a page share it. The control's id is `<id>-control` in a `TextField`. */
  readonly id: string
  /** Its accessible name. It isn't drawn, unless a `TextField` is `titled`: the placeholder or a heading says the same. */
  readonly label: string
  /** `boxed` stands by itself. `flat` lies in a surface that is its edge, such as a message box. */
  readonly look: "boxed" | "flat"
  readonly key?: string | number | undefined
  /** Everything else: `name`, `value`, `placeholder`, `required`, `on`. */
  readonly attrs?: Page.TemplateAttributes<HTMLInputElement> | undefined
}
const inputClass = (look: Asked["look"]) => (look === "boxed" ? "text-input boxed" : "text-input")

const InputBase = Page.component(
  { state: ({ id }: Asked) => ({ control: Input.local({ id }) }) },
  ({ label, look, attrs }: Asked, _services, ui) => {
    const { control } = ui.state.value
    return control.render({}, () => Input.Root(ui, control, { attrs: { "aria-label": label, ...attrs, class: inputClass(look) } }))
  },
)
/** One line of text without a place for an error. */
export const TextInput = (ui: Page.TemplateUI, props: Asked) => InputBase(ui, keyed(props))

interface AskedField extends Omit<Asked, "attrs"> {
  readonly name: string
  /** What is wrong with it, or an empty text. Without it the field has no place for an error. */
  readonly error?: string | undefined
  readonly class?: string | undefined
  readonly attrs?: Page.TemplateAttributes<HTMLInputElement> | undefined
  /** Whether its label stands above it. */
  readonly titled?: boolean | undefined
  /** Several lines, as high as its text. */
  readonly area?: Page.TemplateAttributes<HTMLTextAreaElement> | undefined
}

const FieldBase = Page.component(
  { state: ({ id, name, area }: AskedField) => ({
    field: Field.local({ id, name }),
    line: area ? undefined : Input.local({ id: id + "-line" }),
    lines: area && Textarea.local({ id: id + "-lines", autoResize: true }),
  }) },
  ({ name, label, titled = false, look, error, class: own, attrs, area }: AskedField, _services, ui) => {
    const { field, line, lines } = ui.state.value
    const drawn = inputClass(look)
    // invalid: undefined, not false, so the browser's own "required" message still shows.
    return field.render({ invalid: error ? true : undefined }, () =>
      Field.Root(ui, field, { attrs: { class: own === undefined ? "field" : "field " + own } },
        Field.Label(ui, field, { attrs: { class: titled ? "field-title" : "visually-hidden" } }, label),
        ...(line ? [line.render({}, () => Input.Root(ui, line, { attrs: { name, ...attrs, class: drawn } }))] : []),
        ...(lines ? [lines.render({}, () => Textarea.Root(ui, lines, { attrs: { name, ...area, class: drawn } }))] : []),
        ...(error === undefined ? [] : [Field.Error(ui, field, { slotProps: { value: "issues" } }, error)])))
  },
)
/** A text field with its label and its error. It takes `area` for several lines and `attrs` for one. */
export const TextField = (ui: Page.TemplateUI, props: AskedField) => FieldBase(ui, keyed(props))
