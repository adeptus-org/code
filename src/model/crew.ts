import type { Message } from "./prompt"
import { defaultEffort, pinnedModel, providerOf, type Effort, type Job, type Jobs, type Model, type PlanStates, type Providers } from "./threads"

// The jobs of a crew: who may help a commander, on which model, and what each may do. The server enforces
// them when a helper starts, and tells the commander about them with each of its turns.

/** The jobs that every crew has. A crew that was saved keeps only what a person can set of these: whether each is on,
 * and its model. */
export const builtInJobs: Jobs = [
  { id: "builder", name: "Builder", does: "Makes a change, with its tests and its docs, and commits it.", on: true, may: "change", starts: "commander" },
  { id: "tester", name: "Tester", does: "Tests what was changed the way a user would, and reports what is wrong with the steps to see it.", on: true, runs: { model: "claude-sonnet-5-6", effort: "medium" }, may: "read", starts: "builders" },
  { id: "reviewer", name: "Reviewer", does: "Reads all that was changed, and reports mistakes, risks and what could be simpler.", on: false, may: "read", starts: "merge" },
]
/** What the person reads of a job, where `does` is what its helper is told. Of a job of their own it is the same. */
const about: Readonly<Record<string, string>> = {
  builder: "Writes the code.",
  tester: "Tests once all the builders are done. Changes no code.",
  reviewer: "Reads the whole branch once, before you merge. Changes no code.",
}
export const aboutJob = ({ id, does }: Pick<Job, "id" | "does">) => about[id] ?? does

/** Whose model `model` is besides job `id`'s, such as "your builder" or "commander, tester". `leads` is the commander's, whose ID is "commander". */
export const alsoOf = (model: Model, id: string, jobs: Jobs, leads: Model): string => {
  const names = [...(id !== "commander" && pinnedModel(leads) === model ? ["commander"] : []),
    ...jobs.filter((job) => job.id !== id && job.on && job.runs && pinnedModel(job.runs.model) === model).map(({ name }) => name.toLowerCase())]
  return names.length === 1 ? "your " + names[0] : names.join(", ")
}

/** Whether the plan of `model` can't be used now. One that hasn't said yet can. */
export const isAway = (model: Model, { providers, plans = {} }: { readonly providers: Providers; readonly plans?: PlanStates | undefined }) => {
  const provider = providerOf(model)
  return !providers[provider] || ["missing", "disconnected", "connecting"].includes(plans[provider] ?? "")
}

/** Whether the commander may pick the model of a job when the person hasn't. A tester always has one that is set. */
export const mayDecide = (id: string) => builtInJobs.find((job) => job.id === id)?.runs === undefined

const pinned = ({ model, effort }: NonNullable<Job["runs"]>) => ({ model: pinnedModel(model), effort })

/** A crew that was saved or sent, with each of the built-in jobs, first and as they are now, and then the person's own. */
export const completeJobs = (saved: Jobs): Jobs => {
  const known = new Map(saved.map((job) => [job.id, job]))
  const withRuns = ({ runs: _runs, ...job }: Job, runs: Job["runs"]): Job => ({ ...job, ...(runs && { runs: pinned(runs) }) })
  return [
    ...builtInJobs.map((job) => {
      const its = known.get(job.id)
      return its === undefined ? job : withRuns({ ...job, on: its.on }, its.runs ?? job.runs)
    }),
    ...[...known.values()].filter(({ id }) => !builtInJobs.some((job) => job.id === id)).map((job) => withRuns(job, job.runs)),
  ]
}

/** Whether two crews have the same jobs, set the same way. */
export const sameJobs = (a: Jobs, b: Jobs) => {
  const told = (jobs: Jobs) => JSON.stringify(jobs.map(({ id, name, does, on, runs, may, starts }) => [id, name, does, on, runs?.model, runs?.effort, may, starts]))
  return told(a) === told(b)
}

/** Whether a job is the person's own. Only the switch and the model of the others can be changed. */
export const isOwn = (id: string) => !builtInJobs.some((job) => job.id === id)

/** What a person writes and picks for a job of their own. */
export type JobWords = Pick<Job, "name" | "does" | "may" | "starts">
/** How long they may be. A name has to fit in a row, and what a job does goes into each prompt of the commander. */
export const jobLimits = { name: 40, does: 2000 } as const
/** A name is one line. What a job does stays as it was typed, but for the room around it: a form sends its line ends in another way. */
export const tidyWords = <W extends Pick<JobWords, "name" | "does">>(words: W): W =>
  ({ ...words, name: words.name.trim().replace(/\s+/g, " "), does: words.does.replace(/\r\n?/g, "\n").trim() })
const sameName = (name: string) => name.normalize("NFKC").toLowerCase()
/** What is wrong with them, by the field, for job `id` of `jobs` or for a new one. */
export const issuesOf = (jobs: Jobs, id: string | undefined, words: Pick<JobWords, "name" | "does">): { readonly name?: string; readonly does?: string } => {
  const { name, does } = tidyWords(words)
  const other = ["Commander", ...jobs.filter((job) => job.id !== id).map(({ name }) => name)].find((other) => sameName(other) === sameName(name))
  const wrong = name === "" ? "Give the job a name." : name.length > jobLimits.name ? `Use ${jobLimits.name} characters or fewer. It has ${name.length}.`
    : other !== undefined ? `This crew already has a job called ${other}.` : undefined
  const missing = does === "" ? "Say what the job does. Its helper gets this word for word." : does.length > jobLimits.does ? `Use ${jobLimits.does} characters or fewer. It has ${does.length}.` : undefined
  return { ...(wrong && { name: wrong }), ...(missing && { does: missing }) }
}
/** The ID of a new job, which its commander names it by. No two are the same, so what a helper of a job that was deleted
 * found never counts for another one of that name. `chance` is from 0 up to 1. */
export const newJobId = (name: string, chance = Math.random()) => {
  const slug = name.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, "-").slice(0, 24).replace(/^-|-$/g, "")
  return `${slug || "job"}-${chance.toString(36).slice(2, 8).padEnd(6, "0")}`
}

/** What a person changes of a job. What is left out stays. The model "commander" lets the commander decide. */
export interface JobChange {
  /** What a job of their own is. It adds one that the crew doesn't have. */
  readonly words?: JobWords | undefined
  /** Whether they deleted it, which only a job of their own can be. */
  readonly gone?: boolean | undefined
  readonly on?: boolean | undefined
  readonly model?: Model | "commander" | undefined
  readonly effort?: Effort | undefined
}
/** Why a change of a job can't be, in the words that its page shows. `issues` has them by the field that is wrong. */
export type JobRefusal =
  | { readonly why: "built-in" | "unknown" | "always-set" | "effort-alone"; readonly refused: string; readonly issues?: undefined }
  | { readonly why: "words"; readonly refused: string; readonly issues: ReturnType<typeof issuesOf> }
/** `jobs` with `job` in the place of the one with its ID, or at the end. */
export const withJob = (jobs: Jobs, job: Job): Jobs => jobs.some(({ id }) => id === job.id) ? jobs.map((other) => other.id === job.id ? job : other) : [...jobs, job]
export const withoutJob = (jobs: Jobs, id: string): Jobs => jobs.filter((job) => job.id !== id)
/** `jobs` with the change to job `id`, or why that can't be. */
export const changeJob = (jobs: Jobs, id: string, { words, gone, on, model, effort }: JobChange): { readonly jobs: Jobs } | JobRefusal => {
  if ((words || gone) && !isOwn(id)) return { why: "built-in", refused: "This job belongs to every crew. Only its model can be changed, and whether it is on." }
  if (gone) return { jobs: withoutJob(jobs, id) }
  const issues = words ? issuesOf(jobs, id, words) : {}
  if (issues.name || issues.does) return { why: "words", refused: [issues.name, issues.does].filter(Boolean).join(" "), issues }
  const known = jobs.find((job) => job.id === id)
  const job: Job | undefined = words ? { ...known, id, on: known?.on ?? true, ...tidyWords({ name: words.name, does: words.does, may: words.may, starts: words.starts }) } : known
  if (job === undefined) return { why: "unknown", refused: "This crew has no such job any more. Reload the page." }
  if (model === "commander" && !mayDecide(id)) return { why: "always-set", refused: `The ${job.name} always runs on the model that is set here. Pick one.` }
  if (model === undefined && effort !== undefined && job.runs === undefined) return { why: "effort-alone", refused: "Pick a model first. Until then the commander decides the effort too." }
  const { runs: before, ...rest } = job
  const runs = model === "commander" ? undefined
    : model !== undefined ? pinned({ model, effort: effort ?? before?.effort ?? defaultEffort })
    : before && { ...before, effort: effort ?? before.effort }
  const changed: Job = { ...rest, on: on ?? job.on, ...(runs && { runs }) }
  return { jobs: withJob(jobs, changed) }
}

/** What a person changed of the usual crew before there is a conversation, by the ID of each job. */
export type JobChanges = Readonly<Record<string, JobChange>>
/** `jobs` with those changes. What wasn't changed stays as `jobs` has it, also when that is another crew by now. A change
 * that can't be, such as of a job that is gone, is left out. */
export const withChanges = (jobs: Jobs, changes: JobChanges): Jobs =>
  Object.entries(changes).reduce((jobs, [id, change]) => {
    const after = changeJob(jobs, id, change)
    return "refused" in after ? jobs : after.jobs
  }, jobs)

/** The job that a helper was started for, from its brief. Logs from before there were jobs only tell whether it tests. */
export const jobOf = (brief: Message | undefined): NonNullable<Message["job"]> => {
  if (brief?.job) return brief.job
  const { id, name, may } = builtInJobs.find(({ id }) => id === (brief?.testsOnly ? "tester" : "builder"))!
  return { id, name, may }
}
/** Whether a helper only reads and runs, so that nothing it changes is ever merged. */
export const onlyReads = (brief: Message | undefined) => jobOf(brief).may === "read"
