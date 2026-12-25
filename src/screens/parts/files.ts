import { Page } from "@adeptus/core/web"
import type { FileChange } from "../../model/threads"
import { plural } from "./words"

const linesOf = (files: ReadonlyArray<FileChange>, key: "added" | "removed") => files.reduce((total, file) => total + file[key], 0)
/** How many lines `files` gained and lost. */
export const changeCount = (ui: Page.TemplateUI, files: ReadonlyArray<FileChange>) => counted(ui, linesOf(files, "added"), linesOf(files, "removed"))
/** How many characters those counts take, signs included. */
export const changeDigits = (files: ReadonlyArray<FileChange>) =>
  [linesOf(files, "added"), linesOf(files, "removed")].reduce((total, lines) => total + (lines ? String(lines).length + 1 : 0), 0)
export const counted = (ui: Page.TemplateUI, added: number, removed: number) => [
  ...(added ? [ui.el("span", { class: "add" }, `+${added}`)] : []),
  ...(removed ? [ui.el("span", { class: "del" }, `−${removed}`)] : []),
]

/** Two helpers can have changed the same file. */
export const fileCount = (files: ReadonlyArray<FileChange>) => (files.length ? plural(new Set(files.map(({ path }) => path)).size, "file") : "")

/** A file's name, then its folder, which gives way first. */
export const fileName = (ui: Page.TemplateUI, path: string) => {
  const at = path.lastIndexOf("/")
  return ui.el("span", { class: "file-name" }, ui.el("span", {}, path.slice(at + 1)), ...(at < 0 ? [] : [ui.el("small", {}, path.slice(0, at))]))
}
