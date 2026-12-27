import { Context, Effect, Layer } from "effect"
import { Navigator, Page, RouterStatus } from "@adeptus/core/web"
import { Button, buttonLink, keepAt, notice, Press, spacer, type Spot, toolbar } from "../../design"
import { LiveFeed, type Pane, type ReadThread } from "../../model/turn"
import type { CrewView, Limits, OpenThread, Providers, ThreadSummary } from "../../model/threads"
import { jobName } from "../card/card"
import { crewTabs, type PartTabs } from "../crew/tabs"
import { Dock } from "../dock/dock"
import type { DockProps, Lead } from "../dock/requests"
import { type Intent, stopBeside } from "../parts/actions"
import { CopyLink } from "../parts/copy-link"
import { focusHere } from "../parts/focus"
import { refusalOf, threadField } from "../parts/forms"
import { glyph } from "../parts/glyph"
import { goalsLine } from "../parts/goals"
import { whenChanged } from "../parts/guard"
import { type Landmark, Landmarks } from "../parts/landmarks"
import { pairHref, threadHref } from "../parts/links"
import { spentLine } from "../parts/spent"
import { crewStill, leadOf } from "../parts/standing"
import { titleOf } from "../parts/words"
import { followNewest } from "../place/follow"
import { healthWords, newest, PulseBars, stripOf } from "../pulse/pulse"
import { droppedIn, watch } from "./focus"
import { HelperSwitch, leadLink, paneActions, placeLine, sideHead } from "./head"
import { HelperEnd } from "./helper-end"
import { Earlier, History } from "./history"
import { mergedInto, NewestMerges } from "./merges"
import { Asked, knownOf, NewestPassed, Queued } from "./messages"
import { turnIn } from "./panes"
import { Answer, NewestEnd, Reply } from "./reply"
import { SendBack } from "./send-over"
import { type StepLinks, Trace } from "./trace"

export const sideAttrs = { class: "thread", "data-pane": "side", "aria-label": "Thread beside" } as const

/** The thread opened beside the page's own, read live by its own `SideTurn`. */
export const SidePane = (
  ui: Page.TemplateUI,
  props: {
    readonly key: string
    readonly thread: ReadThread
    readonly links: StepLinks
    readonly providers: Providers
    readonly limits: Limits | undefined
    readonly close: string
    readonly open: string
    readonly dock: Omit<DockProps, "pane" | "thread" | "providers" | "limits">
    /** The page's own thread, which this pane's reply can be sent to, unless it is a helper. */
    readonly main: string | null
    readonly mainHelps: boolean
    readonly mainLog: ReadThread["log"]
    readonly leadAt: (lead: ThreadSummary) => Lead
    readonly sendBack: Intent<"sendBack">
    /** In the layout without a sidebar: what the way back leads to, and the crew of the thread on the left. */
    readonly back?: { readonly words: string; readonly crew: CrewView | null }
  },
) => {
  const { thread, back } = props
  const lead = leadOf(thread)
  // It takes no messages, and its commander is right beside it.
  const helps = back !== undefined && lead !== undefined && lead.id === props.main
  return ui.el(
    "section",
    { ...sideAttrs, key: props.key, ref: watch({ pane: "side", id: thread.id, turns: thread.turns }) },
    back ? SideTop(ui, { thread, helps, crew: helps ? back.crew : null, back: { href: props.close, words: back.words }, stop: "stopBeside",
      ...(helps ? {} : { open: props.open, ...(props.main && { swap: pairHref(thread.id, props.main) }) }) }) : sideHead(ui, { title: titleOf(thread.title), place: thread.place, shares: thread.shares, close: props.close,
      // The commander takes the helper's place, unless it is the thread on the left.
      ...(lead && { lead: leadLink(ui, lead, props.main === null || props.main === lead.id ? threadHref(lead.id) : pairHref(props.main, lead.id)) }), open: props.open, ...(props.main && { swap: pairHref(thread.id, props.main) }) }),
    ui.el(
      "div",
      { class: "conversation", ref: followNewest({ id: thread.id, pane: "side" }) },
      History(ui, { ...props.links, log: thread.log, known: knownOf(thread), into: mergedInto(thread), target: thread.worktree?.target, helps: thread.worktree?.helps, shared: thread.worktree?.shared }),
      Asked(ui, { pane: "side", thread }),
      Earlier(ui, { ...props.links, log: thread.log, known: knownOf(thread) }),
      ui.el("div", { class: "agent-message" }, Answer(ui, { pane: "side", log: thread.log }), Trace(ui, { ...props.links, log: thread.log, crewed: lead !== undefined }), Reply(ui, { pane: "side", log: thread.log }), NewestEnd(ui, { pane: "side", log: thread.log })),
      NewestPassed(ui, { pane: "side", thread }),
      ...(thread.conversation?.merges.length ? [NewestMerges(ui, { key: "merges", pane: "side", thread })] : []),
      ...(lead ? [HelperEnd(ui, { pane: "side", thread })] : crewStill(ui, thread)),
      Queued(ui, { pane: "side", thread }),
      ...(props.main === null || props.mainHelps ? [] : [SendBack(ui, { from: thread.id, to: props.main, intent: props.sendBack, log: thread.log, otherLog: props.mainLog })]),
    ),
    ...(helps ? [] : [Dock(ui, { ...props.dock, key: thread.id, pane: "side", thread, providers: props.providers, limits: props.limits, lead: lead && props.leadAt(lead) })]),
  )
}

/** Whether anything has been open in the right part since the app loaded. */
export class RightPart extends Context.Service<RightPart, { shown: boolean }>()("harness/RightPart") {
  static readonly layer = Layer.sync(RightPart, () => ({ shown: false }))
}
/** What opens in the right part takes the focus that was in what it replaces. The router leaves it, since
 * the page stays the same. The first one on a page that loads doesn't. */
const takeFocus = Page.ref<HTMLElement, { readonly right: RightPart["Service"]; /** What of it takes the focus. */ readonly to: Landmark }>()((_, { right, to }) => Effect.gen(function* () {
  const first = !right.shown
  right.shown = true
  if (first) return
  const landmarks = yield* Landmarks
  yield* Effect.sleep(0)
  if (document.activeElement === document.body) landmarks.find(to)?.focus()
}))
/** The top of what the right part shows of a crew. */
export const PartTop = Page.component({ uses: { right: RightPart } }, ({ shown, hrefs }: { readonly shown: keyof PartTabs; readonly hrefs: PartTabs }, { right }, ui) =>
  toolbar(ui, { ref: takeFocus({ right, to: "part tab" }) }, crewTabs(ui, shown, hrefs, true)))
/** A phone shows a helper on its own page. The server can't tell a phone when it opens the first one. */
const aloneOnPhone = Page.ref<HTMLElement, { readonly id: string }>()((_, { id }) => Effect.flatMap(Navigator, (nav) =>
  matchMedia("(max-width: 760px)").matches ? nav.go(threadHref(id) + location.hash, { history: "replace" }) : Effect.void))

/** A helper's name takes the focus of the Stop beside it, which goes when the helper ends by itself. */
const takeStop = Page.ref<HTMLElement, { readonly at: Spot }>()((name, { at }, _, signal) => Effect.gen(function* () {
  keepAt(at, name, signal)
  const turn = yield* turnIn("side")
  whenChanged(name.closest("header")!, () => {
    if (droppedIn(turn, name.ownerDocument)?.closest(".side-stop")) name.focus()
  }, signal)
}))

/** The top of what is open beside a thread in the layout without a sidebar. For a helper it also has its
 * Stop, what it did, its goals and its health. */
const SideTop = Page.component(
  { uses: { feed: LiveFeed, router: RouterStatus, right: RightPart, landmarks: Landmarks }, follows: ({ feed, router }) => ({ live: feed.pulses, stopped: router.form(stopBeside) }) },
  ({ thread, helps, crew, back, open, swap, stop }: {
    readonly thread: OpenThread; readonly helps: boolean; readonly crew: CrewView | null; readonly back: { readonly href: string; readonly words: string }
    readonly open?: string; readonly swap?: string; readonly stop: "stopBeside"
  }, { right, landmarks }, ui, { live, stopped }) => {
    const title = titleOf(thread.title)
    const pulse = newest(thread, live)
    const stops = helps && (thread.state === "running" || pulse?.health.word === "Waiting")
    const notStopped = helps && "input" in stopped && stopped.input.thread === thread.id ? refusalOf(stopped) : ""
    // Its Stop goes away once pressed, so its name takes the focus. `takeStop` sees one that wasn't pressed.
    const keepFocus = ({ target }: Event) => Effect.sync(() => {
      if (target instanceof Element && target.contains(document.activeElement)) landmarks.find("side title")?.focus()
    })
    return ui.el("div", { class: "side-top", ...(helps && { ref: aloneOnPhone({ id: thread.id }) }) },
      toolbar(ui, { key: thread.id, ref: takeFocus({ right, to: "side title" }) },
        ui.el("div", { class: "thread-title" },
          buttonLink(ui, { look: "flat", class: "side-back", href: back.href, icon: "chevronLeft", text: back.words }),
          glyph(ui, thread, true),
          ui.el("h2", { ...focusHere, ref: helps ? takeStop({ at: landmarks.spot("side title" satisfies Landmark) }) : landmarks.ref("side title" satisfies Landmark) }, title),
          ...jobName(ui, thread),
          ...(crew && crew.helpers.length > 1 ? [HelperSwitch(ui, crew, thread.id)] : []),
          paneActions(ui, "side",
            ...(swap === undefined ? [] : [ui.el("a", { href: swap }, "Swap sides")]),
            ...(open === undefined ? [] : [ui.el("a", { href: open }, "Open full")]),
            CopyLink(ui, { key: thread.id, id: "copy-side" }),
            ui.el("a", { href: threadHref(thread.id) + "?manage=rename" }, "Rename"),
            ui.el("a", { class: "danger", href: threadHref(thread.id) + "?manage=delete" }, "Delete"))),
        ...(stops ? [ui.el("form", { method: "post", class: "side-stop", key: "stop", on: { submit: keepFocus } },
          threadField(ui, thread.id), ui.el("input", { type: "hidden", name: "turns", value: String(thread.turns) }),
          Button(ui, { id: "side-stop-" + thread.id, submit: true, text: "Stop", attrs: { name: "intent", value: stop, "aria-label": "Stop " + title } }))] : []),
        placeLine(ui, thread)),
      notice(ui, notStopped && "Not stopped: " + notStopped),
      ...(helps && pulse ? [ui.el("div", { class: "side-state" },
        ...(stripOf(pulse, "now").slots ? [PulseBars(ui, { key: "pulse " + thread.id, id: thread.id, title, pulse, size: "now" })] : []),
        ...goalsLine(ui, thread), ...spentLine(ui, [[thread, pulse]], { look: "card" }), spacer(ui), healthWords(ui, pulse))] : []))
  },
)

/** On a phone the two threads take turns on screen; these say which one shows. */
export const PaneTabs = Page.component({ uses: { landmarks: Landmarks }, state: ({ first = "main" }: { readonly first?: Pane }): Pane => first }, (_: { readonly first?: Pane }, { landmarks }, ui) =>
  ui.el(
    "div",
    { class: "pane-tabs", "data-shown": ui.state.value, role: "group", "aria-label": "Shown thread" },
    ...(["main", "side"] as const).map((pane) =>
      Press(ui, {
        id: "tab-" + pane, content: [pane === "main" ? "This thread" : "Beside"],
        attrs: { ref: landmarks.ref(`tab ${pane}`), "data-tab": pane, "aria-pressed": String(ui.state.value === pane), on: { click: () => ui.state.set(pane) } },
      }),
    ),
  ),
)
