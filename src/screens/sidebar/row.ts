import { Match } from "effect"
import { Navigator, Page, RouterStatus } from "@adeptus/core/web"
import { type Need, troubleOf } from "../../model/groups"
import { buttonLink, HoverCard, icon, notMerged } from "../../design"
import type { Pulse, ThreadSummary } from "../../model/threads"
import { threadCard } from "../card/card"
import { holdForDetails } from "../card/details"
import { CopyLink } from "../parts/copy-link"
import { glyph } from "../parts/glyph"
import { stateTile } from "../parts/marks"
import { Room } from "../parts/room"
import { heldWords, whyOf } from "../parts/standing"
import { clockTime } from "../parts/times"
import { titleOf } from "../parts/words"
import { pulseStrip, unwell } from "../pulse/pulse"
import type { RowProps } from "./threads"

/** The end of a row: what the thread is doing, or when it last did something. */
const rowState = (ui: Page.TemplateUI, thread: ThreadSummary, need: Need | undefined, pulse?: Pulse) => {
  if (need) return stateTile(ui, need, true)
  // A helper in trouble isn't done with, also between its turns.
  const strip = pulse && (thread.state === "running" || pulse.health.word === "Waiting" || (thread.state === "done" && unwell.includes(pulse.health.word))) ? pulseStrip(ui, pulse, "row") : []
  if (strip.length) return strip[0]!
  // Its commander sees to it: the mark says what happened, without the tile that calls the person.
  const trouble = troubleOf(thread)
  if (trouble === "held" || trouble === "failed") return ui.el("span", { class: "trouble" }, trouble === "held" ? notMerged(ui, heldWords(thread.worktree)) : icon(ui, "alert", { size: 14, label: "Turn failed" }))
  const words = (text: string) => ui.el("span", { class: "when" }, text)
  if (trouble) return words("Waiting")
  return Match.value(thread).pipe(
    Match.when({ state: "running", worktree: { state: "merging" } }, () => icon(ui, "gitMergeQueue", { size: 14, label: "Checking" })),
    Match.when(({ inLine }) => inLine !== undefined, () => words("Waiting")),
    Match.when({ state: "running", waiting: true }, () => words("Waiting")),
    Match.when({ state: "running" }, () => words("Working")),
    Match.when({ helpers: (count: number | undefined) => count !== undefined && count > 0 }, () => words("Waiting")),
    Match.when({ state: "stopped" }, () => words("Stopped")),
    Match.when({ worktree: { state: "merged", helps: undefined } }, () => ui.el("span", { class: "merged" }, icon(ui, "gitMerge", { size: 14, label: "Merged" }))),
    // A time without its day would read as today's.
    Match.orElse(({ updated }) => words(updated !== undefined && new Date(updated).toDateString() === new Date().toDateString() ? clockTime(updated) : "")),
  )
}

/** A thread's link. Resting on it opens a card with more about the thread. On a phone, holding it does. */
export const ThreadLink = Page.component(
  {
    uses: { status: RouterStatus, room: Room, nav: Navigator },
    follows: ({ status, room }) => ({ page: status.page, room }),
    state: () => ({ open: false, hold: holdForDetails() }),
  },
  ({ held, row, asks, leads, commander, pulse }: RowProps, { nav }, ui, { page, room }) => {
    const { thread, href, beside } = row
    const { open, hold } = ui.state.value
    const show = (open: boolean) => ui.state.set({ open, hold })
    const need = asks?.need
    const resting = !need && (thread.waiting || (thread.state !== "running" && !thread.helpers))
    return HoverCard(ui, {
      id: "card-" + thread.id, class: "thread-card", open, disabled: room === "phone", onOpenChange: show,
      host: { class: "row-link", on: hold(nav.go(row.details)) },
      link: {
        class: "thread-link",
        ref: held,
        href,
        ...(need && { "data-need": need }),
        ...(resting && { "data-resting": "" }),
        ...((need || leads !== "no") && { "data-strong": "" }),
        ...(thread.worktree?.state === "merged" && !need && { "data-merged": "" }),
        ...(page.href.split("?")[0] === href ? { "aria-current": "page" as const } : {}),
      },
      words: [
        glyph(ui, thread),
        ui.el("span", { class: "words" },
          ui.el("span", { class: "title" }, titleOf(thread.title)),
          ...(need ? [ui.el("span", { class: "why" }, whyOf(asks!.from, need))] : [])),
        ...(leads === "open" && !need ? [] : [rowState(ui, thread, need, pulse)])],
      content: [
        ...threadCard(ui, row, commander, pulse, true),
        ui.el("div", { class: "card-actions" },
          ...(beside === undefined ? [] : [buttonLink(ui, { look: "flat", href: beside, icon: "columns", text: "Open beside", attrs: { on: { click: () => show(false) } } })]),
          CopyLink(ui, { id: "copy-" + thread.id, href, place: "card" }))],
    })
  },
)
