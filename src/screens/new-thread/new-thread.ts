import { Effect, Layer, Match, Schema } from "effect"
import { Route } from "@adeptus/core"
import { Page } from "@adeptus/core/web"
import { buttonLink, iconLink, toolbar } from "../../design"
import { builtInJobs } from "../../model/crew"
import { defaultEffort, defaultOpus, keepJobs, type Layout, Workspace } from "../../model/threads"
import { agentDoes, Composer } from "../composer/composer"
import { newDraft } from "../composer/drafts"
import { messageForm } from "../composer/keep-draft"
import { Picks, type RunsOn } from "../composer/picks"
import { connectWords } from "../connect/plans"
import { Drafts, NewCrew } from "../crew/drafts"
import { crewTabs } from "../crew/tabs"
import { start } from "../parts/actions"
import { focusHere } from "../parts/focus"
import { writeIn } from "../parts/landmarks"
import { JobForm, Panel } from "../parts/links"
import { ReopenPair } from "../parts/pair"
import { NewCrewField, NewCrewJobs } from "./crew"

/** Moves the focus to the page's heading when the link that had it is hidden, as when a phone goes
 * from the threads to the form. The router doesn't, since both are one page. */
const followShown = Page.ref<HTMLElement, { readonly form: boolean }>()((heading) => Effect.sync(() => {
  const active = heading.ownerDocument.activeElement
  if (active instanceof HTMLElement && active !== heading.ownerDocument.body && !active.checkVisibility()) heading.focus()
}))

/** What a thread that hasn't started is called. Without a sidebar each is a conversation with a crew. */
const newName = (layout: Layout) => layout === "sides" ? "New conversation" : "New thread"

export const newThread = Page.define({
  path: "/",
  // On a phone the threads are the home screen, and `new` shows the form instead. A wider screen has
  // room for both, so there the form shows either way.
  search: { new: Schema.optional(Schema.Literal("1")), panel: Panel, job: JobForm },
  query: () => Route.query(Workspace, {}),
  provides: Layer.mergeAll(Picks.layer, NewCrew.layer, Drafts.layer),
  actions: { start, keepJobs },
  head: (page) => Match.valueTags(page, {
    Ready: ({ search, data }) => ({ title: search.new ? newName(data.layout) + " · Adeptus Code" : "Adeptus Code" }),
    Failed: () => ({}),
  }),
  view: (page, ui) => {
    const { layout, providers, plans, limits, usualJobs: usual = builtInJobs } = page.data
    const sides = layout === "sides"
    const runs = { model: providers.claude ? defaultOpus : "gpt-6.3-astra", effort: defaultEffort } as const
    const form = ui.el(
      "div",
      { class: "thread fresh start", ...(sides && { key: "main", "data-pane": "main" }), ...(!page.search.new && { "data-list": "" }) },
      ui.el("header", { class: "start-head" },
        iconLink(ui, { href: page.hrefSelf({ search: {} }), icon: "x", size: 20, label: "Close" }),
        ui.el("span", {}, page.data.project)),
      // Where a thread has its title. The heading below says the same to a screen reader.
      ...(sides ? [toolbar(ui, { class: "new-head", "aria-hidden": "true" }, ui.el("p", {}, newName(layout)))] : []),
      ui.el(
        "div",
        { class: "welcome" },
        ui.el("h1", { ...focusHere, ref: followShown({ form: page.search.new !== undefined }) }, ui.el("span", { class: "form-title" }, newName(layout)), ui.el("span", { class: "list-title" }, "Threads")),
        ui.el(
          "p",
          {},
          "Choose a Claude model for Claude Code or a GPT model for Codex on your ChatGPT plan. Plan is read-only. Build edits files and runs commands, except risky ones. Full runs anything.",
        ),
        ...connectWords(plans).map((text) => buttonLink(ui, { class: "connect-button", href: "/connect", text })),
        ReopenPair(ui, {}),
      ),
      messageForm(ui, { class: "composer-area", content: (draft) => [
        ...(sides ? [ui.el("p", { class: "crew-ready" }, "Say what you want and start. The crew is ready as it is, and you can change it while they work."), NewCrewField(ui, { key: "crew", usual })] : []),
        ui.el("div", { class: "dock" }, Composer(ui, { draft, at: "", providers, limits, intent: page.intent("start"), placeholder: sides ? "What should they build?" : agentDoes, choice: { mode: "build", ...runs } })),
      ] }),
      ...(sides ? [ui.el("span", { key: "fresh", hidden: true, ref: startFresh({ runs }) })] : []),
    )
    if (!sides) return form
    // Its jobs are set on this page alone, which needs JavaScript. Without it the usual crew counts.
    return ui.el("div", { class: "panes" }, form, ui.el("section", { class: "thread crew-part js-only", key: "crew", "aria-label": "Crew" },
      toolbar(ui, {}, crewTabs(ui, "crew", { crew: page.hrefSelf({ search: { new: page.search.new, panel: "crew" } }) }, true)),
      NewCrewJobs(ui, { key: "jobs", usual, runs, providers, plans, limits, keep: page.intent("keepJobs"),
        open: page.search.job, href: (job) => page.hrefSelf({ search: { new: page.search.new, panel: page.search.panel, job } }) })))
  },
})
/** Brings back what was set here before, and starts the focus in the message box, unless the person already put it
 * somewhere. A phone has neither the crew nor room for its keyboard. */
const startFresh = Page.ref<HTMLElement, { readonly runs: RunsOn }>()((_, { runs }) => Effect.gen(function* () {
  if (matchMedia("(max-width: 760px)").matches) return
  yield* Effect.flatMap(NewCrew, ({ recall }) => recall)
  yield* Effect.flatMap(Picks, ({ recall }) => recall(newDraft, runs))
  const { activeElement, body } = document
  if (new URLSearchParams(location.search).has("job")) return
  // What was pressed to come here doesn't keep it.
  if (activeElement === null || activeElement === body || activeElement.closest(".tab-new, .tab-link")) yield* writeIn("main")
}))
