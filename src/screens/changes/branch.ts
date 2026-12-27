import { Effect } from "effect"
import { Page, RouterStatus } from "@adeptus/core/web"
import { againText, canCheckAgain, changedBy, checksAgain, distance, mergeWords, queues } from "../../model/main"
import { Button, type Held, icon, notice, Press, unseen } from "../../design"
import { type Conversation, merge } from "../../model/threads"
import type { Intent } from "../parts/actions"
import { counted } from "../parts/files"
import { refusalOf } from "../parts/forms"
import { titleOf } from "../parts/words"
import type { ShownChanges } from "./changes"
import type { PanelPlace } from "./files"

/** The diff that a press on a file opens below the list can be out of sight. */
const showDiff = Page.ref<HTMLElement, { readonly path: string; readonly asked: boolean }>()((diff, { asked }) => Effect.sync(() => {
  if (asked) diff.scrollIntoView({ block: "nearest" })
}))

/** How a merge of `thread` goes, from the form that asks for it, which all conversations share, and what the server says.
 * `pressed` is the conversation as it was drawn when that was sent: until the page has a newer one, it still goes on,
 * also when another one was pressed since. */
export const mergeRun = (run: { readonly _tag: string; readonly input?: { readonly thread?: string | undefined } }, thread: string, conversation: Conversation, pressed: Conversation | undefined) => {
  const { state, refused } = conversation
  const own = run.input?.thread === thread
  const busy = state === "merging" || (own && run._tag === "Pending") || (pressed === conversation && (!own || run._tag === "Succeeded"))
  const doing = !busy ? undefined : queues(conversation) ? "Waiting" : state === "held" || checksAgain(conversation) ? "Checking" : "Merging"
  return { busy, doing, said: busy ? "" : (own && refusalOf(run)) || (refused ?? "") }
}

/** Asks the server to merge the conversation into the main branch, and says what became of it. */
export const MergeForm = Page.component(
  { uses: { status: RouterStatus }, follows: ({ status }) => ({ run: status.form(merge) }), state: () => undefined as Conversation | undefined },
  ({ id, thread, conversation, pressed, intent, text, again = false, words, label, held }: { /** What `mergeRun` asks for, when another form of the row sent it. */ readonly pressed?: Conversation | undefined; readonly id: string; readonly thread: string; readonly conversation: Conversation; readonly intent: Intent<"merge">; readonly text: string; /** Whether it takes one that was held back. */ readonly again?: boolean; readonly words?: string; /** Its name, where the text alone says too little. */ readonly label?: string; /** Holds its button. */ readonly held?: ReturnType<Held["ref"]> }, _services, ui, { run }) => {
    const { state, head } = conversation
    const { busy, doing, said } = mergeRun(run, thread, conversation, pressed ?? ui.state.value)
    return ui.el("form", { method: "post", class: "merge", on: { submit: () => ui.state.set(conversation) } },
      ui.el("input", { type: "hidden", name: "thread", value: thread }), ui.el("input", { type: "hidden", name: "head", value: head ?? "" }),
      // Off, it can still be focused, which tells why.
      Button(ui, { id, submit: true, text: doing ?? text, busy: busy || (state !== "ready" && !again) || head === undefined, attrs: { ...intent, ...(held && { ref: held }), ...(words !== undefined && { "aria-describedby": id + "-why" }), ...(label !== undefined && !busy && { "aria-label": label }) } }),
      ...(words === undefined ? [] : [ui.el("p", { id: id + "-why", class: "merge-why" }, words)]),
      // A list has its own place for that.
      ...(words === undefined ? [] : [notice(ui, said)]))
  },
)

/** All that a conversation changed, on its branch and not committed yet, against the main branch. One file at a
 * time shows its diff, below the list. */
export const BranchChanges = Page.component(
  { state: () => undefined as string | undefined },
  ({ at, intent, shown: { thread, conversation, files, by, helpers, unread } }: { readonly at: PanelPlace; readonly shown: Extract<ShownChanges, { readonly of: "conversation" }>; readonly intent: Intent<"merge"> }, _services, ui) => {
    const main = conversation.target ?? "main"
    const chosen = ui.state.value
    const file = files.find(({ path }) => path === chosen) ?? files[0]
    const namesOf = (path: string) => (by[path] ?? []).map(({ title }) => titleOf(title))
    const byOf = (path: string) => {
      const names = namesOf(path)
      return names.length === 0 ? [] : [ui.el("small", { class: "by", title: names.join(", ") }, changedBy(names))]
    }
    const left = conversation.left.map((id) => titleOf(helpers.find((helper) => helper.id === id)?.title ?? "a deleted helper"))
    const again = !unread && canCheckAgain(thread, helpers)
    return ui.el("div", { class: "branch-changes" },
      ui.el("div", { class: "branch-head" }, icon(ui, "gitBranch"), ui.el("span", { class: "branch-name", title: conversation.branch }, conversation.branch), ui.el("span", { class: "distance" }, distance(conversation, main))),
      MergeForm(ui, { id: at + "-merge", thread: thread.id, conversation, intent, again, text: again ? againText(conversation) : "Merge into " + main, words: unread ? "Reading its changes…" : mergeWords(conversation, main, { files: files.length, crewed: helpers.length > 0, left, again }) }),
      ...(file === undefined ? [] : [
        ui.el("ul", { class: "files", "aria-label": "Changed files" }, ...files.map(({ path, added, removed, created, deleted }) => ui.el("li", { key: path }, Press(ui, {
          id: at + "-branch-file-" + path.replace(/[^\w-]/g, "_"),
          attrs: { class: "file branch-file", title: path + (created ? ", new" : deleted ? ", deleted" : ""), "aria-pressed": String(path === file.path), on: { click: () => ui.state.set(path) } },
          content: [ui.el("span", { class: "path" }, path), ...byOf(path), ui.el("span", { class: "counts" }, ...counted(ui, added, removed), ...(created || deleted ? [unseen(ui, created ? "New file" : "Deleted file")] : []))],
        })))),
        ui.el("section", { class: "file-diff", "aria-label": "Diff of " + file.path, ref: showDiff({ path: file.path, asked: chosen === file.path }) },
          ui.el("header", {}, ui.el("span", { class: "path", title: file.path }, file.path), ...byOf(file.path), ui.el("span", { class: "counts" }, ...counted(ui, file.added, file.removed))),
          ui.el("div", { class: "lines" },
            ...file.lines.map(({ sign, code }, index) => ui.el("div", { key: index, class: "line", "data-sign": sign }, ui.el("span", { class: "sign" }, sign === "@" || sign === " " ? "" : sign === "-" ? "−" : sign), ui.el("span", {}, code))),
            ...(file.lines.length ? [] : [ui.el("p", {}, "No lines to show.")]), ...(file.cut ? [ui.el("p", {}, "The rest is too long to show.")] : []))),
      ]))
  },
)
