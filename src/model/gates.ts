import { Match } from "effect"
import { isOwn, jobOf } from "./crew"
import { briefOf } from "./health"
import type { Message } from "./prompt"
import type { Job, Jobs } from "./threads"
import type { Entry } from "./turn"

// What has to pass before a conversation with a branch of its own goes on: the jobs that start once the builders are
// done, such as a test, and those that start before the merge, such as a review. A job is known only by when it starts and
// what it may do, so one that a person adds works the same way. All of it comes from the logs, so a restart changes nothing.

/** After this many fails in a row the person decides. */
export const maxFails = 3

/** What a turn of a helper found in the worktree. */
export interface Look {
  /** When it got the worktree, and when it was over. */
  readonly at: number
  readonly ended: number
  /** The newest commit that it looked at. */
  readonly head: string
  /** `silent` is one that was to say pass or fail, and didn't. */
  readonly outcome: "pass" | "fail" | "silent"
  readonly text?: string
}

/** What each turn of a helper committed in the worktree that it shares, since its work was last set aside. */
export const rangesOf = (entries: ReadonlyArray<Entry>) => {
  let began = 0
  return entries.reduce<Array<{ readonly from: string; readonly to: string; readonly at: number }>>((ranges, { at, began: start, event }) => {
    began = start ?? began
    return event._tag === "aside" ? [] : event._tag === "worked" && event.from !== event.to ? [...ranges, { from: event.from, to: event.to, at: began + at * 1000 }] : ranges
  }, [])
}

/** What each turn of a helper found. One that reads says it itself. One that changes code passes once its work is
 * finished. A turn that was cut short found nothing. One that said nothing of a commit that the helper has judged before,
 * such as an answer to a question, leaves that verdict as it is. */
export const looksOf = (entries: ReadonlyArray<Entry>): ReadonlyArray<Look> => {
  const reads = jobOf(briefOf(entries)).may === "read"
  const looks: Array<Look> = []
  let began = 0
  let begun: { readonly at: number; readonly head: string } | undefined
  let said: { readonly ok: boolean; readonly text: string } | undefined
  /** The turn has ended. */
  const look = (ended: number) => {
    if (begun && !(reads && !said && looks.at(-1)?.head === begun.head))
      looks.push({ ...begun, ended, ...(!reads ? { outcome: "pass" } : said ? { outcome: said.ok ? "pass" : "fail", text: said.text } : { outcome: "silent" }) })
  }
  for (const { at: seconds, began: start, event } of entries) {
    began = start ?? began
    const at = began + seconds * 1000
    Match.value(event).pipe(
      Match.tags({
        prompt: ({ resumes }) => {
          begun = undefined
          // One that a restart cut short goes on with what it said.
          if (resumes?.restart !== true) said = undefined
        },
        begun: ({ head }) => { begun = { at, head } },
        worked: ({ to }) => { if (!reads && begun) begun = { ...begun, head: to } },
        verdict: ({ ok, text }) => { said = { ok, text } },
        done: ({ ok }) => { if (reads && ok) look(at) },
        landed: ({ ok }) => { if (!reads && ok) look(at) },
      }),
      Match.orElse(() => {}),
    )
  }
  return looks
}

/** A helper, as far as it matters here. */
export interface Crewed {
  readonly id: string
  readonly name: string
  readonly job: NonNullable<Message["job"]>
  /** Whether it works, waits for anything, or left work that isn't finished. */
  readonly busy: boolean
  /** Whether the person stopped it, and hasn't written since. */
  readonly barred: boolean
  readonly works: ReadonlyArray<{ readonly from: string; readonly to: string; readonly at: number }>
  readonly looks: ReadonlyArray<Look>
}

/** Where one of those jobs stands. */
export interface Gate {
  readonly job: Job
  /** `coming`: a helper is on it. `missing`: nobody has looked at the work as it is now. */
  readonly state: "passed" | "coming" | "failed" | "silent" | "missing"
  /** The helper that did this job last. */
  readonly helper?: Crewed | undefined
  readonly text?: string | undefined
  /** How many times in a row it failed, since the person last wrote. */
  readonly fails: number
}
export interface Gates {
  /** Whether a builder is at work, or isn't finished. */
  readonly building: boolean
  /** Whether any helper is. */
  readonly busy: boolean
  /** The newest commit of the builders, if they have work that isn't on the main branch, or of what changed code after them. */
  readonly work?: string | undefined
  readonly builders: ReadonlyArray<Gate>
  readonly merge: ReadonlyArray<Gate>
  /** The builders whose work hasn't passed the jobs after it. */
  readonly untested: ReadonlySet<string>
}

const builds = ({ job }: Crewed) => job.may === "change" && job.starts === "commander"

/** Where the jobs that are on stand. Of the time before `since`, when the conversation was last merged, nothing counts.
 * `written` is when the person last wrote. `still` says whether the branch has nothing new since a commit but the main
 * branch, `settled` whether it has nothing new but that and the work of jobs that change code before the merge, and `reviews` whether the jobs before the merge count at all: not in a conversation from before there were any of these.
 *
 * A job that changes code does its part once for the work of the others: what such jobs commit doesn't call for it again.
 * They go before the jobs that only read, which look at that too. So neither starts a round that never ends. */
export const gatesOf = (jobs: Jobs, crew: ReadonlyArray<Crewed>, { since, written, reviews, still, settled }: { readonly since: number; readonly written: number; readonly reviews: boolean; readonly still: (commit: string) => boolean; readonly settled: (commit: string) => boolean }): Gates => {
  const builders = crew.filter(builds).map((helper) => ({ helper, work: helper.works.filter(({ at }) => at > since).at(-1) }))
  const newest = builders.flatMap(({ work }) => work ?? []).sort((a, b) => a.at - b.at).at(-1)
  // What the jobs after them changed comes on top of that.
  const later = newest && [newest, ...crew.filter(({ job }) => job.may === "change" && job.starts === "builders").flatMap(({ works }) => works)].sort((a, b) => a.at - b.at).at(-1)!
  const looksAt = (id: string) => crew.filter(({ job }) => job.id === id).flatMap(({ looks }) => looks).filter(({ ended }) => ended > since).sort((a, b) => a.ended - b.ended)
  const gate = (job: Job, counts: (look: Look) => boolean): Gate => {
    const looks = looksAt(job.id)
    const last = looks.at(-1)
    const now = last && counts(last) ? last : undefined
    const helpers = crew.filter((helper) => helper.job.id === job.id)
    const order = (helper: Crewed) => helper.looks.at(-1)?.ended ?? 0
    const helper = helpers.find(({ busy }) => busy) ?? [...helpers].sort((a, b) => order(a) - order(b)).at(-1)
    // Those that said nothing are no fail, but don't end the row either.
    const row = looks.slice(looks.findLastIndex(({ outcome }) => outcome === "pass") + 1).filter(({ outcome, ended }) => outcome === "fail" && ended > written)
    return {
      job, helper, fails: row.length, text: now?.text,
      state: now?.outcome === "pass" ? "passed" : helper?.busy ? "coming" : now === undefined ? "missing" : now.outcome === "fail" ? "failed" : "silent",
    }
  }
  // What changes code goes first, so that what reads sees it.
  const on = (starts: Job["starts"]) => jobs.filter((job) => job.on && job.starts === starts).sort((a, b) => Number(a.may === "read") - Number(b.may === "read"))
  const after = on("builders")
  const passed = (at: number) => after.every(({ id }) => looksAt(id).some((look) => look.outcome === "pass" && look.at >= at))
  return {
    building: crew.some((helper) => builds(helper) && helper.busy), busy: crew.some(({ busy }) => busy), work: later?.to,
    builders: newest === undefined ? [] : after.map((job) => gate(job, ({ at }) => at >= (job.may === "read" ? later! : newest).at)),
    merge: !reviews ? [] : on("merge").map((job) => gate(job, ({ head }) => job.may === "read" ? still(head) : settled(head))),
    untested: new Set(builders.flatMap(({ helper, work }) => work === undefined || passed(work.at) ? [] : [helper.id])),
  }
}

/** What an agent said, with the period that it may have left out. */
export const sentence = (text = "") => text.trim() === "" || /[.!?…]$/.test(text.trim()) ? text.trim() : text.trim() + "."

export const unmetIn = (gates: ReadonlyArray<Gate>) => gates.find(({ state }) => state !== "passed")

/** Whether the helper of a job was started before the person changed what the job is. That one goes on as it began. */
const outdated = ({ job, helper }: Gate) => helper !== undefined && (helper.job.may !== job.may || (helper.job.does !== undefined && helper.job.does !== job.does))
const look = ({ job }: Gate) => job.starts === "merge" ? { done: "reviewed", noun: "review" } : { done: "tested", noun: "test" }
/** Why a conversation can't be merged before a job has passed. The first sentence says it in short. */
export const gateWords = (gate: Gate) => {
  const { job, state, helper, text, fails } = gate
  const { done, noun } = look(gate)
  const says = job.may === "change" ? `${job.name} hasn't done its part yet.`
    : state === "failed" ? `${isOwn(job.id) ? job.name : `Its ${noun}`} failed${fails >= maxFails ? ` ${fails} times in a row` : ""}. ${sentence(text)}`.trim()
    : `Not ${done} yet.` + (state === "silent" && helper ? ` "${helper.name}" ended without saying whether it passes.` : "")
  return `${says} To go on without it, turn off ${job.name} in Crew.`
}

/** What a commander is told of those jobs once they are due, which happens once for the same work. */
export const dueNote = (gates: ReadonlyArray<Gate>) => {
  const before = gates[0]?.job.starts === "merge"
  return (before ? "All of the work is in and passes the server's checks. " : "All the builders are done. ") +
    `Before ${before ? "the user can merge this conversation" : "their work counts as done"}, ${gates.length === 1 ? "this job has" : "these jobs have"} to pass:\n` +
    gates.map((gate) => ({ ...gate, helper: outdated(gate) ? undefined : gate.helper })).map(({ job, helper }) => `- ${job.name}: ` + (helper
      ? `send_message to "${helper.name}" (thread ${helper.id}), which did it before. Have it look only at what changed since.`
      : `create_thread with job "${job.id}".`)).join("\n") +
    "\nKeep the brief as small as the change. " + (before ? "" : "If a builder has more to do first, give it that instead: you are told again after it. ") + "The server says this once."
}

/** What a commander is told of a verdict, or of a turn that ended without one. */
export const verdictNote = (job: NonNullable<Message["job"]>, verdict: { readonly ok?: boolean | undefined; readonly text?: string | undefined }) => {
  if (verdict.ok === undefined) return "\n\nIt gave NO verdict, so this is no pass. Ask the same helper for it with send_message: it only has to call verdict, not do its job again."
  if (verdict.ok) return `\n\nVerdict: it passes. ${sentence(verdict.text)}`
  return `\n\nVerdict: it does NOT pass. ${sentence(verdict.text)}\nSend this to the helper that built it, or fix it yourself if you built it. ` + (job.starts === "merge"
    ? "You are told when to have this same helper look at the fix."
    : "In the same turn, ask this same helper with send_message to check only the fix: it waits in the line until the fix is in.")
}
/** What a commander is told after the last fail that it may see to by itself. */
export const failsNote = ({ job, fails }: Gate) =>
  `${job.name} failed this ${fails} times in a row, so the user decides now. Call ask_user in this turn: say what keeps failing, what was tried, and what you recommend. Give nobody more work on it before they have answered. The server starts nothing for it either.`
