import type { Page } from "@adeptus/core/web"
import type { Held } from "../held"

/** Words only for a screen reader. With `status` it says them whenever they change. */
export const unseen = (ui: Page.TemplateUI, text: string, status = false) =>
  ui.el("span", { class: "visually-hidden", ...(status && { role: "status" }) }, text)

/** What became of an action, beside it. It is always on the page and takes no room while it has nothing
 * to say, since a screen reader only tells what changes in a status that was there before. `fault` is
 * the usual one, `note` is for when nothing failed, and `ok` for when it worked. */
export const notice = (
  ui: Page.TemplateUI,
  words: string | ReadonlyArray<Page.TemplateNode | string>,
  { tone = "fault", class: own }: { readonly tone?: "fault" | "note" | "ok"; readonly class?: string } = {},
) => ui.el("p", { class: own === undefined ? "notice" : "notice " + own, role: "status", "data-tone": tone }, ...(typeof words === "string" ? [words] : words))

/** A command or its output, all of it and as typed. It wraps and never scrolls: phones and Macs hide the
 * scrollbar, so nothing would show that there is more. */
export const codeBlock = (ui: Page.TemplateUI, code: string | ReadonlyArray<Page.TemplateNode | string>, { failed = false, ref }: { readonly failed?: boolean; readonly ref?: ReturnType<Held["ref"]> } = {}) =>
  ui.el("pre", { class: "code-block", ...(ref && { ref }), ...(failed && { "data-tone": "fault" }) }, ...(typeof code === "string" ? [code] : code))
