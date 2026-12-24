import { Effect, Stream, SubscriptionRef } from "effect"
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

/** On a phone, a finger held on a row opens the thread's details. */
export const holdForDetails = Page.ref<HTMLElement, { readonly href: string }>()((row, { href }, _, signal) => Effect.flatMap(Navigator, (nav) => {
  const phone = matchMedia("(max-width: 760px)")
  let start: PointerEvent | undefined
  let held = false
  // Not in the stream below, which hears of a short touch only after its click.
  row.addEventListener("pointerdown", (event) => {
    held = false
    start = event.pointerType === "touch" && phone.matches ? event : undefined
  }, { signal })
  // The end of the touch would also click: that opens the thread, and takes the focus from its details.
  row.addEventListener("touchend", (event) => {
    if (held) event.preventDefault()
  }, { signal, passive: false })
  // Android's own menu for links, which the same touch opens.
  row.addEventListener("contextmenu", (event) => {
    if (start) event.preventDefault()
  }, { signal })
  const touches = Stream.fromEventListener<PointerEvent>(row, "pointerdown").pipe(Stream.map(() => start !== undefined))
  const ends = Stream.mergeAll([
    Stream.fromEventListener<PointerEvent>(row, "pointermove").pipe(Stream.filter((event) => start !== undefined && Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) > 10)),
    Stream.fromEventListener<PointerEvent>(row, "pointerup"),
    Stream.fromEventListener<PointerEvent>(row, "pointercancel"),
  ], { concurrency: "unbounded" }).pipe(Stream.map(() => false))
  return Stream.merge(touches, ends).pipe(
    Stream.switchMap((down) => (down ? Stream.fromEffect(Effect.sleep("500 millis")) : Stream.empty)),
    Stream.runForEach(() => Effect.suspend(() => {
      held = true
      return nav.go(href)
    })),
  )
}))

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
