import { Effect } from "effect"
import { Navigator, Page } from "@adeptus/core/web"
import { Drawer, iconLink } from "../../design"
import type { CrewView } from "../../model/threads"
import type { LiveFeed } from "../../model/turn"
import type { Landmarks } from "../parts/landmarks"
import { closeTo, panelHref, withField } from "../parts/links"
import { Room } from "../parts/room"
import { sidePanelHead } from "../parts/side-panel"
import type { WayBack } from "../place/back"
import { CrewHistory } from "./history"
import { CrewPanel } from "./panel"
import { type CrewTabs, crewTabs, TabClick, viewLink } from "./tabs"

/** The crew where its panel has no room beside the page. */
export const CrewDrawer = Page.component(
  {
    uses: { nav: Navigator, room: Room },
    follows: ({ room }) => ({ room }),
  },
  (props: { readonly crew: CrewView; readonly thread: string; readonly split: boolean; readonly shown: boolean; readonly open: string; readonly closed: string; readonly view: keyof CrewTabs | undefined; readonly tabs: CrewTabs; readonly sides: boolean }, { nav }, ui, { room }) => {
    const phone = room === "phone"
    // A phone has no page for the crew view: both of its tabs are in the sheet.
    const open = phone ? props.shown || props.view !== undefined : !props.sides && props.shown && room !== undefined && (room !== "wide" || props.split)
    const tab = props.view ?? "now"
    return Drawer<Landmarks | LiveFeed | Room | TabClick, LiveFeed | WayBack>(ui, {
      id: "crew-drawer", title: "Crew", look: phone ? "tall" : "side", open, initialFocus: phone ? ".sheet .tabs [aria-current]" : undefined, finalFocus: ".crew-button",
      onOpenChange: (next) => (next ? Effect.void : closeTo(nav, props.closed)),
      content: ({ close }) => [
        sidePanelHead(ui, { shown: "crew", ...(phone ? { beside: crewTabs(ui, tab, props.tabs) } : { crew: props.open, changes: panelHref(props.closed, "changes") }) },
          // The title opens this sheet, so the way to the thread's own details is here.
          ...(phone ? [iconLink(ui, { href: withField(props.closed, "details", props.thread), icon: "kebab", label: "Details of this thread", attrs: { "data-router-history": "replace" } })] : [viewLink(ui, props.tabs.now)]),
          close("Close the crew")),
        phone && tab === "history" ? CrewHistory(ui, { key: "history", crew: props.crew }) : CrewPanel(ui, { key: "now", crew: props.crew, shown: props.thread }),
      ],
    })
  },
)
