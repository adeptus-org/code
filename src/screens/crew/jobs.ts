import { Effect, SubscriptionRef } from "effect"
import { Page, RouterStatus } from "@adeptus/core/web"
import { Button, buttonLink, type Held, held, notice, Switch, unseen } from "../../design"
import { aboutJob, alsoOf, isAway, isOwn, type JobChange, mayDecide } from "../../model/crew"
import { defaultEffort, dropJob, Effort, type Job, Jobs, keepCrew, keepJobs, type Limits, Model, type OpenThread, pinnedModel, type PlanStates, type Providers, saveJob, setJob, type ThreadSummary } from "../../model/threads"
import { backOf, effortLabel, effortOn, modelLabel } from "../composer/models"
import { Picks, runsNext } from "../composer/picks"
import type { Intent } from "../parts/actions"
import { followFocus } from "../parts/focus"
import { refusalOf, threadField } from "../parts/forms"
import { glyph } from "../parts/glyph"
import { threadHref } from "../parts/links"
import { isResting, lineStill } from "../parts/standing"
import { titleOf } from "../parts/words"
import { keepPlace } from "../place/back"
import { Drafts, JobDraft, type JobDrafts, newJob, recallJobs } from "./drafts"
import { type EditJob, JobEditor, sameDraft } from "./job-editor"
import { runsMenu, type SetJob } from "./job-parts"

/** Nothing is sent, but its radio buttons are still a group of their own. */
const heldForm = { on: { submit: (event: Event) => Effect.sync(() => event.preventDefault()) } }

/** One job: who does it, what it runs on and whether it is on, then the helpers that were started for it. */
const JobRow = Page.component(
  { state: () => ({ picked: undefined as { readonly model: Model | "commander"; readonly effort: Effort } | undefined, parts: held() }) },
  ({ job, lead, jobs, away, back, leads, helpers, set, href, unsaved, opener }: {
    /** Holds the link that opens its form. */ readonly opener: ReturnType<Held["ref"]>
    readonly job: Job; readonly lead: string; readonly jobs: Jobs; readonly away: (model: Model) => boolean; readonly back: (model: Model) => string | undefined; /** What the commander runs on. */ readonly leads: Model
    readonly helpers: ReadonlyArray<ThreadSummary>; readonly set: SetJob
    /** Its form, for a job of the person's own, and whether that has text that isn't saved. */
    readonly href: string; readonly unsaved: boolean
  }, _services, ui) => {
    const { id, name, on } = job
    const now = job.runs && { model: pinnedModel(job.runs.model), effort: effortOn(job.runs.model, job.runs.effort) }
    // The arrow keys go through the choices, so what they are on is sent once the menu closes.
    const { parts } = ui.state.value
    const pick = (picked: typeof ui.state.value.picked) => ui.state.set({ picked, parts })
    const picked = ui.state.value.picked ?? { model: now?.model ?? "commander" as const, effort: now?.effort ?? defaultEffort }
    const runs = picked.model === "commander" ? undefined : { model: picked.model, effort: effortOn(picked.model, picked.effort) }
    const [here, intent] = typeof set === "function" ? [(change: JobChange) => set(id, change), undefined] : [undefined, set]
    const form = here ? heldForm : { method: "post" as const }
    const fields = () => here ? [] : [threadField(ui, lead), ui.el("input", { type: "hidden", name: "job", value: id })]
    const send = (menu: HTMLDetailsElement) => Effect.suspend(() => {
      if (menu.open) return Effect.void
      const form = menu.closest("form")!
      // From the form, as a choice made with the pointer closes the menu before it is drawn.
      const posted = new FormData(form)
      const [model, effort] = [posted.get("model"), posted.get("effort")] as [Model | "commander", Effort | null]
      const differs = model !== (now?.model ?? "commander") || (now && effort !== null && effort !== now.effort)
      if (differs && here) return Effect.andThen(here({ model, effort: effort ?? undefined }), pick(undefined))
      if (differs) form.requestSubmit(parts.find("set"))
      return pick(undefined)
    })
    return ui.el("li", { class: "job", "data-job": id, ...(!on && { "data-off": "" }) },
      ui.el("span", { class: "job-mark", ...((!on || runs === undefined) && { "data-resting": "" }) }, glyph(ui, { model: runs?.model ?? leads, state: "done", parent: lead })),
      ui.el("div", { class: "job-words" },
        ui.el("h3", {}, isOwn(id) ? ui.el("a", { href, title: "Change this job", "data-opens": id, ref: opener }, name) : name, ...(unsaved ? [ui.el("small", {}, "Not saved yet")] : [])),
        ui.el("p", { ...(isOwn(id) && { class: "job-own" }) }, aboutJob(job)),
        ...(on && now && away(now.model) ? [ui.el("p", { class: "job-note" }, mayDecide(id) ? "Until its plan is connected, the commander decides." : "It isn't started until you pick another model or connect its plan.")] : [])),
      ui.el("form", { ...form, class: "job-runs", key: "runs" }, ...fields(),
        runsMenu(ui, {
          id: "job-" + id, whose: "the " + name.toLowerCase(), name: "", runs, decides: mayDecide(id), away, back, also: (model) => alsoOf(model, id, jobs, leads),
          onModel: (model) => pick({ ...picked, model }), onEffort: (effort) => pick({ ...picked, effort }), onToggle: send,
        }),
        ...(here ? [] : [Button(ui, { id: `job-${id}-set`, submit: true, text: "Set", class: "no-js-only", attrs: { ...intent, ref: parts.ref("set"), "aria-label": `Set the model of the ${name.toLowerCase()}` } })])),
      ui.el("form", { ...form, class: "job-on", key: "on" }, ...fields(), ...(here ? [] : [ui.el("input", { type: "hidden", name: "on", value: on ? "off" : "on" })]),
        Switch(ui, { id: `job-${id}-on`, on, label: name + " in this crew", ...(here ? { onChange: (on) => here({ on }) } : { attrs: intent }) })),
      ...(helpers.length === 0 ? [] : [ui.el("ul", { class: "job-helpers", key: "helpers", "aria-label": `Helpers with the job ${name}` }, ...helpers.map((helper) => {
        const { inLine, stuck, aside, state, model, title, limit } = helper
        const said = [limit && (inLine || state === "failed") ? "waiting for its plan" : inLine ? "waiting" : stuck ? "not finished" : aside ? "set aside" : "",
          state === "running" && job.runs && pinnedModel(model) !== pinnedModel(job.runs.model) ? "still on " + modelLabel(model) : ""].filter(Boolean)
        return ui.el("li", { key: helper.id }, ui.el("a", { href: threadHref(helper.id, { panel: "crew" }), ...(isResting(helper) && { "data-resting": "" }) },
          glyph(ui, helper), ui.el("span", { class: "title" }, titleOf(title)), ...(said.length ? [ui.el("small", {}, ", " + said.join(", "))] : [])))
      }))]))
  },
)

/** Once a form was saved, nothing of it is left to send. What was typed since stays. */
const forgetSaved = Page.ref<HTMLElement, { readonly crew: string; readonly input: unknown }>()((_, { crew, input }) => Effect.gen(function* () {
  const { all, keep, recall } = yield* Drafts
  yield* recall(crew)
  const { job = newJob, ...sent } = input as Partial<JobDraft> & { readonly job?: string }
  const { [crew]: { [job]: draft } = {} as JobDrafts } = yield* SubscriptionRef.get(all)
  if (draft && sameDraft({ ...draft, ...sent, does: (sent.does ?? "").replace(/\r\n?/g, "\n") }, draft)) yield* keep(crew, job, undefined)
}))
/** From a form that closes to what opened it. */
const keepOpener = () => followFocus((openers, last) => {
  const job = last.closest<HTMLElement>("[data-form]")?.dataset.form
  return job === undefined ? null : openers.all().find(({ dataset }) => dataset.opens === job) ?? openers.find()
})

/** Who may work on a conversation, and on which model: its jobs, as the person set them. With `fresh` the conversation
 * hasn't started, and `lead` only says what its first message runs on. */
export const CrewJobs = Page.component(
  { uses: { status: RouterStatus, picks: Picks, drafts: Drafts }, follows: ({ status, picks, drafts }) => ({ changed: status.form(setJob), dropped: status.form(dropJob), saved: status.form(saveJob), keptCrew: status.form(keepCrew), keptJobs: status.form(keepJobs), picked: picks.all, typed: drafts.all }),
    // "Keep for new conversations" goes away once pressed, and the heading beside it takes its focus.
    state: () => ({ heading: followFocus(), openers: keepOpener() }) },
  ({ lead, helpers, jobs: { list, usual }, providers, plans, limits, set, keep, edit, open, href, fresh = false }: {
    readonly lead: Pick<ThreadSummary, "id" | "model" | "effort" | "conversation" | "ask">; readonly helpers: ReadonlyArray<ThreadSummary>; readonly jobs: NonNullable<OpenThread["jobs"]>
    readonly providers: Providers; readonly plans: PlanStates | undefined; readonly limits: Limits | undefined; readonly set: SetJob; readonly keep: Intent<"keepCrew" | "keepJobs">; readonly fresh?: boolean
    readonly edit?: EditJob; /** The job whose form is open, and the address with that of another or without any. */ readonly open: string | undefined; readonly href: (job?: string) => string
  }, { picks }, ui, { changed, dropped, saved, keptCrew, keptJobs, picked, typed }) => {
    const { heading, openers } = ui.state.value
    const runs = runsNext(picked[lead.id], lead)
    const away = (model: Model) => isAway(model, { providers, plans })
    const back = (model: Model) => backOf(model, limits)
    const own = <R extends { readonly _tag: string }>(run: R) => "input" in run && (run.input as { readonly thread?: string }).thread === lead.id ? run : { _tag: "Idle" }
    const kept = fresh ? keptJobs : own(keptCrew)
    const { [lead.id]: unsaved = {} } = typed
    const helpersOf = (id: string) => helpers.filter((helper) => helper.job?.id === id)
    const form = (job?: Job) => JobEditor(ui, { key: "form " + (job?.id ?? newJob), job, crew: lead.id, jobs: list, away, back, leads: runs.model, set, edit, closed: href(), draft: unsaved[job?.id ?? newJob], working: job !== undefined && helpersOf(job.id).some(({ state }) => state === "running") })
    const adding = open === newJob
    const waiting = unsaved[newJob]
    return ui.el("section", { class: "crew-jobs", "aria-label": "Who works on this", ref: keepPlace({ at: "jobs " + lead.id, busy: false }) },
      ui.el("header", { ...heading.around },
        ui.el("div", {}, ui.el("h2", { tabindex: "-1", ref: heading.parts.ref() }, "Who works on this"),
          ui.el("p", {}, fresh ? "The commander starts them when it needs them." : helpers.length ? "A change counts for the helpers it starts from now on. Those at work keep their model."
            : "The commander works alone until it starts somebody. A change counts from then on.")),
        ...(usual ? fresh ? [ui.el("small", { key: "usual" }, "Your usual crew")] : [] : [ui.el("form", { method: "post", key: "keep" },
          fresh ? ui.el("input", { type: "hidden", name: "crew", value: JSON.stringify(list) }) : threadField(ui, lead.id),
          Button(ui, { id: "keep-crew", submit: true, text: "Keep for new conversations", busy: kept._tag === "Pending", attrs: keep }))])),
      unseen(ui, usual && kept._tag === "Succeeded" ? "New conversations start with this crew." : "", true),
      notice(ui, [refusalOf(own(changed)), refusalOf(own(dropped)), refusalOf(kept)].filter(Boolean).join(" ")),
      ...(fresh ? [] : [lineStill(ui, { lead, helpers })]),
      ui.el("span", { hidden: true, key: "recall", ref: recallJobs({ crew: lead.id }) }),
      ui.el("div", { class: "job-list", key: "list", ...openers.around }, ui.el("ol", {},
        ui.el("li", { class: "job", key: "commander", "data-job": "commander" },
          ui.el("span", { class: "job-mark" }, glyph(ui, { model: runs.model, state: "done" })),
          ui.el("div", { class: "job-words" }, ui.el("h3", {}, "Commander"), ui.el("p", {}, "Plans the work, starts the others and talks to you.")),
          // It goes with the next message, which needs JavaScript to know of this one.
          ui.el("div", { class: "job-runs js-only" }, runsMenu(ui, {
            id: "job-commander", whose: "the commander", name: "commander-", runs, decides: false, away, back, also: (model) => alsoOf(model, "commander", list, runs.model),
            onModel: (model) => model === "commander" ? Effect.void : picks.pick(lead.id, { model }, lead), onEffort: (effort) => picks.pick(lead.id, { effort }, lead),
          })),
          ui.el("p", { class: "job-runs no-js-only" }, `${modelLabel(runs.model)}, ${effortLabel(runs.effort)}`)),
        ...list.map((job) => open === job.id && isOwn(job.id) ? form(job)
          : JobRow(ui, { key: job.id, opener: openers.parts.ref(), job, lead: lead.id, jobs: list, away, back, leads: runs.model, helpers: helpersOf(job.id), set, href: href(job.id), unsaved: unsaved[job.id] !== undefined })),
        ...(adding ? [form()] : [])),
      ...(adding ? [] : [ui.el("p", { class: "job-add", key: "add" },
        buttonLink(ui, { look: "flat", href: href(newJob), icon: "plus", text: "Add a job", attrs: { "data-opens": newJob, ref: openers.parts.ref() } }),
        ...(waiting ? [ui.el("small", {}, waiting.name.trim() ? `“${waiting.name.trim()}” isn't added yet` : "What you typed isn't added yet")] : []))])),
      // Last, so that nothing else changes its place.
      ...(own(saved)._tag === "Succeeded" ? [ui.el("span", { hidden: true, key: "saved " + JSON.stringify((saved as { readonly input?: unknown }).input), ref: forgetSaved({ crew: lead.id, input: (saved as { readonly input?: unknown }).input }) })] : []))
  },
)
