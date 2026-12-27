import { Match } from "effect"
import { Form, Page, RouterStatus } from "@adeptus/core/web"
import { Button, disclosure, notice, TextField } from "../../design"
import type { FileChange, Place } from "../../model/threads"
import { commit, type Intent } from "../parts/actions"
import { followFocus } from "../parts/focus"
import { plural } from "../parts/words"
import { sharedWords } from "./changes"
import { fileList, type PanelPlace } from "./files"

export const committed = (commit: string, checkout: Place) => `Committed ${commit} ${checkout.branch === undefined ? "on no branch" : "on " + checkout.branch}.`

/** The Changes panel's footer: a message and a button that commit every uncommitted file of the main
 * checkout. It is drawn in the desktop panel and in the phone drawer, so each gets its own control ids. A
 * refusal or a commit's hash shows below it; a commit clears the message. */
const commitForm = (place: PanelPlace) =>
  Page.component(
    {
      uses: { status: RouterStatus },
      follows: ({ status }) => ({ run: status.form(commit) }),
    },
    (
      props: { readonly intent: Intent<"commit">; readonly checkout: Place; readonly files: number; readonly phone?: boolean | undefined },
      _services,
      ui,
      { run },
    ) => {
      const pending = run._tag === "Pending"
      const issues = Form.field(run, { name: "message", id: `${place}-commit-message` })
      // What a refused post sent, so the server's redraw keeps it; a commit starts empty.
      const typed = run._tag === "Idle" || run._tag === "Succeeded" ? "" : (run.input.message ?? "")
      const said = Match.value(run).pipe(
        Match.tag("Succeeded", ({ result }) => committed(result, props.checkout)),
        Match.tag("Refused", ({ error }) => error.message),
        Match.tag("Failed", ({ message }) => message),
        Match.orElse(() => ""),
      )
      return ui.el(
        "form",
        { method: "post", class: "commit" },
        TextField(ui, { id: `${place}-commit-field`, class: "commit-field", name: "message", label: "Commit message", look: props.phone ? "boxed" : "flat",
          error: issues.issues.map((issue) => issue.message).join(" "), attrs: { value: typed, required: true, autocomplete: "off", placeholder: "Commit message" } }),
        ...(props.phone ? [] : [ui.el("small", { key: "count" }, props.files === 0 ? "Nothing to commit" : (props.files > 1 ? "All " : "") + plural(props.files, "file"))]),
        // Only a clean tree has nothing to commit; the server still says so if another tab got there first.
        Button(ui, {
          id: `${place}-commit`, submit: true, look: props.phone ? "main" : "plain", wide: props.phone, icon: "gitCommit", busy: pending || props.files === 0,
          text: pending ? "Committing…" : !props.phone ? "Commit" : props.files === 0 ? "Nothing to commit" : "Commit " + plural(props.files, "file"),
          attrs: { ref: Form.resetOnSuccess(), ...props.intent },
        }),
        notice(ui, said, { tone: run._tag === "Succeeded" ? "ok" : "fault" }),
      )
    },
  )
export const PanelCommit = commitForm("panel")
export const DrawerCommit = commitForm("drawer")
export const MainCommit = commitForm("main")

/** Below a commander's helpers: the uncommitted files of the main checkout, in one line that opens. A commit
 * takes them away, so what it did shows in their place and has the focus that was in the form. */
export const SharedFiles = Page.component(
  { uses: { status: RouterStatus }, follows: ({ status }) => ({ run: status.form(commit) }), state: () => followFocus() },
  ({ at, files, checkout, intent, phone }: { readonly at: PanelPlace; readonly files: ReadonlyArray<FileChange>; readonly checkout: Place; readonly intent: Intent<"commit">; readonly phone?: boolean | undefined }, _services, ui, { run }) => {
    const Commit = at === "panel" ? PanelCommit : DrawerCommit
    return ui.el("div", { class: "shared", ...ui.state.value.around },
      files.length ? disclosure(ui, { id: at + "-shared", key: "files", look: "row", words: [ui.el("span", {}, sharedWords(files.length, checkout))], open: run._tag !== "Idle" && run._tag !== "Succeeded" },
        fileList(ui, at, files), Commit(ui, { intent, checkout, files: files.length, phone }))
      : run._tag === "Succeeded" ? ui.el("p", { key: "said", ref: ui.state.value.parts.ref(), class: "notice", role: "status", "data-tone": "ok", tabindex: "-1" }, committed(run.result, checkout)) : "")
  },
)
