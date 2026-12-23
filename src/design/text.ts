import type { Page } from "@adeptus/core/web"

/** Words only for a screen reader. With `status` it says them whenever they change. */
export const unseen = (ui: Page.TemplateUI, text: string, status = false) =>
  ui.el("span", { class: "visually-hidden", ...(status && { role: "status" }) }, text)
