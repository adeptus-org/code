import type { Page } from "@adeptus/core/web"
import { icon } from "../icons"

interface Disclosure {
  readonly key?: string | undefined
  /** `line` is a quiet line of a text. `row` is a row of a list, as high as a finger needs. */
  readonly look?: "line" | "row" | undefined
  /** Its first line, after the chevron. */
  readonly words: ReadonlyArray<Page.TemplateNode | string>
  /** Whether it starts open. */
  readonly open?: boolean | undefined
  /** A name of the screen's own, for its layout. */
  readonly class?: string | undefined
  /** The same for its first line, when the screen draws that itself. */
  readonly head?: string | undefined
  readonly attrs?: Page.TemplateAttributes<HTMLDetailsElement> | undefined
}

/** Content that opens below a line. It works without JavaScript. */
export const disclosure = <const C extends ReadonlyArray<Page.TemplateNode<unknown, unknown>>>(ui: Page.TemplateUI, { key, look, words, open = false, class: own, head, attrs }: Disclosure, ...content: C) =>
  ui.el("details", { ...attrs, key, class: own === undefined ? "disclosure" : "disclosure " + own, ...(look && { "data-look": look }), ...(open && { open: true }) },
    ui.el("summary", { ...(head !== undefined && { class: head }) }, icon(ui, "chevronRight", { size: 12 }), ...words), ...content)
