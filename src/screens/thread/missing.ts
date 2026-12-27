import { Effect, Option } from "effect"
import { Page, RouterStatus } from "@adeptus/core/web"
import { buttonLink, toolbar } from "../../design"
import type { Pane, TurnReader } from "../../model/turn"
import { decodeDraft, unsavedDrafts } from "../composer/drafts"
import { focusHere } from "../parts/focus"
import { landmark, Landmarks } from "../parts/landmarks"
import { readStored } from "../parts/storage"
import { droppedIn, focused } from "./focus"
import { sideHead } from "./head"
import { turnIn } from "./panes"
import { sideAttrs } from "./side"

interface Notice {
  readonly deleted: boolean
  readonly draft?: string
}

export const noticeFor = (turn: TurnReader, id: string, doc: Document, title: () => Pick<HTMLElement, "focus"> | undefined) =>
  Effect.gen(function* () {
    const deleted = yield* turn.missing(id)
    if (deleted && droppedIn(turn, doc)) title()?.focus()
    focused.delete(turn)
    const saved = Option.getOrUndefined(Option.flatMap(readStored("adeptus-code:draft:" + id), decodeDraft))
    return { deleted, draft: unsavedDrafts.get(id) ?? saved?.text }
  })

const readNotice = Page.ref<HTMLElement, { pane: Pane; id: string; show: (notice: Notice) => Effect.Effect<void> }>()(
  (node, { pane, id, show }) => Effect.gen(function* () {
    const turn = yield* turnIn(pane)
    const landmarks = yield* Landmarks
    yield* show(yield* noticeFor(turn, id, node.ownerDocument, () => landmarks.find(`${pane} title`)))
  }),
)

export const missingContent = (ui: Page.TemplateUI, { deleted, draft }: Notice) =>
  ui.el("div", { class: "conversation" },
    ui.el("p", { role: "status" },
      (deleted ? "This thread was deleted." : "This thread was deleted or the link is incorrect.") +
      (draft ? " Your unsent draft is below." : "")),
    ...(draft ? [ui.el("div", { class: "user-message" }, "Unsent draft\n\n" + draft)] : []),
  )

const MissingNotice = Page.component(
  { state: (): Notice | undefined => undefined },
  ({ pane, id }: { pane: Pane; id: string }, _, ui) =>
    ui.state.value ? missingContent(ui, ui.state.value) :
      ui.el("div", { class: "conversation", ref: readNotice({ pane, id, show: ui.state.set }) },
        ui.el("p", { role: "status" }, ""),
        ui.el("p", {}, "This thread was deleted or the link is incorrect.")),
)

export const missingPane = (ui: Page.TemplateUI, id: string, close?: string) =>
  ui.el(
    "section",
    close === undefined ? { class: "thread", "data-pane": "main", "aria-label": "Thread" } : sideAttrs,
    close === undefined
      ? toolbar(ui, {}, ui.el("h1", { ...focusHere, ref: landmark({ name: "main title" }) }, "Thread not found"))
      : sideHead(ui, { title: "Thread not found", close }),
    MissingNotice(ui, { key: id, pane: close === undefined ? "main" : "side", id }),
  )

/** The page of a thread that couldn't be loaded, at its own address. A link that leads to one stays where it is. */
export const NotLoaded = Page.component({ uses: { router: RouterStatus }, follows: ({ router }) => ({ page: router.page }) }, (_: {}, _services, ui, { page }) =>
  ui.el("section", { class: "thread", "aria-label": "Thread" },
    toolbar(ui, {}, ui.el("h1", focusHere, "Could not load this thread")),
    ui.el("div", { class: "not-loaded" }, buttonLink(ui, { look: "main", href: page.href, text: "Try again" }))))
