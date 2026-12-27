import { Context, Effect, Layer } from "effect"
import { Page } from "@adeptus/core/web"
import { keepAt, type Spot, tabs } from "../../design"
import { type Landmark, Landmarks, LinkAway } from "../parts/landmarks"

/** Whether a tab was clicked whose view is still on its way. */
export class TabClick extends Context.Service<TabClick, { waits: boolean }>()("harness/TabClick") {
  static readonly layer = Layer.sync(TabClick, () => ({ waits: false }))
}
/** Gives the tab that was opened the focus of the one that was clicked, which went with its view. */
const takeTabFocus = Page.ref<HTMLElement, { readonly click: TabClick["Service"]; readonly at: Spot | undefined }>()((tab, { click, at }, _, signal) => Effect.sync(() => {
  if (at) keepAt(at, tab, signal)
  // A phone's page also draws the view that its sheet shows, out of sight.
  if (!tab.checkVisibility()) return
  if (click.waits) tab.focus()
  click.waits = false
}))
/** The tabs of what is beside a commander, with `all` also those that have nothing yet, which are off, and the first two in the crew view of the other layout. One without helpers has
 * neither of those. Each view on the page brings its own. */
export type CrewTabs = Readonly<Record<"now" | "history", string>>
export type PartTabs = { readonly [name in "now" | "history" | "changes" | "crew"]?: string | undefined }
const tabNames = { now: "Now", history: "History", changes: "Changes", crew: "Crew" } as const
export const crewTabs = (ui: Page.TemplateUI, shown: keyof PartTabs, hrefs: PartTabs, all = false) => CrewTabLinks(ui, { shown, hrefs, all })
const CrewTabLinks = Page.component(
  { uses: { click: TabClick, landmarks: Landmarks } },
  ({ shown, hrefs, all }: { readonly shown: keyof PartTabs; readonly hrefs: PartTabs; readonly all: boolean }, { click, landmarks }, ui) =>
    tabs(ui, { label: "Crew view", items: (["now", "history", "changes", "crew"] as const).filter((name) => all || hrefs[name] !== undefined).map((name) => ({
      href: hrefs[name], text: tabNames[name], current: name === shown,
      // The one that shows doesn't go when it is clicked.
      attrs: { key: name, ...(hrefs[name] !== undefined && { "data-router-history": "replace" }), ...(name === shown ? { ref: takeTabFocus({ click, at: all ? landmarks.spot("part tab" satisfies Landmark) : undefined }) } : { on: { click: () => Effect.sync(() => { click.waits = true }) } }) },
    })) }),
)

export const viewLink = (ui: Page.TemplateUI, href: string) =>
  LinkAway(ui, { key: "view", href, to: "crew button", icon: "screenFull", label: "Open the crew view", title: "Open the crew view" })
