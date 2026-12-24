import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import { icon, Press, spacer } from "../../design"
import { LiveFeed } from "../../model/turn"
import type { FileChange } from "../../model/threads"
import { counted, fileName } from "../parts/files"

/** One changed file, which opens to its diff. A closed one draws no lines, so many files stay fast. */
const ChangedFile = Page.component(
  { state: ({ first }: { readonly first: boolean }) => first },
  ({ id, file, without }: { readonly id: string; readonly first: boolean; readonly file: FileChange; /** Why its lines aren't here. */ readonly without?: "reading" | "failed" | undefined }, _services, ui) => {
    const open = ui.state.value
    return ui.el("li", {},
      Press(ui, {
        id, attrs: { class: "file", title: file.path, "aria-expanded": String(open), "aria-controls": id + "-diff", on: { click: () => ui.state.set(!open) } },
        content: [
          ui.el("span", { class: "file-mark", ...(file.created && { "data-new": "" }) }, icon(ui, file.created ? "fileAdded" : file.deleted ? "fileRemoved" : "fileDiff", { label: file.created ? "New file" : file.deleted ? "Deleted file" : "Changed file" })),
          fileName(ui, file.path), spacer(ui), ...counted(ui, file.added, file.removed),
          icon(ui, open ? "chevronDown" : "chevronRight", { size: 12 })],
      }),
      ui.el("div", { id: id + "-diff", class: "diff", role: "group", "aria-label": "Diff of " + file.path, hidden: !open }, ...(!open ? [] : [
        ...(file.lines.length ? [] : without === "reading" ? [ui.el("p", { class: "js-only" }, "Reading the diff…"), ui.el("p", { class: "no-js-only" }, "The diff of merged work needs JavaScript.")]
          : [ui.el("p", {}, without ? "Could not read the diff. Open the changes again." : "No lines to show.")]),
        ...file.lines.map((line, index) => ui.el("div", { key: index, class: "line", "data-sign": line.sign },
          ui.el("span", { class: "number" }, String(line.line ?? "")),
          ui.el("span", { class: "sign" }, line.sign === "@" || line.sign === " " ? "" : line.sign === "-" ? "−" : line.sign),
          ui.el("span", {}, line.code))),
        ...(file.cut ? [ui.el("p", {}, "The rest is too long to show.")] : []),
      ])))
  },
)

export type PanelPlace = "panel" | "drawer" | "main"
export const fileList = (ui: Page.TemplateUI, at: PanelPlace, files: ReadonlyArray<FileChange>, without?: "reading" | "failed") =>
  ui.el("ul", { class: "files" }, ...files.map((file, index) => ChangedFile(ui, { key: file.path, id: at + "-file-" + file.path.replace(/[^\w-]/g, "_"), first: index === 0, file, without })))

/** Reads the lines of what a helper merged, which don't come with the page. */
const readMerged = Page.ref<HTMLElement, { readonly thread: string; readonly commit: string }>()((_, { thread, commit }) => Effect.flatMap(LiveFeed, ({ readMerged }) => readMerged(thread, commit)))
export const MergedFiles = Page.component(
  { uses: { feed: LiveFeed }, follows: ({ feed }) => ({ merged: feed.merged }) },
  ({ at, thread, commit, files }: { readonly at: PanelPlace; readonly thread: string; readonly commit: string; readonly files: ReadonlyArray<FileChange> }, _services, ui, { merged }) => {
    const read = merged?.thread === thread && merged.commit === commit ? merged : undefined
    return ui.el("div", { ref: readMerged({ thread, commit }) }, fileList(ui, at, read?.files ?? files, read === undefined ? "reading" : read.files ? undefined : "failed"))
  },
)
