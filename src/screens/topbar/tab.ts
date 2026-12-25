import { Effect, Match } from "effect"
import { Page } from "@adeptus/core/web"
import { type Crew, heldReason } from "../../model/groups"
import type { Stands } from "../../model/main"
import { codeBlock, HoverCard, icon, unseen } from "../../design"
import { glyph } from "../parts/glyph"
import { markBeside, stateTile } from "../parts/marks"
import { Room } from "../parts/room"
import { failureOf } from "../parts/standing"
import { parted, titleOf, unbroken } from "../parts/words"
import type { ThreadsProps } from "../sidebar/threads"
import { Tabs } from "./tabs"

export type TabCrew = Crew<ThreadsProps["threads"][number]>
/** What the thread of a tab asks, with the whole command, or what it last said, and its commander's report. */
const tabCard = (ui: Page.TemplateUI, { lead: { thread }, from, need }: TabCrew, report: string, stands: Stands | undefined) => {
  const helper = from.id === thread.id ? undefined : titleOf(from.title)
  const [head, line = "", code] = Match.value(need).pipe(
    Match.withReturnType<readonly [string, string?, string?]>(),
    Match.when("approval", () => [helper ? `Run a command for ${helper}?` : "Run this command?", from.ask?.question, from.ask?.command]),
    Match.when("question", () => {
      const [title, about] = parted(from.ask?.question ?? "")
      return [title, [helper && helper + " asks this.", about].filter(Boolean).join(" ")]
    }),
    Match.when("failed", () => ["Turn failed", failureOf(thread)]),
    Match.when("held", () => {
      const { why, line } = heldReason(thread.worktree?.detail)
      return ["Not merged", why, line]
    }),
    // A report says the same as the last message, for the whole crew.
    Match.orElse(() => [titleOf(thread.title), report ? "" : thread.preview]),
  )
  return [
    // A tab that is short of room cuts its name.
    ...(need ? [ui.el("small", { class: "tab-name" }, titleOf(thread.title))] : []),
    ui.el("div", {}, ui.el("strong", {}, head), ...(stands && !need ? [ui.el("small", { class: "stands" }, stands.words)] : []), ...(line ? [ui.el("p", { ...(!need && { class: "preview" }) }, line)] : [])),
    ...(code ? [codeBlock(ui, need === "approval" ? unbroken(ui, code) : code)] : []),
    ...(report ? [ui.el("small", {}, report)] : []),
  ]
}

/** The tab that the pointer moved on. A tab that scrolls under a resting pointer isn't pointed at. */
let pointed: string | undefined
/** One conversation's tab: its name and state, and a card about it unless it is open. `stop` is whether the
 * Tab key stops at it. Where `stands` is known, its mark takes the icon's place. The strip hears the press on Close, since a
 * component for each of these buttons would make every switch slower. A tab that needs the person has none. */
export const ThreadTab = Page.component(
  { uses: { tabs: Tabs, room: Room }, follows: ({ tabs, room }) => ({ reports: tabs.reports, room }), state: (): "closed" | "waits" | "open" => "closed" },
  ({ crew, words, stands, current, stop, width }: { readonly crew: TabCrew; readonly words: string; readonly stands: Stands | undefined; readonly current: boolean; readonly stop: boolean; readonly width: number | undefined }, { tabs }, ui, { reports, room }) => {
    const { lead: { thread, href }, need, group, helpers } = crew
    const title = titleOf(thread.title)
    const works = group === "working" || [thread, ...helpers.map(({ thread }) => thread)].some(({ state }) => state === "running")
    // Already when the pointer comes, so that the card doesn't grow.
    const read = () => current || helpers.length === 0 ? Effect.void : tabs.readReport(thread.id)
    return ui.el("li", { class: "tab", "data-thread": thread.id, ...(thread.closed && { "data-closed": "" }), ...(!need && { "data-closes": "" }), ...(current ? { "data-open": "" } : need && { "data-state": "need" }), ...(width !== undefined && { style: `flex: none; width: ${width}px; min-width: 0` }), ...(!works && !need && { "data-resting": "" }) },
      HoverCard(ui, {
        id: "tab-card-" + thread.id, class: "tab-card", side: "bottom", open: ui.state.value === "open" && !current, disabled: current || room === "phone",
        onOpenChange: (next, details) => Effect.suspend(() => {
          const meant = pointed === thread.id || document.activeElement?.closest<HTMLElement>(".tab")?.dataset.thread === thread.id
          if (next && !meant) details.cancel()
          return Effect.andThen(ui.state.set(!next ? "closed" : meant ? "open" : "waits"), next ? read() : Effect.void)
        }),
        host: { class: "tab-host" },
        link: { class: "tab-link", href, ...(!stop && { tabindex: "-1" }), ...(current && { "aria-current": "page" as const }), on: {
          pointerenter: () => Effect.suspend(() => { pointed = undefined; return read() }), focus: read,
          // Safari sends one after a scroll too, from a pointer that didn't move.
          pointermove: ({ movementX, movementY }: PointerEvent) => Effect.suspend(() => { if (movementX === 0 && movementY === 0) return Effect.void; pointed = thread.id; return ui.state.value === "waits" ? ui.state.set("open") : Effect.void }),
        } },
        words: [
          stands ? markBeside(ui, stands.mark, 0.94, 16) : glyph(ui, { model: thread.model, state: works ? "running" : "done" }),
          ui.el("span", { class: "title" }, title), ...(stands ? [unseen(ui, ", " + stands.words)] : []),
          // The page of the open one says the state already.
          ...(current ? [] : need ? [stateTile(ui, need, true)] : words ? [ui.el("small", {}, words)] : [])],
        content: tabCard(ui, crew, reports[thread.id] ?? "", stands),
      }),
      ...(need ? [] : [ui.el("button", { type: "button", class: "icon-button tab-close", "aria-label": "Close the tab of " + title, title: "Close tab", ...(!stop && { tabindex: "-1" }) }, icon(ui, "x", { size: 12, alone: true }))]))
  },
)
