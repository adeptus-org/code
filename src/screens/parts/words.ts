import { Page } from "@adeptus/core/web"

/** `text`, with its advice to connect a plan as a link to that page. */
export const linked = (ui: Page.TemplateUI, text: string) => {
  const [before, ...after] = text.split("Connect your plans")
  return after.length === 0 ? [text] : [before!, ui.el("a", { class: "connect-link", href: "/connect" }, "Connect your plans"), after.join("Connect your plans")]
}

export const titleOf = (prompt: string) => {
  const line = prompt.split("\n")[0]!.trim()
  return line.length > 80 ? line.slice(0, 79) + "…" : line
}

/** A command whose words stay whole where they fit on a line. Left alone, a line can end inside
 * `--access`, which then reads as something else. */
export const unbroken = (ui: Page.TemplateUI, command: string) =>
  command.split(/(\s+)/).map((part) => part.trim() === "" ? part : ui.el("span", { class: "whole" }, part))

export const plural = (count: number, one: string) => `${count} ${count === 1 ? one : one + "s"}`

/** The first sentence of `text`, and the rest. An agent writes a question and its reasons as one text. */
export const parted = (text: string): readonly [string, string] => {
  const [first = ""] = text.trim().match(/^[^\n]*?[.?!](?=\s)|^[^\n]*/) ?? []
  return [first, text.trim().slice(first.length).trim()]
}
