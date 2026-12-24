import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import { Button, icon, Press } from "../../design"

/** Copies the address of the page, or of `href` in a thread's card or its sheet of details. */
export const CopyLink = Page.component(
  { state: () => "Copy link" },
  ({ id, href = "", place = "menu" }: { readonly id: string; readonly href?: string; readonly place?: "menu" | "card" | "sheet" }, _services, ui) => {
    const label = ui.state.value
    const copy = () => Effect.tryPromise(() => navigator.clipboard.writeText(new URL(href, location.href).href)).pipe(
      Effect.match({ onSuccess: () => "Copied", onFailure: () => "Copy failed" }),
      Effect.flatMap(ui.state.set),
      Effect.andThen(Effect.sleep("2 seconds")),
      Effect.andThen(ui.state.set("Copy link")),
    )
    // A card stays open while focus is in it, so a mouse press doesn't take the focus there.
    const attrs = { "aria-live": "polite", on: { click: copy, mousedown: (event: Event) => Effect.sync(() => { if (place !== "menu") event.preventDefault() }) } }
    return place === "card" ? Button(ui, { id, look: "flat", icon: "link", text: label, attrs })
      : place === "sheet" ? Press(ui, { id, content: [icon(ui, "link"), label], attrs })
      : Press(ui, { id, content: [label], attrs: { ...attrs, class: "js-only" } })
  },
)
