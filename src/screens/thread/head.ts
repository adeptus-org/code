import { SubscriptionRef } from "effect"
import { Page } from "@adeptus/core/web"
import { tabsOf, took } from "../../model/groups"
import { standsOf } from "../../model/main"
import { actions, buttonLink, icon, IconButton, Press, toolbar } from "../../design"
import { PickBeside } from "../palette/palette"
import { type Pane, type ReadThread, Turn } from "../../model/turn"
import { branchIn, type CrewView, type OpenThread, type Place, type ThreadSummary } from "../../model/threads"
import { glyph } from "../parts/glyph"
import { landmark, type Landmark, Landmarks } from "../parts/landmarks"
import { threadHref } from "../parts/links"
import { markBeside } from "../parts/marks"
import { standing } from "../parts/standing"
import { plural, titleOf } from "../parts/words"
import { stateOf } from "./panes"

/** Opens the search to pick a second thread. */
export const OpenBeside = Page.component(
  { uses: { pick: PickBeside } },
  // `words` for a menu.
  ({ words = false }: { readonly words?: boolean }, { pick }, ui) => {
    const on = { click: () => SubscriptionRef.set(pick, true) }
    return words ? Press(ui, { id: "open-beside", content: ["Open a thread beside"], attrs: { class: "js-only", on } })
      : IconButton(ui, { id: "open-beside", class: "js-only", icon: "columns", label: "Open a thread beside", attrs: { title: "Open a thread beside", on } })
  },
)

/** How the thread stands, under its title on a phone. */
export const HeadLine = Page.component(
  { uses: { turn: Turn }, follows: ({ turn }, { thread }: { readonly thread: ReadThread; readonly crew: CrewView | null }) => {
    const { prompt, status, elapsed } = turn.of(thread.log)
    return { prompt, status, elapsed }
  } },
  ({ thread, crew }: { readonly thread: ReadThread; readonly crew: CrewView | null }, _services, ui, { prompt, status, elapsed }) => {
    const leads = crew?.lead.id === thread.id
    const state = prompt === "" || thread.worktree?.state === "merging" ? thread.state : stateOf(status)
    const { words } = standing({ ...thread, state })
    // As the message box counts them: those that still work or wait. Once nobody does, all that there were.
    const counted = thread.helpers || (state === "running" ? 0 : crew?.helpers.length ?? 0)
    return ui.el("p", { class: "head-line" },
      crew && !leads ? "Helping " + titleOf(crew.lead.title)
        : (words === "Finished" && prompt && status._tag === "Done" ? `Finished in ${took(elapsed)}` : words) + (crew && counted ? ", " + plural(counted, "helper") : ""))
  },
)

/** Where a thread works: the branch, and whose checkout that is. */
export const placeLine = (ui: Page.TemplateUI, { place, shares }: { readonly place: Place; readonly shares?: string | undefined }) =>
  ui.el("p", { class: "place", title: place.path }, icon(ui, "gitBranch", { size: 12, label: "Branch" }), ui.el("span", { class: "branch" }, branchIn(place)), ui.el("span", {}, !place.own ? "Main checkout" : shares === undefined ? "Own worktree" : "The conversation's worktree"))

/** Beside the title of a conversation: that it can be merged, or that nothing of it is left to merge. */
export const titleMark = (ui: Page.TemplateUI, thread: OpenThread, crew: CrewView | null) => {
  if (thread.conversation === undefined) return []
  const [own] = tabsOf([thread, ...(crew?.helpers ?? [])].map((thread) => ({ thread })))
  const stands = own && standsOf(own, thread.conversation.target ?? "main")
  return stands?.mark === "done" || stands?.mark === "waits" ? [ui.el("span", { class: "title-mark" }, markBeside(ui, stands.mark, 0.94, 16), ui.el("span", { title: stands.words }, stands.words))] : []
}

/** What can be done with the thread of a pane. */
// ADEPTUS-WORKAROUND: Page.component can't be generic. See ../../design/dialog/dialog.ts.
export const paneActions = <R, C>(ui: Page.TemplateUI, pane: Pane, ...items: ReadonlyArray<Page.TemplateNode<R, C>>): Page.TemplateRoot<R | Landmarks, C> =>
  PaneActions(ui, { pane, items: items as ReadonlyArray<Page.TemplateNode> })
const PaneActions = Page.component({ uses: { landmarks: Landmarks } }, ({ pane, items }: { readonly pane: Pane; readonly items: ReadonlyArray<Page.TemplateNode> }, { landmarks }, ui) =>
  actions(ui, { id: pane + "-menu", icon: "kebab", ...(pane === "main" ? { label: "Thread actions", attrs: { ref: landmarks.ref("thread menu" satisfies Landmark) } } : { label: "Beside actions" }) }, ...items))

/** The commander of a helper, before the helper's title. */
export const leadLink = (ui: Page.TemplateUI, lead: ThreadSummary, href: string) => [
  buttonLink(ui, { look: "flat", class: "lead-link", href, icon: glyph(ui, lead), text: titleOf(lead.title), attrs: { "aria-label": "Commander: " + titleOf(lead.title) } }),
  icon(ui, "chevronRight", { size: 12 }),
]

export const sideHead = (
  ui: Page.TemplateUI,
  props: { readonly title: string; readonly shares?: string | undefined; readonly place?: Place; readonly lead?: ReadonlyArray<Page.TemplateNode>; readonly close: string; readonly open?: string; readonly swap?: string },
) =>
  toolbar(ui, {},
    ui.el("div", { class: "thread-title" },
      ...(props.lead ?? []),
      ui.el("h2", { tabindex: "-1", ref: landmark({ name: "side title" }) }, props.title),
      paneActions(ui, "side",
        ...(props.swap === undefined ? [] : [ui.el("a", { href: props.swap }, "Swap sides")]),
        ...(props.open === undefined ? [] : [ui.el("a", { href: props.open }, "Open full")]),
        ui.el("a", { href: props.close, "aria-label": "Close the thread beside" }, "Close"),
      )),
    ...(props.place ? [placeLine(ui, { place: props.place, shares: props.shares })] : []),
  )

/** A helper's title opens a list of the others that its commander started. */
export const HelperSwitch = (ui: Page.TemplateUI, pane: Pane, { helpers }: CrewView, shown: string) =>
  actions(ui, { id: pane + "-helpers", class: "helper-switch", label: "Switch to another helper", icon: "chevronDown", size: 12 }, ...helpers.map((helper) =>
    ui.el("a", { key: helper.id, href: threadHref(helper.id), ...(helper.id === shown && { "aria-current": "page" as const }) }, glyph(ui, helper, true), ui.el("span", { class: "title" }, titleOf(helper.title)))))
