import { Context, Effect, Layer } from "effect"
import { Page } from "@adeptus/core/web"
import { iconLink, tabs } from "../../design"

/** Whether a tab was clicked whose view is still on its way. */
export class TabClick extends Context.Service<TabClick, { waits: boolean }>()("harness/TabClick") {
  static readonly layer = Layer.sync(TabClick, () => ({ waits: false }))
}
/** Gives the tab that was opened the focus of the one that was clicked, which went with its view. */
const takeTabFocus = Page.ref<HTMLElement, { readonly click: TabClick["Service"] }>()((tab, { click }) => Effect.sync(() => {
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
  { uses: { click: TabClick } },
  ({ shown, hrefs, all }: { readonly shown: keyof PartTabs; readonly hrefs: PartTabs; readonly all: boolean }, { click }, ui) =>
    tabs(ui, { label: "Crew view", items: (["now", "history", "changes", "crew"] as const).filter((name) => all || hrefs[name] !== undefined).map((name) => ({
      href: hrefs[name], text: tabNames[name], current: name === shown,
      // The one that shows doesn't go when it is clicked.
      attrs: { key: name, ...(hrefs[name] !== undefined && { "data-router-history": "replace" }), ...(name === shown ? { ref: takeTabFocus({ click }) } : { on: { click: () => Effect.sync(() => { click.waits = true }) } }) },
    })) }),
)

/** Moves focus to the crew's button, which stays when the link that was clicked goes away. */
export const toCrewButton = { click: () => Effect.sync(() => document.querySelector<HTMLElement>(".crew-button")?.focus()) }
export const viewLink = (ui: Page.TemplateUI, href: string) =>
  iconLink(ui, { href, icon: "screenFull", label: "Open the crew view", attrs: { title: "Open the crew view", on: toCrewButton } })
