import { Effect, Layer, Option, Stream } from "effect"
import { Route } from "@adeptus/core"
import { App, Navigator, Page, RouterStatus } from "@adeptus/core/web"
import { groupsOf } from "../../model/groups"
import { mainView } from "../../model/main"
import { buttonLink, icon, toolbar } from "../../design"
import { Palette, PickBeside } from "../palette/palette"
import { LiveFeed } from "../../model/turn"
import { branchIn, closeTabs, merge, putAway, type Versions, Workspace } from "../../model/threads"
import { Dictation, tellPlan } from "../voice/voice"
import { DetailsSheet } from "../card/details"
import { changesOf, type ChangesProps, countedIn } from "../changes/changes"
import { ChangesDrawer, changesLabel } from "../changes/drawer"
import { changesPanel } from "../changes/panel"
import { connectPage } from "../connect/connect"
import { connectWords } from "../connect/plans"
import { crewTabs, type PartTabs, TabClick } from "../crew/tabs"
import { inboxPage } from "../inbox/inbox"
import { mainPage } from "../main/main"
import { newThread } from "../new-thread/new-thread"
import { commit } from "../parts/actions"
import { changeCount, changeDigits, fileCount } from "../parts/files"
import { landmark, Landmarks, LinkAway } from "../parts/landmarks"
import { panelHref, shellSearch } from "../parts/links"
import { ReopenPair } from "../parts/pair"
import { Room } from "../parts/room"
import { sidePanelHead } from "../parts/side-panel"
import { titleOf } from "../parts/words"
import { noticeReturn, WayBack } from "../place/back"
import { Brand, Crews, ThreadList } from "../sidebar/sidebar"
import { everyThread, type ThreadsProps } from "../sidebar/threads"
import { RightPart } from "../thread/side"
import { threadPage } from "../thread/thread"
import { Tabs } from "../topbar/tabs"
import { TopBar } from "../topbar/topbar"

/** Reads which crews this browser opened or closed. The server can't know, so it draws them all as
 * they open by themselves. */
const rememberCrews = Page.ref<HTMLElement>()((_, __, signal) => Effect.andThen(noticeReturn(signal), Effect.flatMap(Crews, ({ remember }) => remember)))

// Starts the layout's change feed once the shell is in the browser.
const followServer = Page.ref<HTMLElement, Versions>()((_, versions) =>
  Effect.flatMap(Effect.all([LiveFeed, RouterStatus]), ([feed, { refresh }]) => feed.watch(versions, refresh)))

/** Fits the app to the part of the screen left over by the browser's bars and the phone's keyboard,
 * so the composer stays at its bottom and the page behind it has nothing to scroll. */
const fitScreen = Page.ref<HTMLElement>()((element, _, signal) => Effect.sync(() => {
  const screen = window.visualViewport
  if (!screen) return
  let width = 0
  const fit = () => {
    if (screen.scale > 1.01) return
    const turned = screen.width !== width
    width = screen.width
    const { style } = element.ownerDocument.documentElement
    // On a phone held sideways the keyboard leaves less room than the headers and the composer
    // need. The app keeps its full height there, and the browser scrolls to the text being typed.
    if (screen.height < 260) {
      style.removeProperty("--screen")
      // Turning the phone with the keyboard open doesn't make it scroll, so do that here. Only on
      // a turn: Safari also sends resizes during a scroll, and would pull back a reader who moves away.
      if (turned) requestAnimationFrame(() => element.ownerDocument.activeElement?.scrollIntoView({ block: "nearest" }))
      return
    }
    style.setProperty("--screen", screen.height + "px")
    // iOS scrolls the page to show a focused field, which now fits without that.
    window.scrollTo(0, 0)
  }
  // ADEPTUS-WORKAROUND: `on` can't hear `visualViewport`.
  screen.addEventListener("resize", fit, { signal })
  screen.addEventListener("scroll", fit, { signal })
  fit()
}))

/** Says in the address that the changes show, where a helper without its commander has nothing else beside it. So
 * they stay, with the message written there, when it starts a helper. */
const stayOnChanges = Page.ref<HTMLElement, { readonly href: string }>()((_, { href }) => Effect.flatMap(Navigator, (nav) => {
  // A narrow window shows them once it is wider.
  const wide = matchMedia("(min-width: 1200px)")
  return Stream.fromEventListener(wide, "change").pipe(
    Stream.map(() => wide.matches),
    Stream.prepend([wide.matches]),
    Stream.filter((matches) => matches),
    Stream.runForEach(() => nav.go(href + location.hash, { history: "replace" })),
  )
}))

/** The shell from design/harness.pen: threads on the left, the thread, and its changes. */
export const shell = App.layout({
  path: "/",
  query: () => Route.query(Workspace, {}),
  search: shellSearch,
  head: (page) => ({
    // ADEPTUS-WORKAROUND: The first control in a page puts a style sheet before all others, and the browser then lays out all
    // of the page again. It takes the place of what has its id, so with this one it comes last, which costs nothing.
    meta: [{ id: "ui-sdk-hidden", name: "ui-sdk-hidden", content: "The controls put their style here" }],
    // The tabs' width follows their names, so another font would move them after the first paint.
    ...(page._tag === "Ready" && page.data.layout === "sides" && {
      links: ["Regular", "Medium"].map((weight) => ({ rel: "preload", as: "font", type: "font/woff2", crossorigin: "anonymous", href: `/fonts/allo/Allo-${weight}.woff2` })),
    }),
  }),
  provides: Layer.mergeAll(LiveFeed.layer, Crews.layer, PickBeside.layer, Room.layer, Tabs.layer, Dictation.layer, WayBack.layer, TabClick.layer, RightPart.layer, Landmarks.layer),
  // The Changes panel is part of the shell, so its commit form is the shell's, whichever page shows.
  actions: { commit, merge, putAway, closeTabs },
  pages: [newThread, connectPage, inboxPage, mainPage, threadPage],
  view: (page, ui) => {
    const every = everyThread(page.data)
    const threads: ThreadsProps = {
      project: page.data.project,
      branch: branchIn(page.data.checkout),
      layout: page.data.layout,
      newHref: page.href(newThread, { search: { new: "1" } }),
      threads: every.map((thread) => ({
        thread,
        href: page.href(threadPage, { id: thread.id }),
        details: page.hrefSelf({ search: { details: thread.id } }),
        ...Option.match(Option.fromUndefinedOr(page.data.builders.find((builder) => builder.thread === thread.id)), {
          onNone: () => ({}),
          onSome: ({ files }) => ({ files }),
        }),
        // On a thread page, every other thread can open beside it.
        ...Option.match(Page.paramsOf(page.under, threadPage), {
          onNone: () => ({}),
          onSome: ({ id }) => (id === thread.id ? {} : { beside: page.href(threadPage, { id }, { search: { with: thread.id } }) }),
        }),
      })),
    }
    // Changes follows the open thread.
    const open = Option.getOrUndefined(Page.paramsOf(page.under, threadPage))?.id
    const sides = page.data.layout === "sides"
    // Without a conversation that has a branch of its own, nothing leads there.
    const main = every.some(({ conversation }) => conversation) ? { href: page.href(mainPage), name: page.data.main?.name ?? "main" } : undefined
    // Counted as the headline of its page does.
    const above = main && sides ? mainView({ threads: every, builders: page.data.builders, main: main.name, now: Date.now() }) : undefined
    // Without a sidebar, the thread on the right is the one whose changes the right part shows.
    const side = sides ? page.url.searchParams.get("with") ?? undefined : undefined
    const of = side ?? open
    const changes: ChangesProps = { shown: changesOf(of, { ...page.data, threads: every }), shared: page.data.files, checkout: page.data.checkout, intent: page.intent("commit"), merge: page.intent("merge") }
    const files = countedIn(changes.shown)
    const counts = changeCount(ui, files)
    const asked = page.search.panel === "changes"
    const closed = page.hrefSelf({ search: {} })
    // A helper whose commander was deleted has no crew.
    const commander = every.find(({ id }) => id === open)?.parent
    const detailed = threads.threads.find(({ thread }) => thread.id === page.search.details)
    const waiting = groupsOf(threads.threads).find(({ name }) => name === "needs")?.crews.length ?? 0
    const crewed = every.some(({ id, parent }) => (parent !== undefined && parent === open) || (id === commander))
    const fresh = page.url.pathname === "/"
    const works = open !== undefined || fresh
    // Each thread that a person started can have one, and so has the tab for it.
    const leads = every.some(({ id, parent }) => id === open && parent === undefined)
    // A helper whose commander was deleted has nothing else for the right part.
    const shown = asked || (sides && open !== undefined && !crewed && !leads && side === undefined)
    const tabAt = (panel: keyof PartTabs) => page.hrefSelf({ search: { panel } })
    const partTabs: PartTabs = { now: tabAt("now"), ...(crewed && { history: tabAt("history") }), changes: tabAt("changes"), crew: tabAt("crew") }
    const sideTitle = every.find(({ id }) => id === side)?.title
    const right = page.search.panel !== "thread" && (page.search.panel !== undefined || side !== undefined)
    // One that was just deleted isn't, while the page goes on to a new thread.
    const listed = every.some(({ id }) => id === open)
    // What is open on the right stays in the address, so the way back leads to it.
    const left = open === undefined ? page.href(newThread, { search: { new: "1" } })
      : side === undefined ? closed : page.hrefSelf({ search: { panel: "thread" } })
    return ui.el(
      "div",
      // The page's toolbar leaves room for the button, whose counts are in a font of one width.
      { class: "app", "data-layout": page.data.layout, ...(sides && works && { "data-part": right ? "right" : "left" }), style: `--counts: ${counts.length}; --digits: ${changeDigits(files)}`, ref: followServer(page.data.versions) },
      Palette(ui, { ...threads, paths: page.data.paths, main }),
      ui.el("span", { hidden: true, ref: tellPlan({ state: page.data.plans.codex }) }),
      ...(sides ? [
        TopBar(ui, { main: main && above && { ...main, count: above.waiting.length + above.going.length, read: page.data.main?.read === true, current: page.url.pathname === main.href }, threads: threads.threads, newHref: threads.newHref, plans: { href: page.href(connectPage), current: page.url.pathname === "/connect" }, open, fresh, shown: right ? "right" : "left", parts: works ? { left, right: side !== undefined ? closed : tabAt(fresh ? "crew" : crewed || leads ? "now" : "changes"), crew: fresh || crewed || leads } : undefined }),
      ] : []),
      ui.el("nav", { class: "sidebar", "aria-label": "Threads", ref: rememberCrews() }, Brand(ui, threads),
        ThreadList(ui, { ...threads, threads: threads.threads.slice(0, page.data.threads.length) }, ui.el("div", { class: "home-links" },
          buttonLink(ui, { href: page.href(connectPage), text: connectWords(page.data.plans)[0] ?? "Plans" }),
          // It reads the last pair when it is drawn, so each visit draws it anew.
          ...(open === undefined ? [ReopenPair(ui, {})] : []))),
        ui.el("a", { class: "dock start-thread", href: threads.newHref }, icon(ui, "plus", { size: 18 }), "Start a thread")),
      // A phone shows the threads or one of them, and this goes back to the threads.
      ui.el("div", { class: "topbar", ref: fitScreen() },
        ui.el("a", { class: "back", href: page.href(newThread), "aria-label": "All threads" + (waiting ? `, ${waiting} ${waiting === 1 ? "needs" : "need"} you` : "") },
          icon(ui, "chevronLeft", { size: 22 }), ...(waiting ? [ui.el("span", {}, String(waiting))] : []))),
      // In the page's toolbar. Where the panel has no room beside the page, it is a drawer.
      ui.el(
        "div",
        { class: "changes-toggle" },
        buttonLink(ui, {
          look: "flat", class: "changes-button", href: asked ? closed : page.hrefSelf({ search: { panel: "changes" } }), icon: "fileDiff", text: counts.length ? counts : undefined,
          attrs: { ref: landmark({ name: "changes button" }), "aria-label": changesLabel(files), ...(shown && { "aria-current": "true" }) },
        }),
        ChangesDrawer(ui, { ...changes, asked, sides, closed, crewed, thread: open }),
      ),
      ui.outlet(),
      DetailsSheet(ui, { row: detailed, commander: page.data.threads.find(({ id }) => id === detailed?.thread.parent)?.title, current: detailed !== undefined && detailed.thread.id === open, closed }),
      ...(shown ? [ui.el(
        "aside",
        { class: "changes", "aria-label": "Changes", ...(!asked && listed && { ref: stayOnChanges({ href: tabAt("changes") }) }) },
        sides ? toolbar(ui, {},
          ...(side !== undefined ? [buttonLink(ui, { look: "flat", class: "side-back", href: closed, icon: "chevronLeft", text: titleOf(sideTitle ?? "Thread") }), ui.el("h2", {}, "Changes")]
            : crewed || leads ? [crewTabs(ui, "changes", partTabs, true)] : [ui.el("h2", {}, "Changes")]))
        : sidePanelHead(ui, { shown: "changes", count: fileCount(files), changes: panelHref(closed, "changes"), ...(crewed && { crew: panelHref(closed, "crew") }) },
          // The panel goes with its button, so focus moves to the one that opens it.
          LinkAway(ui, { href: closed, to: "changes button", icon: "x", label: "Close changes" })),
        // The diff scrolls. What stands below it stays.
        ...changesPanel(ui, "panel", changes),
      )] : []),
    )
  },
})
