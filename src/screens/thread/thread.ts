import { Context, Effect, Layer, Match, Option } from "effect"
import { type QueryContext, Route } from "@adeptus/core"
import { Page } from "@adeptus/core/web"
import { buttonLink, toolbar } from "../../design"
import { changeJob } from "../../model/crew"
import { Opened, type Pane, SideTurn, Turn } from "../../model/turn"
import { dropJob, keepCrew, saveJob, setJob, type ThreadSummary, Workspace } from "../../model/threads"
import { startWriting } from "../composer/composer"
import { Picks, recallPicks } from "../composer/picks"
import { Drafts } from "../crew/drafts"
import { CrewDrawer } from "../crew/drawer"
import { CrewHistory } from "../crew/history"
import { CrewJobs } from "../crew/jobs"
import { CrewNow, nowAlone } from "../crew/now"
import { CrewPanel } from "../crew/panel"
import { viewLink } from "../crew/tabs"
import { Dock } from "../dock/dock"
import type { Lead } from "../dock/requests"
import { answer, remove, rename, reply, replyBeside, retry, sendBack, sendBeside, stop, stopBeside } from "../parts/actions"
import { CopyLink } from "../parts/copy-link"
import { focusHere } from "../parts/focus"
import { landmark, LinkAway } from "../parts/landmarks"
import { pairHref, panelHref, threadHref, threadParams, threadPath, threadSearch, withField } from "../parts/links"
import { rememberPair } from "../parts/pair"
import { sidePanelHead } from "../parts/side-panel"
import { crewStill, leadOf } from "../parts/standing"
import { plural, titleOf } from "../parts/words"
import { followNewest } from "../place/follow"
import { everyThread } from "../sidebar/threads"
import { watch } from "./focus"
import { HeadLine, HelperSwitch, leadLink, OpenBeside, paneActions, placeLine, titleMark } from "./head"
import { HelperEnd } from "./helper-end"
import { Earlier, History } from "./history"
import { ThreadActions } from "./manage"
import { mergedInto, NewestMerges } from "./merges"
import { Asked, knownOf, NewestPassed, Queued } from "./messages"
import { missingPane, NotLoaded } from "./missing"
import { Answer, NewestEnd, Reply } from "./reply"
import { SendBeside } from "./send-over"
import { PaneTabs, PartTop, SidePane } from "./side"
import { StepInspector } from "./step"
import { type StepLinks, Trace } from "./trace"

/** Whether the server answers a posted form. The browser never says so. */
export const Posted = Context.Reference<boolean>("harness/Posted", { defaultValue: () => false })

/** Without a sidebar a helper opens beside its commander, whichever link led to it. Its dialogs belong to
 * its own page, and a phone shows one thread at a time. A redirect would lose a posted form: the guard
 * also runs before an action. */
const besideLead = ({ params, search, url }: { readonly params: { readonly id: string }; readonly search: { readonly manage?: string | undefined; readonly panel?: string | undefined }; readonly url: URL }) => Effect.gen(function* () {
  if (search.manage !== undefined || globalThis.matchMedia?.("(max-width: 760px)").matches || (yield* Posted)) return
  const known = yield* Effect.option(Workspace.get({}))
  if (Option.isNone(known) || known.value.layout !== "sides") return
  const threads = everyThread(known.value)
  const lead = threads.find(({ id }) => id === params.id)?.parent
  if (lead === undefined || !threads.some(({ id }) => id === lead)) return
  const next = new URLSearchParams(url.search)
  next.set("with", params.id)
  // The way back from one that was opened in the crew's list of jobs leads there.
  if (search.panel !== "changes" && search.panel !== "crew") next.delete("panel")
  return yield* Route.redirect(threadHref(lead) + `?${next}${url.hash}`)
})

export const threadPage = Page.define({
  path: threadPath,
  guard: besideLead,
  params: threadParams,
  search: threadSearch,
  query: ({ params, search }: QueryContext<{ readonly id: string }, { readonly with?: string; readonly step?: string }>) =>
    Route.query(Opened, { id: params.id, with: search.with, step: search.step }),
  provides: Layer.mergeAll(Turn.layer, SideTurn.layer, Picks.layer, Drafts.layer),
  // A new name shows at once, and goes back if the server refuses it.
  actions: ({ action }) => ({
    reply: action({ ...reply }),
    stop: action({ ...stop }),
    replyBeside: action({ ...replyBeside }),
    stopBeside: action({ ...stopBeside }),
    answer: action({ ...answer }),
    retry: action({ ...retry }),
    sendBeside: action({ ...sendBeside }),
    sendBack: action({ ...sendBack }),
    rename: action({ ...rename, optimistic: ({ data, input }) => data.id === null ? data : ({ ...data, title: input.title }) }),
    remove: action({ ...remove }),
    // A switch turns at once, and back if the server refuses it.
    setJob: action({ ...setJob, optimistic: ({ data, input: { thread, job, on, ...runs } }) => {
      if (data.id === null || data.jobs === undefined || (data.crew?.lead.id ?? data.id) !== thread) return data
      const after = changeJob(data.jobs.list, job, { ...runs, on: on === undefined ? undefined : on === "on" })
      return "refused" in after ? data : { ...data, jobs: { ...data.jobs, list: after.jobs } }
    } }),
    saveJob: action({ ...saveJob }),
    dropJob: action({ ...dropJob }),
    keepCrew: action({ ...keepCrew }),
  }),
  head: (page) => Match.valueTags(page, {
    Ready: ({ data }) => ({ title: data.id === null ? "Thread not found · Adeptus Code" : (data.state === "running" ? "● " : "") + titleOf(data.title) + " · Adeptus Code" }),
    Failed: () => ({}),
  }),
  screens: {
    error: (_, ui) => ui.el("div", { class: "panes" }, NotLoaded(ui, {})),
  },
  view: (page, ui) => {
    // The thread beside stays open through this page's own links.
    const side = page.search.with === page.params.id ? undefined : page.search.with
    const { crew } = page.data
    const leads = crew?.lead.id === page.data.id
    const lead = page.data.id === null ? undefined : leadOf(page.data)
    // A helper whose commander was deleted has no crew.
    const jobs = page.data.id === null || (crew === null && page.data.parent !== undefined) ? undefined : page.data.jobs
    const crewShown = crew !== null && page.search.panel === "crew"
    const view = crew === null ? undefined : Match.value(page.search.panel).pipe(
      Match.whenOr("now", "map", () => "now" as const), Match.when("history", (name) => name), Match.orElse(() => undefined))
    const { panel, about } = page.search
    const sides = page.data.layout === "sides"
    // The helper on the right of its own commander.
    const helper = sides && page.data.id !== null && page.data.beside?.parent === page.data.id ? page.data.beside.id : undefined
    const keep = { with: side, panel, about }
    const address = (about?: string) => page.hrefSelf({ search: { with: side, panel, about } })
    /** Where to write to a helper's commander: here, if it is one of the two on screen. */
    const leadAt = (thread: ThreadSummary): Lead => {
      const pane = thread.id === page.params.id ? "main" as const : thread.id === side ? "side" as const : undefined
      return { thread, pane, href: pane ? address : (about) => threadHref(thread.id, { about }) }
    }
    // The message box takes the focus when the address says so or names a helper, and otherwise the title does.
    const writes = page.search.write !== undefined || [page.data, page.data.beside].some((thread) => thread && thread.id !== null && thread.crewed.some(({ id }) => id === about))
    const closed = page.hrefSelf({ search: keep })
    const unpanelled = page.hrefSelf({ search: { with: side, about } })
    const crewHref = page.hrefSelf({ search: { with: side, panel: "crew", about } })
    const tabs = { now: page.hrefSelf({ search: { with: side, panel: "now", about } }), history: page.hrefSelf({ search: { with: side, panel: "history", about } }), ...(sides && { changes: page.hrefSelf({ search: { with: side, panel: "changes", about } }), ...(jobs && { crew: crewHref }) }) }
    // Closing the thread beside also closes its step, if one is open.
    const alone = page.hrefSelf({ search: { panel: !sides || panel === "crew" ? panel : crew || jobs ? "now" : "changes", about } })
    const links = (pane: Pane): StepLinks => ({ pane, href: (step) => page.hrefSelf({ search: { ...keep, step } }), open: page.search.step })
    const dock = { answer: page.intent("answer"), retry: page.intent("retry"), about, address }
    const part = !sides || side !== undefined || panel === "changes" ? undefined : panel === "crew" && jobs ? "crew" as const : crew ? view ?? "now" : jobs ? "now" as const : undefined
    const main = page.data.id === null ? missingPane(ui, page.params.id) : ui.el(
      "section",
      { class: "thread", key: "main", "data-pane": "main", "aria-label": sides && leads ? "Commander" : "Thread", ref: watch({ pane: "main", id: page.params.id, turns: page.data.turns }) },
      toolbar(ui, {},
        ui.el("div", { class: "thread-title" },
        ...(crew && !leads ? leadLink(ui, crew.lead, threadHref(crew.lead.id)) : []),
        ui.el("h1", writes || (sides && side !== undefined) ? { tabindex: "-1" } : focusHere, titleOf(page.data.title)),
        ...titleMark(ui, page.data, crew),
        ...(crew && !leads && crew.helpers.length > 1 ? [HelperSwitch(ui, crew, page.data.id)] : []),
        paneActions(ui, "main", ...(page.data.beside ? [
          ui.el("a", { href: pairHref(page.data.beside.id, page.data.id) }, "Swap sides"),
          ui.el("a", { href: alone }, "Open full"),
          ui.el("a", { href: threadHref(page.data.beside.id) }, "Close"),
        ].slice(helper ? 1 : 0, sides ? 2 : 3) : sides ? [OpenBeside(ui, { words: true })] : []),
          CopyLink(ui, { key: closed, id: "copy-thread" }),
          ui.el("a", { href: page.hrefSelf({ search: { ...keep, manage: "rename" } }) }, "Rename"),
          ui.el("a", { class: "danger", href: page.hrefSelf({ search: { ...keep, manage: "delete" } }) }, "Delete"),
        )),
        ...(crew ? [buttonLink(ui, {
          look: "flat", class: "crew-button", href: crewShown || view ? unpanelled : crewHref, icon: "workflow", text: String(crew.helpers.length),
          attrs: { ref: landmark({ name: "crew button" }), "aria-label": "Crew, " + plural(crew.helpers.length, "helper"), ...((crewShown || view) && { "aria-current": "true" }) },
        })]
          // On a phone, the title opens the crew, or else the details.
          : [ui.el("a", { class: "details-button", ref: landmark({ name: "details button" }), href: withField(closed, "details", page.data.id), "aria-label": "Details of this thread" })]),
        HeadLine(ui, { thread: page.data, crew }),
        ...(side === undefined && !sides ? [OpenBeside(ui, {})] : []),
        ThreadActions(ui, {
          key: page.params.id,
          title: page.data.title,
          manage: page.search.manage,
          closed,
          // The page without the dialog leads a helper to its commander, which can't take these forms.
          post: sides && lead ? page.hrefSelf({ search: { ...keep, manage: page.search.manage } }) : closed,
          rename: page.intent("rename"),
          remove: page.intent("remove"),
        }),
        placeLine(ui, page.data),
      ),
      ...(sides ? [] : crew && view === "now" ? [CrewNow(ui, { key: "now", crew, shown: page.data.id, tabs, stop: page.intent("stopBeside") })]
        : crew && view === "history" ? [CrewHistory(ui, { key: "history", crew, tabs })] : []),
      // The styles hide it where the crew view takes its place, which isn't so on a phone.
      ui.el(
        "div",
        { class: "conversation", key: "conversation", ref: followNewest({ id: page.params.id, pane: "main" }) },
        History(ui, { ...links("main"), log: page.data.log, known: knownOf(page.data), into: mergedInto(page.data), target: page.data.worktree?.target, helps: page.data.worktree?.helps, shared: page.data.worktree?.shared }),
        Asked(ui, { pane: "main", thread: page.data }),
        Earlier(ui, { ...links("main"), log: page.data.log, known: knownOf(page.data) }),
        ui.el(
          "div",
          { class: "agent-message" },
          Answer(ui, { pane: "main", log: page.data.log }),
          Trace(ui, { ...links("main"), log: page.data.log, crewed: lead !== undefined }),
          Reply(ui, { pane: "main", log: page.data.log }),
          NewestEnd(ui, { pane: "main", log: page.data.log }),
        ),
        NewestPassed(ui, { pane: "main", thread: page.data }),
        ...(page.data.conversation?.merges.length ? [NewestMerges(ui, { key: "merges", pane: "main", thread: page.data })] : []),
        ...(lead ? [HelperEnd(ui, { pane: "main", thread: page.data })] : crewStill(ui, page.data)),
        Queued(ui, { pane: "main", thread: page.data }),
        ...(page.data.beside === null || leadOf(page.data.beside) ? [] : [SendBeside(ui, { from: page.params.id, to: page.data.beside.id, intent: page.intent("sendBeside"), log: page.data.log, otherLog: page.data.beside.log })]),
      ),
      ...(page.search.write === undefined ? [] : [ui.el("span", { key: "write", hidden: true, ref: startWriting() })]),
      Dock(ui, { ...dock, changes: panelHref(unpanelled, "changes"), key: page.params.id, pane: "main", ...((view || sides) && leads && { placeholder: "Message the commander" }), open: helper, thread: page.data, lead: lead && leadAt(lead), providers: page.data.providers, limits: page.data.limits, reply: page.intent("reply"), stop: page.intent("stop") }),
    )
    return ui.el(
      "div",
      { class: "panes", ...(side === undefined ? {} : { "data-split": "" }), ...(helper && { "data-helper": "" }),
        ref: rememberPair({ id: page.params.id, with: page.search.with, pair: page.data.id !== null && page.data.beside !== null }) },
      ...(side === undefined
        ? [main, ...(part && page.data.id !== null ? [ui.el("section", { class: "thread crew-part", key: "crew", "aria-label": "Crew" },
            PartTop(ui, { shown: part, hrefs: crew ? tabs : { ...tabs, history: undefined } }),
            part === "crew" ? CrewJobs(ui, { key: "jobs", lead: crew?.lead ?? page.data, helpers: crew?.helpers ?? [], jobs: jobs!, providers: page.data.providers, plans: page.data.plans, limits: page.data.limits, set: page.intent("setJob"), keep: page.intent("keepCrew"),
              edit: { save: page.intent("saveJob"), drop: page.intent("dropJob") }, open: page.search.job, href: (job) => page.hrefSelf({ search: { with: side, panel, about, job } }) })
              : crew === null ? nowAlone(ui, page.data) : part === "now" ? CrewNow(ui, { key: "now", crew, shown: page.data.id ?? "", stop: page.intent("stopBeside") })
              : CrewHistory(ui, { key: "history", crew, part: true, ...(leads && { leadHref: tabs.history }) }))] : [])]
        : [
            // A window that gets as narrow as a phone goes on with the part that showed.
            PaneTabs(ui, { key: `tabs:${side}${panel === "thread" ? ":thread" : ""}`, ...(sides && panel !== "thread" && { first: "side" as const }) }),
            main,
            page.data.beside === null
              ? missingPane(ui, side, alone)
              : SidePane(ui, {
                  providers: page.data.providers,
                  limits: page.data.limits,
                  key: page.data.beside.id,
                  thread: page.data.beside,
                  links: links("side"),
                  close: alone,
                  open: threadHref(page.data.beside.id),
                  dock: { ...dock, changes: sides ? page.hrefSelf({ search: { with: side, panel: "changes", about } }) : threadHref(page.data.beside.id) + "?panel=changes", reply: page.intent("replyBeside"), stop: page.intent("stopBeside") },
                  main: page.data.id,
                  mainHelps: lead !== undefined,
                  mainLog: page.data.id === null ? null : page.data.log,
                  leadAt,
                  sendBack: page.intent("sendBack"),
                  ...(sides && { back: { words: crew || jobs ? "Crew" : "Changes", crew } }),
                }),
          ]),
      ...(crew && crewShown && !sides ? [
        ui.el("aside", { class: "crew-panel", "aria-label": "Crew" },
          sidePanelHead(ui, { shown: "crew", crew: closed, changes: panelHref(unpanelled, "changes") },
            viewLink(ui, tabs.now),
            LinkAway(ui, { key: "close", href: unpanelled, to: "crew button", icon: "x", label: "Close the crew" })),
          CrewPanel(ui, { crew, shown: page.params.id, panel: "crew" })),
      ] : []),
      ...(crew ? [CrewDrawer(ui, { crew, thread: page.params.id, split: side !== undefined, shown: crewShown, open: crewHref, closed: unpanelled, view, sides, tabs: { now: tabs.now, history: tabs.history } })] : []),
      StepInspector(ui, { open: page.search.step, closed, main: page.params.id, side, log: page.data.id === null ? null : page.data.log, sideLog: page.data.beside?.log ?? null, texts: page.data.texts }),
      ...[page.data, page.data.beside].flatMap((thread) => thread === null || thread.id === null ? [] : [ui.el("span", { key: "picks " + thread.id, hidden: true, ref: recallPicks({ id: thread.id, runs: { model: thread.model, effort: thread.effort } }) })]),
    )
  },
})
