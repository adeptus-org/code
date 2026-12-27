import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import { panelHead, tabs } from "../../design"
import { Landmarks } from "./landmarks"

/** The top of the panel beside a page. A thread without a crew has only its changes, and a sheet shows
 * one panel, so neither has tabs. */
export const sidePanelHead = <N = never>(ui: Page.TemplateUI, { shown, count = "", beside, ...hrefs }: { readonly shown: "crew" | "changes"; readonly count?: string; readonly beside?: Page.TemplateNode<N>; readonly crew?: string; readonly changes?: string }, ...end: ReadonlyArray<Page.TemplateNode<Landmarks>>) =>
  panelHead(ui, hrefs.crew === undefined ? [ui.el("h2", {}, shown === "crew" ? "Crew" : "Changes"), beside ?? ui.el("span", {}, count)]
    : [PanelTabs(ui, { shown, crew: hrefs.crew, changes: hrefs.changes! })], ...end)
const PanelTabs = Page.component(
  { uses: { landmarks: Landmarks } },
  ({ shown, ...hrefs }: { readonly shown: "crew" | "changes"; readonly crew: string; readonly changes: string }, { landmarks }, ui) =>
    tabs(ui, { label: "Panels", items: (["crew", "changes"] as const).map((name) => ({
      href: hrefs[name], text: name === "crew" ? "Crew" : "Changes", current: name === shown, attrs: {
        key: name,
        // The other panel brings its own tabs, so focus moves to its button in the toolbar.
        on: { click: () => Effect.sync(() => landmarks.find(`${name} button`)?.focus()) },
      },
    })) }),
)
