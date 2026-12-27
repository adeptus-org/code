import { Schema } from "effect"
import { FormAction, Query } from "@adeptus/core"
import { Asked, Exchange, May, Starts } from "./prompt"

// The reads behind the thread screen. The server answers them in `src/server/turns/threads.server.ts`; the
// browser reaches the same answers through each endpoint.

export const ThreadState = Schema.Literals(["running", "done", "failed", "stopped"])
export type ThreadState = typeof ThreadState.Type

/** How a turn may work, from least to most: plan reads and runs read-only commands; build also
 * edits files and runs what the agent's own automatic review lets through; full runs anything. */
export const Mode = Schema.Literals(["plan", "build", "full"])
export type Mode = typeof Mode.Type
/** The mode of the two that allows less. */
export const lesserMode = (a: Mode, b: Mode): Mode => Mode.literals.find((mode) => mode === a || mode === b)!
/** The existing default always refers to Claude Code, including in legacy logs. "opus" is
 * kept only so older logs still read; both it and "default" now run as Opus 5.6. */
export const Model = Schema.Literals(["default", "claude-opus-5-6", "opus", "claude-sonnet-5-6", "sonnet", "haiku", "gpt-6.3-astra", "gpt-6.2-sol"])
export type Model = typeof Model.Type
export const providerOf = (model: string) => model.startsWith("gpt-") ? "codex" : "claude"
export const Provider = Schema.Literals(["claude", "codex"])
export type Provider = typeof Provider.Type
/** What ran out of a plan, and until when. */
export const Out = Schema.Struct({
  /** The only models it ran out for. Without them, it did for all. */
  models: Schema.optional(Schema.Array(Model)),
  /** When it is back, by the clock. Missing when the agent didn't say. */
  until: Schema.optional(Schema.Finite),
})
export type Out = typeof Out.Type
/** A plan that ran out, and since when the server knows. */
export const Limit = Schema.Struct({ ...Out.fields, provider: Provider, since: Schema.Finite })
export type Limit = typeof Limit.Type
export const Limits = Schema.Array(Limit)
export type Limits = typeof Limits.Type
/** The Opus a turn runs on when it asks for the default, or for the retired "opus" alias. */
export const defaultOpus = "claude-opus-5-6" as const
export const pinnedModel = (model: Model): Model => model === "default" || model === "opus" ? defaultOpus : model
/** How hard the agent thinks. Codex stops at xhigh, so it runs "max" as xhigh. */
export const Effort = Schema.Literals(["low", "medium", "high", "xhigh", "max"])
export type Effort = typeof Effort.Type
export const defaultEffort = "medium" as const

/** A job that a helper can be started for. `crew.ts` has the ones that every crew has. */
export const Job = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** What it does, which its commander and the helper are told. */
  does: Schema.String,
  /** The commander can't start a helper for a job that is off. */
  on: Schema.Boolean,
  /** The model and effort that the person set. Without them the commander decides. */
  runs: Schema.optional(Schema.Struct({ model: Model, effort: Effort })),
  may: May,
  /** When it starts: when the commander decides, once after all the builders are done, or before the merge. */
  starts: Starts,
})
export type Job = typeof Job.Type
export const Jobs = Schema.Array(Job)
export type Jobs = typeof Jobs.Type

/** A command that must pass before a builder's work is merged. `ok` once it ran, with the first
 * line of its output that names an error if it failed. */
export const Check = Schema.Struct({ command: Schema.String, ok: Schema.optional(Schema.Boolean), error: Schema.optional(Schema.String) })
export type Check = typeof Check.Type

/** A builder's own worktree, and how far its newest work has come: merged as commit `detail`,
 * held back for the reason in `detail`, or with nothing to merge. */
export const Worktree = Schema.Struct({
  branch: Schema.String,
  state: Schema.Literals(["working", "merging", "merged", "held", "unchanged"]),
  detail: Schema.optional(Schema.String),
  /** The branch its work goes to. */
  target: Schema.optional(Schema.String),
  /** While it merges, all the checks. When it was held back, those that ran. */
  checks: Schema.optional(Schema.Array(Check)),
  /** Its work goes into the branch of its conversation, which only the person merges into the main branch. */
  helps: Schema.optional(Schema.Boolean),
  /** It commits on that branch itself, in the conversation's worktree, so nothing is merged. `merging` then only
   * means that the checks run. */
  shared: Schema.optional(Schema.Boolean),
})
export type Worktree = typeof Worktree.Type

/** A merge of a conversation into the main branch. */
export const ConversationMerge = Schema.Struct({
  /** The full commit. `git revert -m 1` undoes it. */
  commit: Schema.String,
  at: Schema.Finite,
  /** Whether it is still on the main branch: a reset can take it away. Missing while git wasn't asked yet. */
  on: Schema.optional(Schema.Boolean),
  added: Schema.optional(Schema.Finite),
  removed: Schema.optional(Schema.Finite),
  /** It changed which packages the project needs, so the main folder needs an install. */
  packages: Schema.optional(Schema.Boolean),
  /** The helpers that ended work between the merge before it and this one, and the lines each brought, once git has
   * told them. Only on the thread's own page. */
  crew: Schema.optional(Schema.Array(Schema.Struct({
    thread: Schema.String, end: Schema.Literals(["done", "fault", "stopped"]), added: Schema.optional(Schema.Finite), removed: Schema.optional(Schema.Finite),
  }))),
})
export type ConversationMerge = typeof ConversationMerge.Type

/** A conversation with a branch of its own, and how far that is from the main branch. */
export const Conversation = Schema.Struct({
  branch: Schema.String,
  /** The main branch, by its name. */
  target: Schema.optional(Schema.String),
  /** - `working`: somebody works on it, or waits for another helper. Also for a moment after the server started,
   *   after each turn and after checks that failed, until it is certain what follows
   * - `checking`: the crew is done, and the checks run
   * - `ready`: they passed, so the person can merge it
   * - `merging`: the person asked for that, and it isn't done yet. With a `why` while others are merged before it:
   *   its own checks haven't begun
   * - `held`: it has changes that aren't on the main branch, and nobody is on it. `why` says the reason
   * - `merged`: all it changed is on the main branch
   * - `unchanged`: it never changed anything */
  state: Schema.Literals(["working", "checking", "ready", "merging", "held", "merged", "unchanged"]),
  why: Schema.optional(Schema.String),
  /** Why the person's last Merge came to nothing, until something else happens. */
  refused: Schema.optional(Schema.String),
  /** The branch's newest commit, which `merge` sends back to say what the person was shown. */
  head: Schema.optional(Schema.String),
  /** Whether all in its worktree is committed. Missing, like `ahead`, until git has said it. */
  clean: Schema.optional(Schema.Boolean),
  /** How many commits it has that the main branch doesn't, and the other way around. These, and the lines with
   * what isn't committed yet, are missing until the server has asked git, soon after it started. */
  ahead: Schema.optional(Schema.Finite),
  behind: Schema.optional(Schema.Finite),
  added: Schema.optional(Schema.Finite),
  removed: Schema.optional(Schema.Finite),
  /** How many times in a row it wasn't ready. After three, the server waits for the person. */
  tries: Schema.Finite,
  /** When it was last checked. */
  checkedAt: Schema.optional(Schema.Finite),
  /** Why a job of the crew, such as a test, has still to pass before it can be merged. It is also the `why` when nothing
   * else holds it back. */
  needs: Schema.optional(Schema.String),
  /** The plan that ran out, when that is what it waits for. */
  limit: Schema.optional(Limit),
  /** The checks that ran when it failed. */
  checks: Schema.optional(Schema.Array(Check)),
  /** Oldest first. */
  merges: Schema.Array(ConversationMerge),
  /** Its helpers with commits that aren't in its branch, also deleted ones, so a merge leaves those out. */
  left: Schema.Array(Schema.String),
  /** Those and its helpers with files that aren't committed. Missing until everything was read, soon after the
   * server started, since nothing can be called over before. */
  loose: Schema.optional(Schema.Array(Schema.String)),
  /** The person doesn't want it for now. The branch stays. */
  away: Schema.optional(Schema.Boolean),
})
export type Conversation = typeof Conversation.Type

/** Merges the conversation that `thread` leads into the main branch. `head` is the commit the person was shown,
 * so a page that is behind can't merge anything else. It answers with the merge commit, or with "" when others are
 * merged before it or the checks run again first, because the main branch moved or because they failed before: then `conversation` says how
 * that goes. So it also takes one that is `held`, once nothing in its worktree is uncommitted. */
export const merge = FormAction.define({
  input: Schema.Struct({ thread: Schema.String, head: Schema.String }),
  success: Schema.String,
  error: Schema.String,
})
/** Puts the conversation that `thread` leads away, or takes it back. */
export const putAway = FormAction.define({
  input: Schema.Struct({ thread: Schema.String, to: Schema.Literals(["away", "back"]) }),
  success: Schema.Void,
  error: Schema.String,
})
/** Hides the tabs of `threads`, their IDs with a space between them, or brings them back. It changes nothing else.
 * `over` closes only those with nothing left to merge. */
export const closeTabs = FormAction.define({
  input: Schema.Struct({ threads: Schema.String, to: Schema.Literals(["closed", "over", "back"]) }),
  success: Schema.Void,
  error: Schema.String,
})
/** Changes one job in the crew of the conversation that `thread` leads, for the helpers that start from then on. Fields
 * that are left out stay as they are. The model "commander" lets the commander decide, which a tester's can't. */
export const setJob = FormAction.define({
  input: Schema.Struct({
    thread: Schema.String, job: Schema.String, on: Schema.optional(Schema.Literals(["on", "off"])),
    model: Schema.optional(Schema.Union([Schema.Literal("commander"), Model])), effort: Schema.optional(Effort),
  }),
  success: Schema.Void,
  error: Schema.String,
})
/** Adds a job of the person's own to the crew of the conversation that `thread` leads, or changes `job` there. Helpers that
 * were started for it go on as they began. What is wrong comes back by its field, or in `form`. It answers with the thread
 * whose page was open. */
export const saveJob = FormAction.define({
  input: Schema.Struct({
    thread: Schema.String, job: Schema.optional(Schema.String), name: Schema.String, does: Schema.String, may: May, starts: Starts,
    model: Schema.Union([Schema.Literal("commander"), Model]), effort: Schema.optional(Effort),
  }),
  success: Schema.String,
  error: Schema.Struct({ name: Schema.optional(Schema.String), does: Schema.optional(Schema.String), form: Schema.optional(Schema.String) }),
})
/** Deletes a job of the person's own from that crew. What waits for it goes on without it. */
export const dropJob = FormAction.define({ input: Schema.Struct({ thread: Schema.String, job: Schema.String }), success: Schema.String, error: Schema.String })
/** Makes the crew of the conversation that `thread` leads the usual one, which new conversations start with. */
export const keepCrew = FormAction.define({ input: Schema.Struct({ thread: Schema.String }), success: Schema.Void, error: Schema.String })
/** Makes `crew`, the jobs as JSON, the usual one before there is a conversation that has it. */
export const keepJobs = FormAction.define({ input: Schema.Struct({ crew: Schema.fromJsonString(Jobs) }), success: Schema.Void, error: Schema.String })
/** The checkout where a thread works. */
export const Place = Schema.Struct({
  path: Schema.String,
  /** The branch it is on now. Without one, its HEAD is detached at `commit`. */
  branch: Schema.optional(Schema.String),
  commit: Schema.optional(Schema.String),
  /** Whether it is the thread's own worktree. The main checkout is shared. */
  own: Schema.Boolean,
})
export type Place = typeof Place.Type
/** The branch, or where a checkout without one is. */
export const branchIn = ({ branch, commit }: Place) => branch ?? (commit === undefined ? "No branch" : "Detached at " + commit)

/** A decision an agent needs from the user, with the answers it offers. Only the server sets
 * `command`, one it held back: the recommended answer lets the agent run exactly that, once. */
export const Ask = Schema.Struct({
  question: Schema.String,
  recommended: Schema.String,
  others: Schema.Array(Schema.String),
  command: Schema.optional(Schema.String),
})
export type Ask = typeof Ask.Type

/** A step of a commander's plan, and the numbers of the steps it is based on, from 1. `done` is the
 * commander's word for a step that it does itself: a helper's step goes by what became of its work. */
export const PlanStep = Schema.Struct({ title: Schema.String, based_on: Schema.Array(Schema.Finite), done: Schema.optional(Schema.Boolean) })
export type PlanStep = typeof PlanStep.Type

/** A result that a commander expects from a helper, and when the helper said it was reached. */
export const Goal = Schema.Struct({ text: Schema.String, done: Schema.optional(Schema.Finite) })
export type Goal = typeof Goal.Type

/** What a helper did, and how it is doing. */
export const Pulse = Schema.Struct({
  /** When the server read it. */
  now: Schema.Finite,
  /** Its newest actions, oldest first, a letter for each: `r` for one that only reads or does something
   * else, `c` for a change, `o` for one outside its brief, `p` and `f` for a check that passed or failed. */
  bars: Schema.String,
  /** How many actions it took in all. */
  count: Schema.Finite,
  health: Schema.Struct({
    /** The last five are how its turn ended, for one that isn't at work. `Built` is a builder whose work still has to pass a test. */
    word: Schema.Literals(["Done", "In circles", "Off its brief", "Quiet", "Waiting", "Running low", "Steady", "Failed", "Stopped", "Not merged", "Not finished", "Built", "Finished"]),
    reason: Schema.String,
    /** The time the reason speaks of. */
    at: Schema.optional(Schema.Finite),
    /** The plan that it waits for. */
    limit: Schema.optional(Limit),
  }),
  /** How many of its newest actions go in circles, from the first failure on. */
  circles: Schema.optional(Schema.Finite),
  /** What its commander last wrote to it, after its job. */
  told: Schema.optional(Schema.Struct({ text: Schema.String, at: Schema.Finite })),
  /** The thread's `tokens` and `cached` by then. They grow while it works, which its summary on screen
   * only shows once that is read again. */
  tokens: Schema.optional(Schema.Finite),
  cached: Schema.optional(Schema.Finite),
})
export type Pulse = typeof Pulse.Type
export const Pulses = Schema.Record(Schema.String, Pulse)
export type Pulses = typeof Pulses.Type

/** One action of a helper, in words: a bar of its pulse. */
export const Act = Schema.Struct({
  /** Its place in everything the helper did, from 0. */
  number: Schema.Finite,
  kind: Schema.Literals(["read", "change", "check", "other"]),
  /** Whether it worked. Missing while it runs. */
  ok: Schema.optional(Schema.Boolean),
  /** What it did, such as "Changed", and to what: a file or a command. A command that ended has no verb. */
  verb: Schema.optional(Schema.String),
  code: Schema.String,
  at: Schema.optional(Schema.Finite),
  /** In seconds. */
  took: Schema.optional(Schema.Finite),
  added: Schema.optional(Schema.Finite),
  removed: Schema.optional(Schema.Finite),
  /** The first error of a check, and how many times in a row it has come. */
  error: Schema.optional(Schema.String),
  times: Schema.optional(Schema.Finite),
  /** How many of the files it changed its brief doesn't name. */
  outside: Schema.optional(Schema.Finite),
  turn: Schema.Finite,
  /** The step in its thread. */
  step: Schema.optional(Schema.String),
})
export type Act = typeof Act.Type

/** What the bars of a helper's pulse were, newest last. Read only while someone points at them. */
export class Actions extends Query.Service<Actions>()("harness/Actions", {
  args: { id: Schema.String },
  success: Schema.Struct({ now: Schema.Finite, acts: Schema.Array(Act) }),
  error: Query.TransportError,
}) {}

/** Who stopped a thread. The person stops a crew by stopping its commander. */
export const StoppedBy = Schema.Literals(["person", "crew", "commander"])
export type StoppedBy = typeof StoppedBy.Type

/** Where a helper is in the line of those that need the files of the conversation's worktree to stay still. */
export const InLine = Schema.Struct({
  /** 1 for the one that is next. */
  place: Schema.Finite,
  /** Whom it waits for: the one before it in the line, or else what `why` says. */
  thread: Schema.String,
  name: Schema.String,
  /** - `works`: that one works in the worktree now
   * - `waits`: that one waits too
   * - `stuck`: that one's work isn't finished, and somebody has to see to it
   * - `edits`: that one is the commander, whose worktree has uncommitted edits or is on something else
   * - `plan`: its own plan ran out, which `limit` tells, and `thread` is the commander */
  why: Schema.Literals(["works", "waits", "stuck", "edits", "plan"]),
  limit: Schema.optional(Limit),
})
export type InLine = typeof InLine.Type

export const ThreadSummary = Schema.Struct({
  id: Schema.String,
  /** The thread's name: the one it was given, or else its first prompt. */
  title: Schema.String,
  /** How its newest reply starts. */
  preview: Schema.optional(Schema.String),
  inactive: Schema.optional(Schema.Boolean),
  /** When it was started, and when its newest turn began and last did something. */
  created: Schema.optional(Schema.Finite),
  began: Schema.optional(Schema.Finite),
  updated: Schema.optional(Schema.Finite),
  /** Milliseconds its agent worked, over all turns, up to `workingSince` if that is set. An agent works
   * from when its CLI starts until it has answered, tools included. Waiting for a commit, for
   * background commands it left running, and for the merge and its checks is not work. A turn that ended
   * counts the longer of what its log and its agent say, so the total never goes back at its end. */
  worked: Schema.optional(Schema.Finite),
  /** Since when it works without a break. Only set while it does, so at any time `now` its total is
   * `worked + (workingSince === undefined ? 0 : now - workingSince)`. */
  workingSince: Schema.optional(Schema.Finite),
  /** Tokens it used over all turns, the running one included. Each call to the model counts everything
   * it read, so most of them are usually `cached`: read again from the cache. A turn that was cut short
   * before logs kept a running count adds none. `cached` is missing when a turn's log doesn't tell it. */
  tokens: Schema.optional(Schema.Finite),
  cached: Schema.optional(Schema.Finite),
  turns: Schema.Finite,
  state: ThreadState,
  /** The thread whose agent created this one. */
  parent: Schema.optional(Schema.String),
  /** How many threads are working for this one now. It continues when they finish. */
  helpers: Schema.optional(Schema.Finite),
  /** The start of what a helper was asked to do, which is all that a card shows of it. */
  brief: Schema.optional(Schema.String),
  /** What a helper was started for. */
  job: Schema.optional(Schema.Struct({ id: Schema.String, name: Schema.String })),
  /** Only a thread that another one started has these. `step` is the title of the commander's step it
   * does. Neither is known for a helper from before there were plans. */
  pulse: Schema.optional(Pulse),
  goals: Schema.optional(Schema.Array(Goal)),
  step: Schema.optional(Schema.String),
  /** Whether its turn only waits for commands it left running in the background. */
  waiting: Schema.optional(Schema.Boolean),
  /** Set while its turn waits in the line and hasn't begun. Its `state` is `running` then too. */
  inLine: Schema.optional(InLine),
  /** A builder in the conversation's worktree whose work isn't finished, and which isn't at work: it failed, was
   * stopped or didn't pass the checks. The line waits until it goes on or its work is set aside. */
  stuck: Schema.optional(Schema.Boolean),
  /** Its commander set its work aside, with the commit that took it back if there was any. */
  aside: Schema.optional(Schema.Struct({ at: Schema.Finite, commit: Schema.optional(Schema.String) })),
  /** Who stopped it and when, until its next turn. */
  stopped: Schema.optional(Schema.Struct({ by: StoppedBy, at: Schema.Finite })),
  /** Why its newest turn failed, in the agent's words. */
  failure: Schema.optional(Schema.String),
  /** The plan that ran out, if that is why. */
  limit: Schema.optional(Limit),
  /** What its agent asked the user, until they write to the thread again. */
  ask: Schema.optional(Ask),
  askedAt: Schema.optional(Schema.Finite),
  /** Its work on a branch of its own, which the server merges. */
  worktree: Schema.optional(Worktree),
  /** Only for a thread that leads a conversation with a branch of its own. */
  conversation: Schema.optional(Conversation),
  /** Whether it works in a worktree of its own. A helper that only tests does too, but has no `worktree`,
   * since nothing of it is merged. */
  apart: Schema.optional(Schema.Boolean),
  /** The thread in whose worktree it works, if that is another one's: a helper that only reads or tests in a
   * conversation with a branch of its own works where its commander does. */
  shares: Schema.optional(Schema.String),
  /** The person closed its tab, and since then it hasn't needed them and they haven't opened it or written to it. */
  closed: Schema.optional(Schema.Boolean),
  /** How the newest turn ran, which a follow-up starts from. */
  mode: Mode,
  model: Model,
  effort: Schema.optional(Effort),
})
export type ThreadSummary = typeof ThreadSummary.Type

/** The threads that wait for the user: those with an open question, and those that failed. A
 * helper's failure goes to the thread that created it, which decides what to do. */
export const needsYou = (threads: ReadonlyArray<ThreadSummary>) => threads.filter(({ ask, state, inactive, parent }) =>
  ask !== undefined || (state === "failed" && !inactive && !threads.some(({ id }) => id === parent)))

/** Whether an agent is signed in to its plan, or `unanswered` when it didn't say, which isn't a no. While someone signs in, `url` is the page to open:
 * Claude's shows a code to `paste` back here, and ChatGPT's asks for `code`. */
export const Account = Schema.Struct({
  state: Schema.Literals(["missing", "disconnected", "unanswered", "connecting", "connected"]),
  url: Schema.optional(Schema.String),
  code: Schema.optional(Schema.String),
  paste: Schema.optional(Schema.Boolean),
  error: Schema.optional(Schema.String),
})
export type Account = typeof Account.Type

const Providers = Schema.Struct({ claude: Schema.Boolean, codex: Schema.Boolean })
export type Providers = typeof Providers.Type
/** How each plan was when its agent was last asked. One that hasn't answered yet is missing. */
const PlanStates = Schema.Struct({ claude: Schema.optional(Account.fields.state), codex: Schema.optional(Account.fields.state) })
export type PlanStates = typeof PlanStates.Type
/** How a wide window is laid out: the threads in a sidebar, or the open one on the left and its crew or
 * its changes on the right. Each browser picks its own and keeps it in a cookie, so the server's first
 * page already has it. */
export const Layout = Schema.Literals(["sidebar", "sides"])
export type Layout = typeof Layout.Type
export const layoutCookie = "adeptus-code-layout"
export const layoutIn = (cookies: string | null): Layout =>
  (cookies ?? "").split(/;\s*/).includes(layoutCookie + "=sides") ? "sides" : "sidebar"

const repository = { project: Schema.String, providers: Providers, layout: Layout }
/** A thread page's read: its thread, and the one open beside it at `?with=`, if any. Both come in
 * one read so the server draws both panes, which a page without JavaScript needs. */
// A failed background refresh keeps the last screen. Missing panes are successful reads
// so the router can replace their composers even when the other pane is still live.
/** A helper's name and mark, for a commander's message box and its messages. */
export const HelperName = Schema.Struct({ id: Schema.String, title: Schema.String, model: Model, state: ThreadState, /** Whether it only waits in the line. */ waiting: Schema.optional(Schema.Boolean), /** When it last went on after the person had stopped it. */ again: Schema.optional(Schema.Finite), parent: Schema.String })
export type HelperName = typeof HelperName.Type

/** What a commander passed on to a helper from the person, in its own words, and what came of it.
 * It is `lost` when the helper was stopped, or the server restarted, before it read that.
 * `turn` is the commander's. */
export const Passed = Schema.Struct({
  turn: Schema.Finite, thread: Schema.String, at: Schema.Finite, text: Schema.String,
  /** The person's messages that it passes on: the turn of the commander that read each, and its ID if that turn was at work. */
  of: Schema.Array(Schema.Struct({ turn: Schema.Finite, id: Schema.optional(Schema.String) })),
  /** Whether the commander put it in other words than the person. */
  changed: Schema.Boolean,
  /** Whether the helper's step is ended for it. */
  cut: Schema.optional(Schema.Boolean),
  /** When the helper read it. */
  read: Schema.optional(Schema.Finite),
  state: Schema.Literals(["waiting", "working", "done", "held", "failed", "stopped", "lost"]),
})
export type Passed = typeof Passed.Type

/** A thread on screen: also what its newest turn was asked, the threads its prompts name, which of
 * the messages it got are a question and its answer, and its helpers that wait for the person, for
 * which it asks. `crewed` are all of its helpers. */
export const OpenThread = Schema.Struct({
  ...ThreadSummary.fields,
  /** The latest prompt, which the newest turn answers. */
  latest: Schema.String,
  place: Place,
  asked: Asked,
  others: Schema.Array(ThreadSummary),
  exchanges: Schema.Array(Exchange),
  asking: Schema.Array(ThreadSummary),
  crewed: Schema.Array(HelperName),
  /** Who is first in the line of its crew, and whom that one waits for. */
  line: Schema.Array(ThreadSummary),
  passed: Schema.Array(Passed),
  /** The jobs of its conversation's crew, which a helper shares with its commander. `usual` is whether new
   * conversations start with the same. */
  jobs: Schema.optional(Schema.Struct({ list: Jobs, usual: Schema.Boolean })),
  /** What the person wrote while it worked, which it hasn't read yet. `soon` once the running agent has it, and reads it at
   * its next step. With `cut`, its step is ended for it. The others wait for the turn to end, or, with `done`, for the helper that they are about. */
  queued: Schema.Array(Schema.Struct({ id: Schema.String, text: Schema.String, about: Schema.optional(Schema.String), cut: Schema.optional(Schema.Boolean), soon: Schema.optional(Schema.Boolean), done: Schema.optional(Schema.Boolean) })),
})
export type OpenThread = typeof OpenThread.Type

/** Something that happened in a crew. */
export const CrewEvent = Schema.Struct({
  /** The person `asked`, `answered`, `approved` or `refused`, and then nobody is `by`. A helper `asks`
   * the person something or `wants` to run a command. The commander `started` helpers, sent one `back`
   * after its work came to nothing, set one's work `aside`, or `passed` on what the person wrote. Threads send each other
   * a `question` and its `reply`, or one `missed` to answer. */
  kind: Schema.Literals(["question", "reply", "missed", "asked", "answered", "approved", "refused", "started", "wrote", "back", "passed", "asks", "wants", "held", "merged", "finished", "failed", "stopped", "aside"]),
  by: Schema.optional(Schema.String),
  to: Schema.Array(Schema.String),
  at: Schema.Finite,
  /** The turn behind it, counted from 1. */
  open: Schema.Struct({ thread: Schema.String, turn: Schema.Finite }),
  /** What was written, or why work wasn't merged. */
  text: Schema.optional(Schema.String),
  /** How many milliseconds the turn took until then, and whether that was more work on the same job. */
  took: Schema.optional(Schema.Finite),
  more: Schema.optional(Schema.Boolean),
  commit: Schema.optional(Schema.String),
  /** The first error that kept work from being merged, and how many times in a row it did. */
  error: Schema.optional(Schema.String),
  times: Schema.optional(Schema.Finite),
})
export type CrewEvent = typeof CrewEvent.Type

/** A commander and the helpers it started, oldest first, with what happened between them. */
export const CrewView = Schema.Struct({
  /** When the server read it. */
  now: Schema.Finite,
  lead: ThreadSummary,
  helpers: Schema.Array(ThreadSummary),
  /** What each one that runs a tool now does with it, by thread. */
  doing: Schema.Record(Schema.String, Schema.String),
  events: Schema.Array(CrewEvent),
  /** The commander's newest plan and report, if it has set them. */
  plan: Schema.Array(PlanStep),
  report: Schema.optional(Schema.Struct({ text: Schema.String, at: Schema.Finite })),
})
export type CrewView = typeof CrewView.Type
// The crew is that of the page's own thread, if it is in one.
const panes = { ...repository, plans: Schema.optional(PlanStates), limits: Schema.optional(Limits), beside: Schema.NullOr(OpenThread), crew: Schema.NullOr(CrewView) }
export const MissingThread = Schema.Struct({ ...panes, id: Schema.Null })
export const ThreadView = Schema.Union([
  Schema.Struct({ ...panes, ...OpenThread.fields }),
  MissingThread,
])
export type ThreadView = typeof ThreadView.Type

/** A thread's page: the thread, and the one beside it. */
export const pageArgs = { id: Schema.String, with: Schema.optional(Schema.String) }
export class Thread extends Query.Service<Thread>()("harness/Thread", {
  args: pageArgs,
  // Long enough for the live feed to check that a reload worked without reading again.
  staleTime: "5 seconds",
  success: ThreadView,
  error: Query.TransportError,
}) {}

export const DiffLine = Schema.Struct({
  sign: Schema.Literals([" ", "+", "-", "@"]),
  code: Schema.String,
  /** Its number in the file: as it is now, or for a removed line, as it was. */
  line: Schema.optional(Schema.Finite),
})
export type DiffLine = typeof DiffLine.Type

export const FileChange = Schema.Struct({
  path: Schema.String,
  added: Schema.Finite,
  removed: Schema.Finite,
  lines: Schema.Array(DiffLine),
  /** True when the diff was cut short for size. */
  cut: Schema.Boolean,
  /** True for a file the last commit doesn't have. */
  created: Schema.optional(Schema.Boolean),
  deleted: Schema.optional(Schema.Boolean),
})
export type FileChange = typeof FileChange.Type

export const Versions = Schema.Struct({ threads: Schema.Finite, tree: Schema.Finite, accounts: Schema.Finite, places: Schema.Finite })
export type Versions = typeof Versions.Type

/** A merge of a helper's work, with its commit in short. `on` is whether the main branch has it now, which only
 * git knows: a reset can take it away. */
export const Piece = Schema.Struct({ commit: Schema.String, at: Schema.optional(Schema.Finite), on: Schema.Boolean, added: Schema.Finite, removed: Schema.Finite })
export type Piece = typeof Piece.Type

export const HelperChanges = Schema.Struct({
  thread: Schema.String,
  files: Schema.Array(FileChange),
  /** For a conversation with a branch of its own, which helpers changed each of its files, by path. A file that
   * only its commander changed has none. */
  by: Schema.optional(Schema.Record(Schema.String, Schema.Array(Schema.String))),
  /** What a helper merged, oldest first: into the main branch, or into its conversation's. */
  pieces: Schema.optional(Schema.Array(Piece)),
  /** Set when `files` are merged: the newest commit they were merged as. Their lines aren't here, since
   * there can be many. `Merged` reads them. */
  merged: Schema.optional(Schema.String),
  /** Whether git can't tell any more what one of its merges changed. */
  lost: Schema.optional(Schema.Boolean),
})
export type HelperChanges = typeof HelperChanges.Type

/** What a helper merged, with its lines. What was merged up to `commit` never changes. */
export class Merged extends Query.Service<Merged>()("harness/Merged", {
  args: { thread: Schema.String, commit: Schema.String },
  staleTime: "10 minutes",
  success: Schema.Array(FileChange),
  error: Query.TransportError,
}) {}

/** The branch that work goes to. */
export const MainBranch = Schema.Struct({
  name: Schema.String,
  /** Whether git has said where every conversation stands, which takes a moment after the server starts. */
  read: Schema.Boolean,
  /** What its remote doesn't have, as of the last fetch or push: how many of the app's merges, and how many
   * commits in all. Missing without a remote. */
  unpushed: Schema.optional(Schema.Struct({ merges: Schema.Finite, commits: Schema.Finite })),
})
export type MainBranch = typeof MainBranch.Type

/** The repository the server runs in: its branch, its threads, newest first, and the working
 * tree's changes against HEAD, untracked files included. The shell reads it all at once, so the
 * server draws the Changes panel and its commit form in the first HTML, with or without JavaScript. */
export class Workspace extends Query.Service<Workspace>()("harness/Workspace", {
  staleTime: "1 minute",
  success: Schema.Struct({
    ...repository,
    versions: Versions,
    /** The main checkout. */
    checkout: Place,
    plans: PlanStates,
    /** The plans that ran out. */
    limits: Schema.optional(Limits),
    /** The usual crew, which a new conversation starts with. */
    usualJobs: Schema.optional(Jobs),
    threads: Schema.Array(ThreadSummary),
    /** The threads that `threads` leaves out, only in the layout without a sidebar, where each has a tab.
     * They have no more than that needs: nothing tells how they are doing. */
    older: Schema.optional(Schema.Array(ThreadSummary)),
    paths: Schema.Array(Schema.String),
    files: Schema.Array(FileChange),
    /** What each helper with its own worktree changed: what it hasn't merged yet, or else all it merged. */
    builders: Schema.Array(HelperChanges),
    /** Whether the server has read all of those, which takes a moment after it starts. */
    read: Schema.Boolean,
    /** The main branch, for the view of what is on it. */
    main: Schema.optional(MainBranch),
  }),
  error: Query.TransportError,
}) {}

/** The plans the agents run on, asked of each agent's own login. */
export class Plans extends Query.Service<Plans>()("harness/Plans", {
  success: Schema.Struct({ claude: Account, codex: Account }),
  error: Query.TransportError,
}) {}

/** Committing found no change against HEAD, say because another tab committed first. */
export class NothingToCommit extends Schema.TaggedError<NothingToCommit, { readonly brand: unique symbol }>()("NothingToCommit", {}, { httpApiStatus: 409 }) {
  get message() {
    return "There is nothing to commit."
  }
}

/** Committing was refused: a turn is still editing, or git itself said no, such as a hook. */
export class CommitRefused extends Schema.TaggedError<CommitRefused, { readonly brand: unique symbol }>()(
  "CommitRefused",
  { reason: Schema.String },
  { httpApiStatus: 409 },
) {
  get message() {
    return this.reason
  }
}

export const workspaceEndpoint = Query.endpoint(Workspace, { path: "/_data/workspace" })
export const plansEndpoint = Query.endpoint(Plans, { path: "/_data/plans" })
export const threadEndpoint = Query.endpoint(Thread, { path: "/_data/thread" })
export const mergedEndpoint = Query.endpoint(Merged, { path: "/_data/merged" })
export const actionsEndpoint = Query.endpoint(Actions, { path: "/_data/actions" })
