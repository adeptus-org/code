import { Effect } from "effect"
import { Navigator, Page, RouterStatus } from "@adeptus/core/web"
import { Button, buttonLink, ConfirmDialog, dialogForm, held, keepAt, notice, radio, spacer, type Spot, TextField } from "../../design"
import { alsoOf, issuesOf, type JobWords, newJobId } from "../../model/crew"
import { defaultEffort, dropJob, type Job, Jobs, Model, pinnedModel, saveJob } from "../../model/threads"
import { effortOn } from "../composer/models"
import type { Intent } from "../parts/actions"
import { refusalOf, threadField } from "../parts/forms"
import { glyph } from "../parts/glyph"
import { closeTo } from "../parts/links"
import { Drafts, JobDraft, newJob } from "./drafts"
import { runsMenu, type SetJob } from "./job-parts"

/** The actions that a job's form sends, in a conversation that has started. Before that, `set` does the same. */
export interface EditJob { readonly save: Intent<"saveJob">; readonly drop: Intent<"dropJob"> }
const mayWords: Readonly<Record<Job["may"], string>> = { read: "Read and run", change: "Change code" }
const startWords: Readonly<Record<Job["starts"], string>> = { commander: "When the commander decides", builders: "After the builders", merge: "Before the merge" }
const draftOf = ({ name, does, may, starts, runs }: Job): JobDraft => ({ name, does, may, starts, model: runs ? pinnedModel(runs.model) : "commander", effort: runs?.effort ?? defaultEffort })
export const sameDraft = (a: JobDraft, b: JobDraft) => a.name === b.name && a.does === b.does && a.may === b.may && a.starts === b.starts && a.model === b.model && (a.model === "commander" || a.effort === b.effort)
/** The form starts with its name. */
const startJob = Page.ref<HTMLElement, { readonly at: Spot }>()((name, { at }, _, signal) => Effect.sync(() => {
  keepAt(at, name, signal)
  name.focus({ preventScroll: true })
  name.closest("li")?.scrollIntoView({ block: "nearest" })
}))

/** A few choices beside each other, of which one is taken. */
const oneOf = <A extends string>(ui: Page.TemplateUI, { id, name, title, words, chosen, onChoose }: { readonly id: string; readonly name: string; readonly title: string; readonly words: Readonly<Record<A, string>>; readonly chosen: A; readonly onChoose: (value: A) => Effect.Effect<void> }) =>
  ui.el("div", {}, ui.el("span", { class: "field-title", "aria-hidden": "true" }, title),
    ui.el("div", { class: "one-of", role: "radiogroup", "aria-label": title }, ...(Object.keys(words) as Array<A>).map((value) => radio(ui, { id, name, value, chosen: value === chosen, onChoose }, words[value]))))

/** The form of a job of the person's own, in its place in the list. Without `job` it adds one. */
export const JobEditor = Page.component(
  { uses: { nav: Navigator, status: RouterStatus, drafts: Drafts }, follows: ({ status }) => ({ saved: status.form(saveJob), dropped: status.form(dropJob) }), state: () => ({ tried: false, deleting: false, parts: held() }) },
  ({ job, crew, jobs, away, back, leads, set, edit, closed, draft, working }: {
    readonly job: Job | undefined; readonly crew: string; readonly jobs: Jobs; readonly away: (model: Model) => boolean; readonly back: (model: Model) => string | undefined; readonly leads: Model
    readonly set: SetJob; readonly edit: EditJob | undefined; readonly closed: string; readonly draft: JobDraft | undefined; /** Whether a helper of it is at work, or waits. */ readonly working: boolean
  }, { nav, drafts }, ui, { saved, dropped }) => {
    const { tried, deleting, parts } = ui.state.value
    const id = job?.id ?? newJob
    const base: JobDraft = job ? draftOf(job) : { name: "", does: "", may: "read", starts: "builders", model: "commander", effort: defaultEffort }
    // Without JavaScript, what was refused comes back with the page.
    const sent = (saved._tag === "Refused" || saved._tag === "Invalid" || saved._tag === "Pending") ? saved.input as Partial<JobDraft> & { readonly thread?: string; readonly job?: string } | undefined : undefined
    const mine = sent?.thread === crew && (sent.job ?? newJob) === id
    const now: JobDraft = draft ?? (mine ? { ...base, ...sent } : base)
    const change = (more: Partial<JobDraft>) => {
      const next = { ...now, ...more }
      return drafts.keep(crew, id, sameDraft(next, base) ? undefined : next)
    }
    const issues: { readonly name?: string | undefined; readonly does?: string | undefined; readonly form?: string | undefined } =
      tried ? issuesOf(jobs, job?.id, now) : mine && saved._tag === "Refused" ? saved.error as { readonly name?: string; readonly does?: string; readonly form?: string } : {}
    const failed = mine && saved._tag === "Refused" ? (saved.error as { readonly form?: string }).form : saved._tag === "Failed" ? saved.message : mine && saved._tag === "Invalid" ? refusalOf(saved) : undefined
    const close = closeTo(nav, closed)
    const local = typeof set === "function" ? set : undefined
    const runs = now.model === "commander" ? undefined : { model: now.model, effort: effortOn(now.model, now.effort) }
    const submit = (event: Event) => Effect.suspend(() => {
      const wrong = issuesOf(jobs, job?.id, now)
      if (wrong.name || wrong.does) {
        event.preventDefault()
        parts.find(wrong.name ? "name" : "does")?.focus()
        return ui.state.update((s) => ({ ...s, tried: true, deleting: false }))
      }
      if (!local) return Effect.void
      event.preventDefault()
      const { name, does, may, starts } = now
      return local(job?.id ?? newJobId(name), { words: { name, does, may, starts } satisfies JobWords, model: now.model, effort: runs?.effort }).pipe(
        Effect.andThen(drafts.keep(crew, id, undefined)), Effect.andThen(close))
    })
    const remove = (event: Event) => Effect.suspend(() => {
      if (!local) return drafts.keep(crew, id, undefined)
      event.preventDefault()
      return local(id, { gone: true }).pipe(Effect.andThen(drafts.keep(crew, id, undefined)), Effect.andThen(close))
    })
    const fields = local ? [] : [threadField(ui, crew), ...(job ? [ui.el("input", { type: "hidden", name: "job", value: job.id })] : [])]
    const post = local ? {} : { method: "post" as const }
    const typed = (name: "name" | "does") => ({ input: (event: Event) => change({ [name]: (event.currentTarget as HTMLInputElement | HTMLTextAreaElement).value }) })
    const dropping = dropped._tag === "Pending"
    return ui.el("li", { class: "job job-form", "data-form": id },
      ui.el("span", { class: "job-mark", ...(runs === undefined && { "data-resting": "" }) }, glyph(ui, { model: runs?.model ?? leads, state: "done", parent: crew })),
      ui.el("form", { ...post, "aria-label": job ? "Change " + job.name : "Add a job", on: {
        submit,
        // What was typed is kept, and the list says so.
        keydown: (event: KeyboardEvent) => Effect.suspend(() => {
          if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return Effect.void
          event.preventDefault()
          return close
        }),
      } }, ...fields,
        ui.el("div", { class: "job-top" },
          TextField(ui, { id: "job-name", name: "name", label: "Job", titled: true, look: "boxed", error: issues.name ?? "", attrs: { ref: startJob({ at: parts.spot("name") }), value: now.name, autocomplete: "off", "aria-required": "true", placeholder: "Design check", on: typed("name") } }),
          ui.el("div", {}, ui.el("span", { class: "field-title", "aria-hidden": "true" }, "Model"), runsMenu(ui, {
            id: "job-form", whose: "this job", name: "", runs, decides: true, away, back, also: (model) => alsoOf(model, id, jobs, leads),
            onModel: (model) => change({ model }), onEffort: (effort) => change({ effort }),
          }))),
        TextField(ui, { id: "job-does", name: "does", label: "What it does", titled: true, look: "boxed", error: issues.does ?? "", area: { ref: parts.ref("does"), rows: 2, value: now.does, "aria-required": "true", placeholder: "Its helper gets this word for word.", on: typed("does") } }),
        ui.el("div", { class: "job-picks" },
          oneOf(ui, { id: "job-may", name: "may", title: "It may", words: mayWords, chosen: now.may, onChoose: (may) => change({ may }) }),
          oneOf(ui, { id: "job-starts", name: "starts", title: "It starts", words: startWords, chosen: now.starts, onChoose: (starts) => change({ starts }) })),
        ...(working ? [ui.el("p", { class: "job-note" }, "Its helper at work goes on as it began. A change counts for the next one.")] : []),
        notice(ui, failed ?? ""),
        ui.el("div", { class: "job-ends" },
          Button(ui, { id: "job-save", submit: true, look: "main", text: job ? "Save" : "Add to this crew", busy: mine && saved._tag === "Pending", attrs: edit?.save }),
          buttonLink(ui, { href: closed, text: "Cancel", attrs: { on: { click: (event) => Effect.suspend(() => {
            event.preventDefault()
            return Effect.andThen(drafts.keep(crew, id, undefined), close)
          }) } } }),
          ...(job ? [spacer(ui), Button(ui, { id: "job-delete", submit: edit !== undefined, class: "job-delete", text: "Delete", busy: dropping, attrs: { ...edit?.drop, ref: parts.ref("delete"), on: { click: (event: Event) => Effect.suspend(() => {
            event.preventDefault()
            return ui.state.update((s) => ({ ...s, deleting: true }))
          }) } } })] : []))),
      ...(job ? [ConfirmDialog(ui, {
        id: "delete-job", key: "delete", title: `Delete ${job.name}?`, open: deleting, onOpenChange: (deleting) => ui.state.update((s) => ({ ...s, deleting })), finalFocus: () => parts.find("delete"),
        about: local ? "It is taken out of the crew of this new conversation." : "It is taken out of this conversation's crew. A helper that is at work or waits goes on as it began, and nothing waits for its pass any more.",
        content: [dialogForm(ui, { on: { submit: remove } }, fields,
          Button(ui, { id: "job-keep", text: "Cancel", attrs: { on: { click: () => ui.state.update((s) => ({ ...s, deleting: false })) } } }),
          Button(ui, { id: "job-drop", submit: true, look: "danger", text: "Delete", busy: dropping, attrs: edit?.drop }))],
      })] : []))
  },
)
