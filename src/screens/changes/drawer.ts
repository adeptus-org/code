import { Effect } from "effect"
import { Navigator, Page, RouterStatus } from "@adeptus/core/web"
import { Drawer } from "../../design"
import type { FileChange } from "../../model/threads"
import type { LiveFeed } from "../../model/turn"
import { fileCount } from "../parts/files"
import type { Landmarks } from "../parts/landmarks"
import { closeTo, panelHref } from "../parts/links"
import { followRoom, Room } from "../parts/room"
import { sidePanelHead } from "../parts/side-panel"
import { type ChangesProps, countedIn } from "./changes"
import { changesPanel } from "./panel"

export const changesLabel = (files: ReadonlyArray<FileChange>) => "Changes" + (files.length ? ", " + fileCount(files) : "")

/** The Changes panel where it has no room beside the page. The URL opens it, as it does the panel. */
export const ChangesDrawer = Page.component(
  {
    uses: { nav: Navigator, status: RouterStatus, room: Room },
    follows: ({ status, room }) => ({ page: status.page, room }),
  },
  (props: ChangesProps & { readonly asked: boolean; readonly crewed: boolean; readonly closed: string; readonly thread: string | undefined; readonly sides: boolean }, { nav }, ui, { page, room }) => {
    const beside = new URLSearchParams(page.href.split("?")[1]).get("with")
    const phone = room === "phone"
    const open = props.asked && room !== undefined && (!props.sides || phone) && (room !== "wide" || (beside !== null && beside !== props.thread))
    return Drawer<Landmarks | LiveFeed | RouterStatus, LiveFeed | Room>(ui, {
      id: "changes-drawer", title: "Changes", look: phone ? "tall" : "side", open, finalFocus: ".changes-button",
      onOpenChange: (next) => (next ? Effect.void : closeTo(nav, props.closed)),
      host: { ref: followRoom(), "data-room": room },
      content: ({ close }) => [
        sidePanelHead(ui, { shown: "changes", count: fileCount(countedIn(props.shown)), changes: panelHref(props.closed, "changes"), ...(props.crewed && !phone && { crew: panelHref(props.closed, "crew") }) },
          close("Close changes")),
        ...changesPanel(ui, "drawer", { ...props, phone }),
      ],
    })
  },
)
