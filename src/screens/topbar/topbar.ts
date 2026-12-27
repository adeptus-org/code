import { Effect, SubscriptionRef } from "effect"
import { Navigator, Page, RouterStatus } from "@adeptus/core/web"
import { isIn, isShown, tabsOf, tabState } from "../../model/groups"
import { standsOf } from "../../model/main"
import { actions, buttonLink, type Held, icon, IconButton, iconLink, Press, spacer, tabs } from "../../design"
import { LiveFeed } from "../../model/turn"
import { start } from "../parts/actions"
import { stateTile } from "../parts/marks"
import { newest } from "../pulse/pulse"
import type { ThreadsProps } from "../sidebar/threads"
import { bring, edgeButton, partOf, showTab, threadOf } from "./edges"
import { type TabCrew, ThreadTab } from "./tab"
import { reopen, Tabs, watchEdges } from "./tabs"

/** The arrow keys, Home and End go from tab to tab, so that the Tab key needs one press to pass them all. */
const stepTabs = (parts: Held) => (event: KeyboardEvent) => Effect.sync(() => {
  const tab = event.target as HTMLElement
  if ((event.key === "Delete" || event.key === "Backspace") && tab.matches(".tab-link")) {
    event.preventDefault()
    partOf(parts, "close", threadOf(tab))?.click()
    return
  }
  const links = parts.all("link")
  const at = links.indexOf(event.target as HTMLElement)
  if (at < 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: links.length - 1 }[event.key]
  if (to === undefined) return
  event.preventDefault()
  // `focusin` scrolls it clear of the edges.
  links[to]?.focus({ preventScroll: true })
})

/** The tab of the main branch, before those of the threads, and how many conversations aren't on it. Until git has said
 * it, the place of that count is kept free, so that no other tab moves. */
const mainTab = (ui: Page.TemplateUI, { href, name, count, read, current }: MainTab, stop: boolean, width: number | undefined, parts: Held) =>
  ui.el("li", { key: "main", ref: parts.ref("tab"), class: "tab tab-main", "data-thread": "main", ...(current && { "data-open": "" }), ...(width !== undefined && { style: `width: ${width}px` }) },
    ui.el("a", { class: "tab-link", ref: parts.ref("link"), href, ...(!stop && { tabindex: "-1" }), ...(current && { "aria-current": "page" as const }) }, icon(ui, "gitBranch"), ui.el("span", { class: "title" }, name),
      ...(count ? [ui.el("small", { ...(!read && { "data-unread": "", "aria-hidden": "true" }) }, `${count} not on it`)] : [])))
interface MainTab {
  readonly href: string
  readonly name: string
  readonly count: number
  /** Whether git has said enough to count. */
  readonly read: boolean
  readonly current: boolean
}

/** The top of the window in the layout without a sidebar: a tab for the main branch and one for each conversation, and on a narrow window
 * which of the two parts shows. `fresh` while New thread is open, which then has the last tab. */
export const TopBar = Page.component(
  { uses: { feed: LiveFeed, tabs: Tabs, nav: Navigator, router: RouterStatus }, follows: ({ feed, tabs, router }, { fresh }: { readonly fresh: boolean }) => ({ live: feed.pulses, edges: tabs.edges, held: tabs.held, kept: tabs.kept, shut: tabs.shut, started: router.form(start), going: fresh ? router.navigation : tabs.still }), state: showTab },
  ({ threads, newHref, plans, parts, shown, main, ...props }: Pick<ThreadsProps, "threads" | "newHref"> & {
    /** The page that connects the plans, and whether it is open. */
    readonly plans: { readonly href: string; readonly current: boolean }
    /** Only once a conversation has a branch of its own. */
    readonly main: MainTab | undefined
    readonly open: string | undefined
    readonly fresh: boolean
    readonly parts: { readonly left: string; readonly right: string; readonly crew: boolean } | undefined
    readonly shown: "left" | "right"
  }, { tabs: { parts: strips, measure, held: hold, kept: keep, hide, close }, nav }, ui, { live, edges, held, kept, shut, started, going }) => {
    const every = tabsOf(threads)
    // The thread that New thread just started has its tab a moment before its page shows. New thread's becomes it at once,
    // but only on the way there: the start is still known when New thread opens again.
    const begun = props.fresh && started._tag === "Succeeded" && going._tag === "Pending" && going.href.includes(started.result) && every.some(({ lead }) => lead.thread.id === started.result) ? started.result : undefined
    const [open, fresh] = begun === undefined ? [props.open, props.fresh] : [begun, false]
    const crews = every.filter((crew) => !shut.includes(crew.lead.thread.id) && isShown(crew, isIn(crew, open)))
    const ids = [...(main ? ["main"] : []), ...crews.map(({ lead }) => lead.thread.id)]
    const own = crews.find((crew) => isIn(crew, open))
    const at = fresh ? "new" : main?.current ? "main" : own?.lead.thread.id
    const standings = new Map(crews.flatMap((crew) => { const stands = standsOf(crew, main?.name ?? "main"); return stands ? [[crew.lead.thread.id, stands] as const] : [] }))
    const over = crews.filter(({ lead, need }) => need === undefined && standings.get(lead.thread.id)?.mark === "done").map(({ lead }) => lead.thread.id)
    const asks = own?.need !== undefined && own.need !== "held"
    const last = crews.at(-1)?.lead
    // The Tab key stops at one tab: the one with the focus, or else the open one, or else the newest.
    const stop = [held, at].find((id) => id !== undefined && (ids.includes(id) || (fresh && id === "new"))) ?? last?.thread.id ?? ids[0]
    /** Closes New thread. The newest conversation shows, and takes the focus of a button that was pressed with a key.
     * Under a mouse the other tabs stay where they are. A finger never leaves the bar, so it keeps nothing. */
    const leave = (event: MouseEvent) => Effect.suspend(() => {
      const keyed = document.activeElement?.matches(".tab-close:focus-visible")
      const strip = (event.currentTarget as HTMLElement).closest<HTMLElement>(".tab-strip")!
      return Effect.andThen(keepWidths(event, strip.scrollLeft > 0 ? strip.lastElementChild!.getBoundingClientRect().width : 0),
        Effect.andThen(nav.go(last!.href), !keyed ? Effect.void : Effect.andThen(Effect.yieldNow, focusTab(last!.thread.id))))
    })
    /** Under a mouse no tab moves until it leaves the bar: each keeps its width, and a closed one its place. */
    const keepWidths = (event: MouseEvent, room = 0) =>
      event.detail === 0 || !matchMedia("(hover: hover)").matches || ("pointerType" in event && event.pointerType === "touch") ? Effect.void
        : SubscriptionRef.update(keep, (was) => ({
          widths: { ...was?.widths, ...Object.fromEntries(strips.all("tab").flatMap((tab) => tab.dataset.thread === undefined ? [] : [[tab.dataset.thread, tab.getBoundingClientRect().width]])) },
          room: room || (was?.room ?? 0),
        }))
    const focusTab = (id: string) => Effect.sync(() => partOf(strips, "link", id)?.focus({ preventScroll: true }))
    /** Closes the tabs of `closing`. If the open one is among them, the next one opens, or else the one before. With the
     * keyboard, the focus goes there too. */
    const shutTabs = (event: MouseEvent, closing: ReadonlyArray<string>, to: "closed" | "over") => Effect.suspend(() => {
      if (closing.length === 0) return Effect.void
      const from = crews.findIndex(({ lead }) => lead.thread.id === (at !== undefined && closing.includes(at) ? at : closing[0]))
      const stays = ({ lead }: TabCrew) => !closing.includes(lead.thread.id)
      const next = (crews.slice(from).find(stays) ?? crews.slice(0, from).findLast(stays))?.lead
      const goes = next ? { id: next.thread.id, href: next.href } : main ? { id: "main", href: main.href } : { id: "new", href: newHref }
      const leaves = at !== undefined && closing.includes(at)
      const focus = event.detail === 0 && to === "closed" ? focusTab(goes.id) : Effect.void
      // First the focus, which would be lost with the tab.
      return Effect.andThen(keepWidths(event), Effect.andThen(focus, leaves
        // The tab doesn't wait for the next page to load. The server hears of it only after that: a tab that it has closed
        // while its page still shows would come back.
        ? Effect.andThen(hide(closing), Effect.andThen(Effect.ensuring(nav.go(goes.href), close(closing, to)), Effect.andThen(Effect.yieldNow, focus)))
        : close(closing, to)))
    })
    const tabFor = (crew: TabCrew) => {
      const { id } = crew.lead.thread
      const stands = standings.get(id)
      // A mark says how one stands that nobody works on. Before it is known, no word stands in its place, which would go again.
      const { words } = crew.lead.thread.conversation && crew.group !== "working" ? { words: "" } : tabState(crew, (thread) => newest(thread, live)?.health.word)
      return ThreadTab(ui, { key: id, crew, words, stands, current: crew === own, stop: id === stop, width: kept?.widths[id] })
    }
    const place = (width: number | undefined, id: string) => width === undefined ? [] : [ui.el("li", { key: "gap " + id, class: "tab-gap", "aria-hidden": "true", style: `width: ${width}px` })]
    return ui.el("header", { class: "bar-top", ref: reopen({ open: own?.lead.thread.id ?? "" }), on: { pointerleave: () => SubscriptionRef.set(keep, undefined) } },
      ui.el("nav", { "aria-label": "Threads", ...(edges && { "data-measured": "" }), ...(edges?.left.more && { "data-before": edges.left.needs ? "needs" : "more" }), ...(edges?.right.more && { "data-after": edges.right.needs ? "needs" : "more" }),
        ref: watchEdges({ tabs: ids.join(".") + (fresh ? ".new" : ""), needs: crews.map((crew) => crew === own ? "open" : crew.need ?? "").join(".") }) },
        ...(edges?.left.needs ? [edgeButton(ui, "left", edges.left, strips)] : []),
        ui.el("ul", { class: "tab-strip", key: "strip", ...(kept?.room && !fresh && { style: `--kept: ${kept.room}px` }), ref: ui.state.value.ref({ open: at ?? "", parts: strips }), on: {
          click: (event: MouseEvent) => Effect.suspend(() => {
            const tab = (event.target as Element).closest(".tab-close")?.closest<HTMLElement>(".tab")
            return tab?.dataset.thread === undefined ? Effect.void : shutTabs(event, [tab.dataset.thread], "closed")
          }),
          scroll: ({ currentTarget }: Event) => Effect.suspend(() => {
            ui.state.value.scrolled(currentTarget as HTMLElement)
            return measure(currentTarget as HTMLElement)
          }),
          keydown: stepTabs(strips),
          focusout: () => SubscriptionRef.set(hold, undefined),
          // Once the browser has scrolled to what has the focus, which can leave it under an edge.
          focusin: ({ currentTarget, target }: Event) => Effect.andThen(
            SubscriptionRef.set(hold, (target as Element).closest<HTMLElement>(".tab")?.dataset.thread ?? "new"),
            Effect.callback<void>((resume) => {
              const strip = currentTarget as HTMLElement
              requestAnimationFrame(() => {
                const active = strip.ownerDocument.activeElement
                if (strip.contains(active) && active?.matches(":focus-visible")) bring(strip, active.closest(".tab"))
                resume(Effect.void)
              })
            })),
        } },
          ...(main ? [mainTab(ui, main, stop === "main", kept?.widths.main, strips)] : []),
          ...every.flatMap((crew): ReadonlyArray<ReturnType<typeof tabFor> | Page.TemplateNode> => crews.includes(crew) ? [tabFor(crew)] : place(kept?.widths[crew.lead.thread.id], crew.lead.thread.id)),
          ...(fresh ? [ui.el("li", { key: "new", ref: strips.ref("tab"), class: "tab tab-fresh", "data-open": "" },
            ui.el("a", { class: "tab-link", ref: strips.ref("link"), href: newHref, "aria-current": "page", ...(stop !== "new" && { tabindex: "-1" }) }, icon(ui, "pencil"), ui.el("span", { class: "title" }, "New conversation")),
            ...(last ? [IconButton(ui, { id: "tab-close-new", class: "tab-close", icon: "x", size: 12, label: "Close the tab of New conversation", attrs: { ref: strips.ref("close"), title: "Close tab", on: { click: leave } } })] : []))] : [])),
        ...(edges?.right.needs ? [edgeButton(ui, "right", edges.right, strips)] : [])),
      iconLink(ui, { class: "tab-new", href: newHref, icon: "plus", label: "New conversation", attrs: { title: "New conversation" } }),
      ...(main ? [actions(ui, { id: "tab-menu", class: "tab-menu", label: "More for the tabs", icon: "chevronDown", size: 12 },
        Press(ui, { id: "close-over", content: ["Close the ones that are over"], disabled: over.length === 0, attrs: { on: { click: (event: MouseEvent) => shutTabs(event, over, "over") } } }))] : []),
      spacer(ui),
      ...(parts ? [tabs(ui, { label: "Shown part", class: "part-switch", items: [
        { href: parts.left, text: parts.crew ? "Commander" : "Thread", current: shown === "left", end: asks && shown === "right" ? [stateTile(ui, own!.need!, true)] : [] },
        { href: parts.right, text: parts.crew ? "Crew" : "Changes", current: shown === "right" },
      ] })] : []),
      buttonLink(ui, { look: "flat", class: "plans-link", href: plans.href, text: "Plans", attrs: { "aria-label": "Connect your plans", title: "Connect your plans", ...(plans.current && { "aria-current": "page" as const }) } }))
  },
)
