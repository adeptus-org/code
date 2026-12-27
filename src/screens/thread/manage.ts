import { Effect, Match } from "effect"
import { Form, Navigator, Page, RouterStatus } from "@adeptus/core/web"
import { Button, buttonLink, ConfirmDialog, Dialog, dialogForm, notice, TextField } from "../../design"
import { type Intent, remove, rename } from "../parts/actions"
import { type Landmark, Landmarks } from "../parts/landmarks"
import { closeTo } from "../parts/links"

/** Rename and Delete beside the thread's title, each in a dialog the page's `?manage=` opens. A
 * rename closes its dialog as it is sent: the title changes at once, and a refusal shows beside it. */
export const ThreadActions = Page.component(
  {
    uses: { status: RouterStatus, nav: Navigator, landmarks: Landmarks },
    follows: ({ status }) => ({ renamed: status.form(rename), removed: status.form(remove) }),
  },
  (
    props: {
      readonly title: string
      /** The dialog the URL opens, and the hrefs that open and close it. */
      readonly manage: "rename" | "delete" | undefined
      readonly closed: string
      /** Where its forms are posted. */
      readonly post: string
      readonly rename: Intent<"rename">
      readonly remove: Intent<"remove">
    },
    { nav, landmarks },
    ui,
    { renamed, removed },
  ) => {
    const close = closeTo(nav, props.closed)
    const openChange = (open: boolean) => (open ? Effect.void : close)
    // What held the link has closed, so focus goes back to what opens it: the menu's button, or on a
    // phone the title.
    const menuButton = () => (["thread menu", "details button", "crew button"] satisfies ReadonlyArray<Landmark>)
      .map((name) => landmarks.find(name)).find((button) => button?.checkVisibility())
    // A link, so it also closes the dialog without JavaScript.
    const cancel = () => buttonLink(ui, { href: props.closed, text: "Cancel", attrs: { on: { click: (event) => Effect.suspend(() => {
      event.preventDefault()
      return close
    }) } } })
    // A name above the limit, such as a long first prompt, would start the field refused.
    const prefill = props.title.split("\n")[0]!.trim().slice(0, 120)
    const issues = Form.field(renamed, { name: "title", id: "rename-title" })
    const said =
      Match.value(renamed).pipe(
        Match.tag("Invalid", () => "Not renamed: " + issues.issues.map((issue) => issue.message).join(" ")),
        Match.tag("Refused", ({ error }) => "Not renamed: " + error),
        Match.tag("Failed", ({ message }) => "Not renamed: " + message),
        Match.orElse(() => ""),
      ) || Match.value(removed).pipe(
        Match.tag("Refused", ({ error }) => "Not deleted: " + error),
        Match.tag("Failed", ({ message }) => "Not deleted: " + message),
        Match.orElse(() => ""),
      )
    return ui.el(
      "div",
      { class: "thread-actions" },
      Dialog(ui, { id: "rename-thread", title: "Rename thread", open: props.manage === "rename", onOpenChange: openChange, finalFocus: menuButton, content: [
        dialogForm(ui, { action: props.post, on: { submit: () => close } },
          [TextField(ui, { id: "rename-field", name: "title", label: "Name", look: "boxed", attrs: { value: prefill, required: true, maxlength: 120, autocomplete: "off" } })],
          cancel(), Button(ui, { id: "rename-save", submit: true, look: "main", text: "Save", busy: renamed._tag === "Pending", attrs: props.rename })),
      ] }),
      ConfirmDialog(ui, { id: "delete-thread", title: "Delete this thread?", open: props.manage === "delete", onOpenChange: openChange, finalFocus: menuButton,
        about: "Its turns and their traces are deleted from this machine. A running turn is stopped first. Files the agent changed stay as they are, and a builder's unmerged work stays on its branch.",
        content: [dialogForm(ui, { action: props.post }, [],
          cancel(), Button(ui, { id: "delete-confirm", submit: true, look: "danger", text: removed._tag === "Pending" ? "Deleting…" : "Delete", busy: removed._tag === "Pending", attrs: props.remove }))] }),
      notice(ui, said),
    )
  },
)
