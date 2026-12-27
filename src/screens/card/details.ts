import { Effect, SubscriptionRef } from "effect"
import { Navigator, Page } from "@adeptus/core/web"
import { Drawer, icon, Press } from "../../design"
import { PickBeside } from "../palette/palette"
import { LiveFeed } from "../../model/turn"
import { CopyLink } from "../parts/copy-link"
import { closeTo } from "../parts/links"
import { Room } from "../parts/room"
import { titleOf } from "../parts/words"
import { newest } from "../pulse/pulse"
import type { ThreadsProps } from "../sidebar/threads"
import { threadCard } from "./card"

/** On a phone, a finger held on a row calls `open`, which shows the thread's details. Make it in a component's `state`, and put
 * what it answers with on the row. */
export const holdForDetails = () => {
  let start: PointerEvent | undefined
  let held = false
  /** The finger that is down now, and where it was put down. */
  let down: PointerEvent | undefined
  const lift = () => { down = undefined }
  return (open: Effect.Effect<void>) => ({
    pointerdown: (event: PointerEvent) => Effect.suspend(() => {
      held = false
      start = down = event.pointerType === "touch" && matchMedia("(max-width: 760px)").matches ? event : undefined
      const row = event.currentTarget as HTMLElement
      return start === undefined ? Effect.void : Effect.delay(Effect.suspend(() => {
        if (down !== event || !row.isConnected) return Effect.void
        held = true
        return open
      }), "500 millis")
    }),
    pointermove: (event: PointerEvent) => { if (down && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > 10) lift() },
    pointerup: lift,
    pointercancel: lift,
    // The end of the touch would also click: that opens the thread, and takes the focus from its details.
    touchend: (event: TouchEvent) => { if (held) event.preventDefault() },
    // Android's own menu for links, which the same touch opens.
    contextmenu: (event: MouseEvent) => { if (start) event.preventDefault() },
  })
}

/** A thread's details, over the list or the thread itself. Only a phone opens it: elsewhere the row's
 * card and the menu beside the title hold the same. */
export const DetailsSheet = Page.component(
  {
    uses: { nav: Navigator, room: Room, pick: PickBeside, feed: LiveFeed },
    follows: ({ room, feed }) => ({ room, live: feed.pulses }),
    // `leaving` is what the sheet shows while it slides away, and `after` what to do once it has.
    state: () => ({ leaving: undefined as DetailsProps["row"], after: Effect.void }),
  },
  ({ row, commander, current, closed }: DetailsProps, { nav, pick }, ui, { room, live }) => {
    const { leaving, after } = ui.state.value
    const shown = row ?? leaving
    const close = (after = Effect.void) => Effect.andThen(ui.state.update((s) => ({ ...s, leaving: row, after })), closeTo(nav, closed))
    const manage = (name: "rename" | "delete") => ({ href: `${shown?.href}?manage=${name}`, "data-router-history": "replace" as const })
    const { thread, href } = shown ?? { thread: undefined, href: "" }
    return Drawer(ui, {
      id: "details", title: "Details of " + titleOf(thread?.title ?? ""), look: "sheet", open: row !== undefined && room === "phone",
      finalFocus: current ? ".details-button, .crew-button" : `.sidebar [href="${href}"]`,
      onOpenChange: (next) => (next ? Effect.void : close()),
      onOpenChangeComplete: (next) => next ? Effect.void : Effect.andThen(ui.state.update((s) => ({ ...s, leaving: undefined, after: Effect.void })), after),
      content: (parts) => shown === undefined || thread === undefined ? [] : [
        parts.close("Close details", "sheet-close"),
        ui.el("div", { class: "sheet-body thread-card" },
          ...threadCard(ui, shown, commander, newest(thread, live)),
          ui.el("div", { class: "sheet-actions" },
            ...(current ? [Press(ui, { id: "details-beside", content: [icon(ui, "columns"), "Open a thread beside"], attrs: { on: { click: () => close(SubscriptionRef.set(pick, true)) } } })] : []),
            CopyLink(ui, { id: "copy-details", href, place: "sheet" }),
            ui.el("a", manage("rename"), icon(ui, "pencil"), "Rename"),
            ui.el("a", { class: "danger", ...manage("delete") }, icon(ui, "trash"), "Delete")))],
    })
  },
)
interface DetailsProps {
  readonly row: ThreadsProps["threads"][number] | undefined
  /** The title of the thread it helps. */
  readonly commander: string | undefined
  /** Whether the page behind is this thread's. */
  readonly current: boolean
  readonly closed: string
}
