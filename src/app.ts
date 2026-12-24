import { Context, Effect, Layer, Match, Option, Queue, Schema, Semaphore, Stream, SubscriptionRef } from "effect"
import { FormAction, Route, type QueryContext } from "@adeptus/core"
import { App, Form, NavigationStatus, Navigator, Page, RouterStatus } from "@adeptus/core/web"
import { type Line, type Mark, railOf, type Row, tallyOf } from "./model/events"
import { byHealth, fixable, foldedOf, groupsOf, heldReason, isIn, isShown, requestsOf, spentBy, tabsOf, tabState, tokenCount, tokenWords, took, troubleOf, untilNext, workedBy, workTime, type Crew, type Group, type Need, type Spent } from "./model/groups"
import { type Above, againText, canCheckAgain, changedBy, checksAgain, clock, distance, firstOf, holdOf, type Arrival, mainView, maxTries, mergeWords, type Places, placed, queues, resultFor, type Since, sinceOf, type Stands, standsOf, stillWords, unpushedWords } from "./model/main"
import { actions, Button, buttonLink, choice, choices, codeBlock, ConfirmDialog, Dialog, dialogForm, disclosure, Drawer, hint, HoverCard, icon, IconButton, iconLink, type IconName, keycap, menuGroup, nothingOpen, notice, notMerged, panelHead, Press, radio, spacer, split, Switch, tabs, TextField, TextInput, tile, type TileWords, toolbar, Tooltip, unseen } from "./design"
import { aboutJob, alsoOf, builtInJobs, changeJob, crewLimit, isAway, isOwn, issuesOf, jobLimits, mayDecide, newJobId, sameJobs, withChanges, type JobChange, type JobChanges, type JobWords } from "./model/crew"
import { backNote, limitFor, withBack } from "./model/limits"
import { firstSentence, markdown } from "./model/markdown"
import { goalsNow, isRun, stepNames, stepsOf, type PlannedStep } from "./model/plan"
import { Palette, PickBeside } from "./screens/palette/palette"
import { May, readPrompt, Starts, withoutOwnWords, type Asked as Prompted, type Due, type LineNotice, type Note, type Notice as HealthNotice, type Result, type Stopped } from "./model/prompt"
import { describeStep, doing, doingNow, editPreviews, isRefused, stepsSentence } from "./model/step"
import { backgroundCommands, Choice, LiveFeed, logEndpoint, Opened, SideTurn, Turn, type Landed, type Pane, type Status, type Step, type TurnReader, type ReadThread } from "./model/turn"
import {
  actionsEndpoint,
  CommitRefused,
  defaultEffort,
  defaultOpus,
  branchIn,
  closeTabs,
  type Conversation,
  type ConversationMerge,
  Effort,
  merge,
  mergedEndpoint,
  Model,
  needsYou,
  NothingToCommit,
  pinnedModel,
  Plans,
  plansEndpoint,
  Provider,
  providerOf,
  putAway,
  setJob,
  saveJob,
  dropJob,
  keepCrew,
  keepJobs,
  Jobs,
  type Limits,
  Thread,
  threadEndpoint,
  Workspace,
  workspaceEndpoint,
  type Account,
  type Act,
  type Ask,
  type CrewEvent, type CrewView,
  type FileChange,
  type Goal,
  type HelperChanges,
  type HelperName,
  type Job,
  type Layout,
  type Mode,
  type OpenThread,
  type Passed,
  type Place,
  type PlanStates,
  type Providers,
  type Pulse,
  type Pulses,
  type ThreadState,
  type ThreadSummary,
  type Versions,
  type Worktree,
} from "./model/threads"
import { Dictation, StopWhileRecording, tellPlan, VoiceBar, VoiceButton } from "./screens/voice/voice"
import { type Anchor, anchorAt, type Block, foldsAfter, isOpen, Left, nowhere, scrollFor } from "./screens/place/place"

/** The reads the browser fetches from the server; the generated entries wire them. */
export const queries = [workspaceEndpoint, threadEndpoint, plansEndpoint, actionsEndpoint, mergedEndpoint, logEndpoint] as const

/** `text`, with its advice to connect a plan as a link to that page. */
const linked = (ui: Page.TemplateUI, text: string) => {
  const [before, ...after] = text.split("Connect your plans")
  return after.length === 0 ? [text] : [before!, ui.el("a", { class: "connect-link", href: "/connect" }, "Connect your plans"), after.join("Connect your plans")]
}

// After a navigation the router focuses the element marked data-router-focus, so
// keyboard and screen reader users land on the new page instead of the body.
const focusHere = { tabindex: "-1", "data-router-focus": "" }

/** A prompt and how to run it: the composer's mode and model. */
const TurnInput = Schema.Struct({ prompt: Schema.Trim.check(Schema.isNonEmpty({ message: "Write a prompt." })), ...Choice })

/** Starts a turn on the server. The prompt travels in the POST body, never in a URL, and the
 * framework refuses submissions from other sites. It answers with the new turn's ID.
 * `crew` has the jobs of the new conversation as JSON. Without it, it starts with the usual ones. */
export const start = FormAction.define({ input: Schema.Struct({ ...TurnInput.fields, crew: Schema.optional(Schema.fromJsonString(Jobs)) }), success: Schema.String, error: Schema.String })

/** A follow-up, and the helper that it is about: the thread is that one's commander. */
const FollowUp = Schema.Struct({ ...TurnInput.fields, about: Schema.optional(Schema.String) })

/** Asks a follow-up in the thread of the page it is posted from. */
export const reply = FormAction.define({ input: FollowUp, success: Schema.String, error: Schema.String })

/** Asks a follow-up in the thread open beside the page's own, named by its `thread` field. Its
 * own contract, so each pane's composer shows only its own pending state and refusal. */
export const replyBeside = FormAction.define({
  input: Schema.Struct({ ...FollowUp.fields, thread: Schema.String }),
  success: Schema.String,
  error: Schema.String,
})

/** Sends the newest reply of thread `from` to thread `to`, where it arrives as a follow-up.
 * One contract for each direction, so each pane shows only its own sending and refusal. */
const Forward = Schema.Struct({ from: Schema.String, to: Schema.String })
export const sendBeside = FormAction.define({ input: Forward, success: Schema.String, error: Schema.String })
export const sendBack = FormAction.define({ input: Forward, success: Schema.String, error: Schema.String })

/** Stops the thread open beside the page's own, or a helper from its row in the crew view. */
export const stopBeside = FormAction.define({ input: Schema.Struct({ thread: Schema.String, turns: Schema.optional(Schema.String) }), success: Schema.Void, error: Schema.String })

/** Commits every change in the working tree with a message, from the Changes panel. It answers
 * with the new commit's short hash. */
export const commit = FormAction.define({
  input: Schema.Struct({ message: Schema.Trim.check(Schema.isNonEmpty({ message: "Write a commit message." })) }),
  success: Schema.String,
  error: Schema.Union([NothingToCommit, CommitRefused]),
})

/** Names the thread of the page it is posted from. */
export const rename = FormAction.define({
  input: Schema.Struct({
    title: Schema.Trim.check(
      Schema.isNonEmpty({ message: "Write a name." }),
      Schema.isMaxLength(120, { message: "Use 120 characters or fewer." }),
    ),
  }),
  success: Schema.String,
  error: Schema.String,
})

/** Deletes the thread of the page it is posted from, stopping its turn first. */
export const remove = FormAction.define({ input: Schema.Struct({}), success: Schema.Void, error: Schema.String })

/** Has a thread go on after its turn failed or its work wasn't merged. It names the turn, so a stale
 * page can't start another. */
export const retry = FormAction.define({
  input: Schema.Struct({ thread: Schema.String, turns: Schema.NumberFromString, model: Schema.optional(Model), effort: Schema.optional(Effort) }),
  success: Schema.String,
  error: Schema.String,
})

/** Stops the turn of the page it is posted from. */
export const stop = FormAction.define({ input: Schema.Struct({ turns: Schema.optional(Schema.String) }), success: Schema.Void, error: Schema.String })

/** Answers a thread's open question, named so that a stale page can't answer a newer one. A thread
 * that failed has none. `at` is when it was asked, so the page knows which of two alike it answered. */
export const answer = FormAction.define({
  input: Schema.Struct({ thread: Schema.String, question: Schema.String, command: Schema.optional(Schema.String), at: Schema.optional(Schema.String), prompt: Schema.Trim.check(Schema.isNonEmpty({ message: "Write an answer." })) }),
  success: Schema.String,
  error: Schema.String,
})

type Intent<Name extends string> = { readonly name: "intent"; readonly value: Name }

const titleOf = (prompt: string) => {
  const line = prompt.split("\n")[0]!.trim()
  return line.length > 80 ? line.slice(0, 79) + "…" : line
}

/** "claude-opus-5-5" reads "Claude Opus 5.5"; a trailing date stamp is dropped. */
const modelName = (id: string) => {
  if (providerOf(id) === "codex") return id.replace(/^gpt-/, "GPT-").replace(/-(astra|sol)$/, (_, name: string) => " " + name[0]!.toUpperCase() + name.slice(1))
  const parts = id.split("-").filter((part) => !/^\d{8}$/.test(part))
  const words = parts.filter((part) => !/^\d+$/.test(part)).map((word) => word[0]!.toUpperCase() + word.slice(1))
  const version = parts.filter((part) => /^\d+$/.test(part)).join(".")
  return [...words, version].filter(Boolean).join(" ")
}

const seconds = (value: number) => value.toFixed(1) + " s"

/** The panel open beside the page. The shell draws the changes, and a thread's page its crew: without a sidebar, `crew` are
 * its jobs, and with one its helpers. The crew
 * view, `now` or `history`, takes the conversation's place, or is a sheet on a phone. `map` was its address before. `thread` is
 * the left part of the layout without a sidebar, where a narrow window has room for one. */
const Panel = Schema.optional(Schema.Literals(["crew", "changes", "now", "history", "map", "thread"]))

/** The job in the crew whose form is open, or `new` for one that is being added. So its form opens without JavaScript, and Back closes it. */
const JobForm = Schema.optional(Schema.String)

/** What the shell and a thread's page have in their addresses. They are defined with these, and so are the links to a
 * thread below: those with `app.href` would need the whole app, which draws them. */
const shellSearch = { panel: Panel, details: Schema.optional(Schema.String) }
const threadPath = "/t/:id"
const threadParams = { id: Schema.String }
// The step whose inspector is open, so it can be shared and Back closes it.
// `manage` opens the rename or delete dialog from a link, so they work without JavaScript.
// `with` is a second thread, open beside this one.
const threadSearch = {
  step: Schema.optional(Schema.String),
  manage: Schema.optional(Schema.Literals(["rename", "delete"])),
  with: Schema.optional(Schema.String),
  panel: Panel,
  job: JobForm,
  // The helper that the message box writes about, in its commander's thread.
  about: Schema.optional(Schema.String),
  // Someone came here to write, so the message box takes the focus.
  write: Schema.optional(Schema.Literal("1")),
}
const threadRoute = Route.define({ params: Schema.Struct(threadParams), search: Schema.Struct(threadSearch) })
const addresses = Route.tree([{ path: "/", layout: Route.define({ search: Schema.Struct(shellSearch) }), children: [{ path: "t/:id", route: threadRoute }] }])

export const threadHref = (id: string, { turn, ...search }: { readonly panel?: "crew" | "changes" | undefined; readonly turn?: number | undefined; readonly about?: string | undefined; readonly step?: string | undefined; readonly write?: "1" | undefined } = {}): string =>
  addresses.href(threadRoute, { id }, { search }) + (turn ? "#turn-" + turn : "")
export const pairHref = (main: string, side: string): string => addresses.href(threadRoute, { id: main }, { search: { with: side } })

/** The room the window has. A phone shows one thing at a time, and only a wide window has room for a
 * panel beside the page. The server can't know, and a page without JavaScript never does, so there
 * the panel stays and nothing covers it. */
class Room extends Context.Service<Room, SubscriptionRef.SubscriptionRef<"phone" | "narrow" | "wide" | undefined>>()("harness/Room") {
  static readonly layer = Layer.effect(Room, SubscriptionRef.make<"phone" | "narrow" | "wide" | undefined>(undefined))
}
const followRoom = Page.ref<HTMLElement>()(() => Effect.flatMap(Room, (room) => {
  const phone = matchMedia("(max-width: 760px)")
  const narrow = matchMedia("(max-width: 1180px)")
  const read = () => (phone.matches ? "phone" as const : narrow.matches ? "narrow" as const : "wide" as const)
  return Stream.merge(Stream.fromEventListener(phone, "change"), Stream.fromEventListener(narrow, "change")).pipe(
    Stream.map(read),
    Stream.prepend([read()]),
    Stream.runForEach((now) => SubscriptionRef.set(room, now)),
  )
}))

// ---------------------------------------------------------------- Composer

/** `short` fits a card on a phone, and `start` is what the button there says. */
const modeOptions: ReadonlyArray<{ readonly value: Mode; readonly label: string; readonly icon: IconName; readonly about: string; readonly short: string; readonly start: string }> = [
  { value: "plan", label: "Plan", icon: "eye", about: "Reads files and runs read-only commands", short: "Reads only", start: "Start planning" },
  { value: "build", label: "Build", icon: "pencil", about: "Also edits files and runs commands. The agent's automatic review refuses risky ones", short: "Asks before risky commands", start: "Start building" },
  { value: "full", label: "Full", icon: "zap", about: "Runs any command without review, also outside the project", short: "Runs anything", start: "Start in Full" },
]
const modelOptions: ReadonlyArray<{ readonly value: Model; readonly label: string }> = [
  { value: defaultOpus, label: "Opus 5.6" },
  { value: "sonnet", label: "Sonnet 5.5" },
  { value: "haiku", label: "Haiku 5.5" },
  { value: "gpt-6.3-astra", label: "GPT-6.3 Astra" },
  { value: "gpt-6.2-sol", label: "GPT-6.2 Sol" },
]
const effortOptions: ReadonlyArray<{ readonly value: Effort; readonly label: string }> = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "XHigh" },
  { value: "max", label: "Max" },
]
const effortLabel = (effort: Effort) => effortOptions.find((option) => option.value === effort)!.label
/** How a past turn was asked to run. One from before turns recorded an effort has none. */
type Asked = Omit<Choice, "effort"> & Pick<ThreadSummary, "effort">
const modeLabel = (mode: Mode) => ({ plan: "plan mode", build: "build mode", full: "full access" })[mode]

const setup = (id: Provider) => (id === "claude" ? "Claude Code" : "Codex") + " isn't installed on this computer. Connect your plans to set it up."
/** Codex has no max, so a max carried over from a Claude thread shows as the xhigh it runs at. */
const effortOn = (model: Model, effort: Effort): Effort => (providerOf(model) === "codex" && effort === "max" ? "xhigh" : effort)

const effortItems = (ui: Page.TemplateUI, { at, form, model, effort, onEffort }: Pick<Parameters<typeof modelPicker>[1], "at" | "form" | "model" | "effort" | "onEffort">) =>
  effortOptions.filter(({ value }) => providerOf(model) === "claude" || value !== "max").map(({ value, label }) =>
    choice(ui, { id: at + "effort", name: "effort", value, label, chosen: value === effort, form, onChoose: onEffort, ...(value === defaultEffort && { note: "Default" }) }))

/** What stands beside a model whose plan ran out, such as "back at 16:40". */
const backOf = (model: Model, limits: Limits | undefined) => {
  const now = Date.now()
  const limit = limitFor(model, limits, now)
  return limit && backNote(limit, now)
}
/** Why a thread's newest turn failed, with when its plan is back if that ran out. */
const failureOf = ({ failure = "", limit }: Pick<ThreadSummary, "failure" | "limit">) => withBack(failure, limit, Date.now())

/** The model and how hard it thinks, in one button. */
const modelPicker = (ui: Page.TemplateUI, { at, form, model, effort, providers, limits, onModel, onEffort }: {
  readonly at: string
  /** The form that the choices go with, when it isn't the one around them. */
  readonly form?: string
  readonly model: Model
  readonly effort: Effort
  readonly providers: Providers
  /** The plans that ran out. */
  readonly limits: Limits | undefined
  readonly onModel: (model: Model) => Effect.Effect<void>
  readonly onEffort: (effort: Effort) => Effect.Effect<void>
}) =>
  choices(ui, { look: "flat", text: [unseen(ui, "Model: "), ui.el("span", { class: "name" }, modelOptions.find((option) => option.value === model)?.label ?? modelName(model)),
    ui.el("small", {}, unseen(ui, "Effort: "), effortLabel(effort))] },
    ...(["claude", "codex"] as const).map((id) => {
      const name = id === "claude" ? "Claude Code" : "Codex"
      return menuGroup(ui, name, ...(providers[id]
        ? modelOptions.filter((option) => providerOf(option.value) === id).map(({ value, label }) =>
          choice(ui, { id: at + "model", name: "model", value, label, chosen: value === model, form, onChoose: onModel, note: backOf(value, limits) ?? (value === defaultOpus ? "Default" : undefined) }))
        : [ui.el("a", { href: "/connect" }, "Set up " + name)]))
    }),
    menuGroup(ui, "Effort", ...effortItems(ui, { at, ...(form && { form }), model, effort, onEffort })))

/** Enter sends, and Shift+Enter starts a line. A touch keyboard has no Shift+Enter, so there Return
 * starts one. While a turn runs there is no button to send with, so Enter does nothing. */
const sendOnEnter = (event: KeyboardEvent) => Effect.sync(() => {
  const anyway = event.metaKey || event.ctrlKey
  if (event.key !== "Enter" || event.isComposing || event.shiftKey || event.altKey || (!anyway && matchMedia("(pointer: coarse)").matches)) return
  event.preventDefault()
  if (!event.repeat) (event.currentTarget as HTMLTextAreaElement).form?.querySelector<HTMLButtonElement>(".send")?.click()
})

/** Whom a commander's message box writes about. The page's address holds it, so a link can name a
 * helper, and it works without JavaScript. */
interface Addressing {
  readonly helpers: ReadonlyArray<HelperName>
  readonly helper: HelperName | undefined
  /** Whether the name stays once its message is sent. While a request waits, that would take the
   * message box's place, and the next message about the helper would answer it. */
  readonly stays: boolean
  /** This page with another helper named, or none. */
  readonly href: (helper?: string) => string
  /** The helper open beside its commander. The message box names it by itself. */
  readonly open: HelperName | undefined
}

/** Tells the message box which helper is open, and whether a message is being written: that one stays about what it was. */
const nameOpen = Page.ref<HTMLElement, { readonly draft: string | undefined; readonly opened: (writing: boolean) => Effect.Effect<void> }>()((write, { draft, opened }) => Effect.suspend(() => {
  const saved = draft === undefined ? undefined : Option.getOrUndefined(Option.flatMap(readStored("adeptus-code:draft:" + draft), decodeDraft))
  return opened(Boolean(write.querySelector("textarea")?.value || saved?.text))
}))

/** What is typed after an @, up to the caret. A name can have spaces. */
const mentionIn = (field: HTMLTextAreaElement) => /(?:^|\s)@((?:[^\s@][^\n@]*)?)$/.exec(field.value.slice(0, field.selectionStart))?.[1]

/** Focuses the text field at the bottom of a pane. */
const writeIn = (pane: Pane) =>
  document.querySelector<HTMLElement>(`[data-pane="${pane}"] .composer-area :is(textarea, input[name="prompt"]:not([type="hidden"]))`)?.focus()

const startWriting = Page.ref<HTMLElement>()(() => Effect.sync(() => writeIn("main")))

/** Naming a helper, also by a link on the same page, goes on to what to say about it. */
const writeNext = Page.ref<HTMLElement>()((chip) => Effect.sync(() => chip.closest(".write")?.querySelector("textarea")?.focus()))
const keepInView = Page.ref<HTMLElement, { readonly active: boolean }>()((option, { active }) => Effect.sync(() => {
  if (active) option.scrollIntoView({ block: "nearest" })
}))

/** A helper's name in a message or in the message box. */
const helperChip = (ui: Page.TemplateUI, helper: HelperName, ...end: ReadonlyArray<Page.TemplateNode>) =>
  [glyph(ui, helper, true), ui.el("span", {}, titleOf(helper.title)), ...end]

/** The model and effort picked for a thread's next message, until one runs on them. The message box shows them, and so
 * does the commander's row in its crew. `was` is what the thread ran on when they were picked. */
const PickedModel = Schema.Struct({ model: Schema.optional(Model), effort: Schema.optional(Effort), was: Schema.String })
type PickedModel = Omit<typeof PickedModel.Type, "was">
type RunsOn = Pick<Asked, "model" | "effort">
const picksKey = "adeptus-code:picks"
const decodePicks = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, PickedModel)))
const readPicks = () => Option.getOrElse(Option.flatMap(readStored(picksKey), decodePicks), () => ({}) as Readonly<Record<string, typeof PickedModel.Type>>)
const wasOn = ({ model, effort }: RunsOn) => [pinnedModel(model), effort].join(" ")
class Picks extends Context.Service<Picks, {
  readonly all: SubscriptionRef.SubscriptionRef<Readonly<Record<string, PickedModel>>>
  /** Picks for `box`: a thread's ID, or New thread's. `runs` is what that runs on until then. */
  readonly pick: (box: string, picked: PickedModel, runs: RunsOn) => Effect.Effect<void>
  /** Takes back what this tab picked before the page was loaded again, unless the thread ran on something else since. */
  readonly recall: (box: string, runs: RunsOn) => Effect.Effect<void>
}>()("harness/Picks") {
  static readonly layer = Layer.effect(Picks, Effect.gen(function* () {
    const all = yield* SubscriptionRef.make<Readonly<Record<string, PickedModel>>>({})
    const set = (box: string, picked: PickedModel) => SubscriptionRef.update(all, (each) => ({ ...each, [box]: { ...each[box], ...picked } }))
    return {
      all,
      pick: (box, picked, runs) => Effect.andThen(set(box, picked), Effect.sync(() => {
        const picks = readPicks()
        saveStored(picksKey, JSON.stringify({ ...picks, [box]: { ...picks[box], ...picked, was: wasOn(runs) } }))
        // The message box may not be on the page. Once it is, its draft would bring back what was picked with it.
        const key = "adeptus-code:draft:" + box
        Option.map(Option.flatMap(readStored(key), decodeDraft), (draft) => saveStored(key, JSON.stringify({ ...draft, ...picked })))
      })),
      recall: (box, runs) => Effect.suspend(() => {
        const { [box]: saved, ...others } = readPicks()
        if (saved === undefined) return Effect.void
        const { was, ...picked } = saved
        if (was === wasOn(runs)) return set(box, picked)
        saveStored(picksKey, JSON.stringify(others))
        return Effect.void
      }),
    }
  }))
}
const recallPicks = Page.ref<HTMLElement, { readonly id: string; readonly runs: RunsOn }>()((_, { id, runs }) => Effect.flatMap(Picks, ({ recall }) => recall(id, runs)))
/** What the person changed of the usual crew for the conversation that they are about to start. Like the draft of its
 * message it stays in this browser tab, until the conversation has started. */
const newCrewKey = "adeptus-code:crew:new"
const decodeChanges = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Struct({
  on: Schema.optional(Schema.Boolean), model: Schema.optional(Schema.Union([Schema.Literal("commander"), Model])), effort: Schema.optional(Effort),
  words: Schema.optional(Schema.Struct({ name: Schema.String, does: Schema.String, may: May, starts: Starts })), gone: Schema.optional(Schema.Boolean),
}))))
class NewCrew extends Context.Service<NewCrew, {
  readonly changes: SubscriptionRef.SubscriptionRef<JobChanges>
  readonly change: (job: string, change: JobChange) => Effect.Effect<void>
  /** Takes back what this tab changed before the page was left or loaded again. */
  readonly recall: Effect.Effect<void>
}>()("harness/NewCrew") {
  static readonly layer = Layer.effect(NewCrew, Effect.gen(function* () {
    const changes = yield* SubscriptionRef.make<JobChanges>({})
    return {
      changes,
      change: (job, change) => Effect.flatMap(
        SubscriptionRef.updateAndGet(changes, (each) => ({ ...each, [job]: { ...each[job], ...change } })),
        (all) => Effect.sync(() => { saveStored(newCrewKey, JSON.stringify(all)) })),
      recall: Effect.suspend(() => Option.match(Option.flatMap(readStored(newCrewKey), decodeChanges), {
        onNone: () => Effect.void,
        onSome: (saved) => SubscriptionRef.set(changes, saved),
      })),
    }
  }))
}
/** What the form of a job has, sent or not. */
const JobDraft = Schema.Struct({ name: Schema.String, does: Schema.String, may: May, starts: Starts, model: Schema.Union([Schema.Literal("commander"), Model]), effort: Effort })
type JobDraft = typeof JobDraft.Type
/** By the ID of the job, or `newJob`. */
type JobDrafts = Readonly<Record<string, JobDraft>>
const newJob = "new"
const jobsKey = (crew: string) => "adeptus-code:jobs:" + crew
const decodeJobs = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, JobDraft)))
/** What was typed in the forms of a crew's jobs and isn't saved. Closing a form by Escape or by going elsewhere keeps it,
 * in this browser tab, and only Cancel, Delete and saving it take it away. */
class Drafts extends Context.Service<Drafts, {
  /** By the crew: a thread's ID, or New thread's. */
  readonly all: SubscriptionRef.SubscriptionRef<Readonly<Record<string, JobDrafts>>>
  readonly keep: (crew: string, job: string, draft: JobDraft | undefined) => Effect.Effect<void>
  readonly recall: (crew: string) => Effect.Effect<void>
}>()("harness/JobDrafts") {
  static readonly layer = Layer.effect(Drafts, Effect.gen(function* () {
    const all = yield* SubscriptionRef.make<Readonly<Record<string, JobDrafts>>>({})
    return {
      all,
      keep: (crew, job, draft) => Effect.flatMap(
        SubscriptionRef.updateAndGet(all, (each) => {
          const { [job]: _, ...others } = each[crew] ?? {}
          return { ...each, [crew]: draft ? { ...others, [job]: draft } : others }
        }),
        ({ [crew]: kept = {} }) => Effect.sync(() => { saveStored(jobsKey(crew), Object.keys(kept).length ? JSON.stringify(kept) : "") })),
      recall: (crew) => Effect.suspend(() => Option.match(Option.flatMap(readStored(jobsKey(crew)), decodeJobs), {
        onNone: () => Effect.void,
        onSome: (saved) => SubscriptionRef.update(all, (each) => ({ ...each, [crew]: { ...saved, ...each[crew] } })),
      })),
    }
  }))
}
const recallJobs = Page.ref<HTMLElement, { readonly crew: string }>()((_, { crew }) => Effect.flatMap(Drafts, ({ recall }) => recall(crew)))

/** Once its message has started a conversation, New thread begins anew: with the usual crew and models. */
const forgetNew = Effect.sync(() => {
  const { [newDraft]: _, ...others } = readPicks()
  saveStored(picksKey, JSON.stringify(others))
  saveStored(newCrewKey, "")
  saveStored(jobsKey(newDraft), "")
})

/** What the next message of a thread runs on. One that last ran on "default" or the retired "opus" goes on with Opus 5.6. */
const runsNext = (picked: PickedModel | undefined, runs: RunsOn) => {
  const model = pinnedModel(picked?.model ?? runs.model)
  return { model, effort: effortOn(model, picked?.effort ?? runs.effort ?? defaultEffort) }
}

/** What New thread's message box asks where no crew stands beside it. */
const agentDoes = "What should the agent do?"

// The field's error and the button's pending state come from the form's status.
// The mode and model start from `choice`, the thread's last, until the user picks another;
// each thread draws its own composer, so a pick never carries over to another thread.
// `at` prefixes the ids, so two composers can share a page (two threads side by side).
const Composer = Page.component(
  {
    uses: { status: RouterStatus, room: Room, nav: Navigator, picks: Picks },
    follows: ({ status, room, picks }) => ({ start: status.form(start), reply: status.form(reply), replyBeside: status.form(replyBeside), room, picked: picks.all }),
    state: ({ at }: { readonly at: string }) => ({
      mode: null as Mode | null,
      // The helpers offered after an @, by what is typed of a name, and the one Enter picks.
      mention: null as { readonly typed: string; readonly active: number } | null,
      // The message that named a helper is sent, and the address still holds the name.
      sent: false,
      // The helper that was named because it is open.
      named: undefined as HelperName | undefined,
      // The open helper that the message box has heard of, so a name that was removed stays away.
      opened: undefined as string | undefined,
    }),
  },
  (
    props: {
      readonly at: string
      readonly intent: Intent<"start" | "reply" | "replyBeside">
      readonly placeholder: string
      readonly choice: Asked
      readonly thread?: OpenThread
      readonly about?: Addressing
      readonly providers: Providers
      readonly limits: Limits | undefined
      /** The Stop button's form and what it posts, while a turn runs. */
      readonly stop?: Intent<"stop" | "stopBeside"> & { readonly form: string }
    },
    { nav, picks },
    ui,
    { room, picked, ...forms },
  ) => {
    // The same composer starts a thread or answers in one; its form is the one it posts.
    const latest = forms[props.intent.value]
    // The router keeps a result by the page's path, so one from a thread that was beside before is
    // still here.
    const run = "input" in latest && "thread" in latest.input && latest.input.thread !== props.thread?.id ? { _tag: "Idle" as const } : latest
    const mode = ui.state.value.mode ?? props.choice.mode
    // A thread's message box has its ID, and so do the words spoken there and the model picked for it.
    const box = props.thread?.id ?? newDraft
    const { model, effort } = runsNext(picked[box], props.choice)
    const provider = providerOf(model)
    const pending = run._tag === "Pending"
    const issues = Form.field(run, { name: "prompt", id: props.at + "prompt" })
    const refused = run._tag === "Refused" ? run.error : run._tag === "Failed" ? run.message : ""
    const { label, icon: mark, start: starts } = modeOptions.find(({ value }) => value === mode)!
    const choose = {
      mode: (mode: Mode) => ui.state.update((s) => ({ ...s, mode })),
      model: (model: Model) => picks.pick(box, { model }, props.choice),
      effort: (effort: Effort) => picks.pick(box, { effort }, props.choice),
    }
    const textarea = () => document.getElementById(props.at + "write")?.querySelector("textarea")
    const { named } = ui.state.value
    const chosen = ui.state.value.sent ? undefined : props.about?.helper
    // By its name now: it can be renamed while it is named here.
    const helper = chosen ?? props.about?.helpers.find(({ id }) => id === named?.id) ?? named
    // `nameOpen` runs on every draw, and a new state draws again, so both keep the state when nothing changed.
    const name = (named: HelperName | undefined) => ui.state.update((s) => s.named?.id === named?.id ? s : { ...s, named })
    const opened = (writing: boolean) => ui.state.update((s) => {
      const open = props.about?.open
      return s.opened === open?.id ? s : { ...s, opened: open?.id, ...(!writing && { named: open }) }
    })
    const sent = (sent: boolean) => ui.state.update((s) => ({ ...s, sent }))
    /** Names a helper, or none, and goes on writing. */
    const address = (id?: string) => Effect.suspend(() => {
      if (!props.about) return Effect.void
      // One that the address doesn't hold goes without it.
      if (id === undefined && chosen === undefined) return Effect.andThen(name(undefined), Effect.sync(() => writeIn(props.at === "" ? "main" : "side")))
      const go = Effect.andThen(nav.go(props.about.href(id), { history: "replace" }), Effect.sync(() => writeIn(props.at === "" ? "main" : "side")))
      return id === undefined ? sent(true).pipe(Effect.andThen(go), Effect.ensuring(sent(false))) : Effect.andThen(sent(false), go)
    })
    const { mention } = ui.state.value
    const offer = (mention: { readonly typed: string; readonly active: number } | null) => ui.state.update((s) => ({ ...s, mention }))
    const found = mention === null ? [] : (props.about?.helpers ?? []).filter(({ title }) => {
      const [name, typed] = [titleOf(title).toLowerCase(), mention.typed.toLowerCase()]
      // Past the first word, it is a name only as long as it reads like one.
      return typed.includes(" ") ? name.startsWith(typed) : name.includes(typed)
    })
    const active = mention === null || found.length === 0 ? 0 : mention.active % found.length
    const pick = ({ id }: HelperName) => Effect.suspend(() => {
      const field = textarea()
      const typed = field && mentionIn(field)
      if (field && typed !== null && typed !== undefined) {
        field.setRangeText("", field.selectionStart - typed.length - 1, field.selectionStart, "end")
        field.dispatchEvent(new Event("input", { bubbles: true }))
      }
      return Effect.andThen(offer(null), address(id))
    })
    const step = (by: number) => offer({ typed: mention?.typed ?? "", active: (active + by + found.length) % found.length })
    const keys = (event: KeyboardEvent): Effect.Effect<void> => {
      if (found.length === 0 || event.isComposing) return sendOnEnter(event)
      const act = Match.value(event.key).pipe(
        Match.when("ArrowDown", () => step(1)),
        Match.when("ArrowUp", () => step(-1)),
        Match.whenOr("Enter", "Tab", () => pick(found[active]!)),
        // Handled here, so it doesn't also stop the turn.
        Match.when("Escape", () => offer(null)),
        Match.option,
      )
      if (Option.isNone(act)) return Effect.void
      event.preventDefault()
      return act.value
    }
    const said = notice(ui, linked(ui, refused || (props.providers[provider] ? "" : setup(provider))))
    const microphone = VoiceButton(ui, { key: "voice", id: props.at + "voice", box })
    const send = { id: props.at + "send", submit: true, busy: pending || !props.providers[provider], class: "send" }
    return ui.el(
      "div",
      {
        class: "composer",
        ref: keepDraft({
          id: box, turns: props.thread?.turns ?? 0, latest: props.thread?.latest ?? "", queued: props.thread?.queued ?? [], mode, model, effort,
          accepted: run._tag === "Succeeded" ? run.input.prompt : undefined,
          refused: run._tag === "Refused",
          // The one that is open keeps its name, for the next message about it.
          sent: Effect.andThen(name(props.about?.open), chosen && !props.about?.stays ? address() : Effect.void),
          about: named?.id,
          restore: ({ about, mode, model, effort }) => Effect.andThen(picks.pick(box, { model, effort }, props.choice), ui.state.update((s) => ({ ...s, mode, named: props.about?.helpers.find(({ id }) => id === about) }))),
        }),
      },
      ui.el("div", { class: "write", id: props.at + "write", ...(props.about && { ref: nameOpen({ draft: props.thread?.id, opened }) }) },
      ui.el("div", { class: "about" }, ...(helper ? [
        ui.el("input", { type: "hidden", name: "about", value: helper.id }),
        ui.el("span", { class: "helper-chip", key: helper.id, ...(chosen && { ref: writeNext() }) }, ...helperChip(ui, helper,
          ui.el("a", {
            href: props.about!.href(), "data-router-history": "replace", "aria-label": `Remove ${titleOf(helper.title)}`,
            on: { click: (event: MouseEvent) => Effect.suspend(() => {
              event.preventDefault()
              return address()
            }) },
          }, icon(ui, "x", { size: 12 })))),
      ] : [])),
      TextField(ui, { id: props.at + "prompt-field", name: "prompt", label: "Message", look: "flat", error: issues.issues.map((issue) => issue.message).join(" "), area: {
        rows: 1, required: true, placeholder: props.thread === undefined && room === "phone" ? agentDoes : props.placeholder,
        // A link that names a helper goes on to what to say about it.
        ...(chosen && { "data-router-focus": "" }),
        ...(found.length > 0 && { "aria-autocomplete": "list", "aria-controls": props.at + "mentions", "aria-activedescendant": `${props.at}mention-${active}` }),
        on: {
          keydown: keys,
          ...(props.about?.helpers.length && {
            input: (event: Event) => {
              const typed = mentionIn(event.currentTarget as HTMLTextAreaElement)
              return typed === undefined && mention === null ? Effect.void : offer(typed === undefined ? null : { typed, active: 0 })
            },
            blur: () => (mention === null ? Effect.void : offer(null)),
          }),
        },
      } })),
      ...(found.length > 0 ? [ui.el("div", { class: "menu mentions", key: "mentions", id: props.at + "mentions", role: "listbox", "aria-label": "Helpers" }, ...found.map((helper, index) =>
        ui.el("div", {
          key: helper.id, id: `${props.at}mention-${index}`, role: "option", "aria-selected": String(index === active), ref: keepInView({ active: index === active }),
          // The message box keeps the focus.
          on: { mousedown: (event: MouseEvent) => Effect.sync(() => event.preventDefault()), click: () => pick(helper) },
        }, ...helperChip(ui, helper))))] : []),
      VoiceBar(ui, { key: "voice-bar", id: props.at + "voice", box, first: props.thread === undefined, linked }),
      // A new thread on a phone has the whole screen, so every choice is on it.
      ...(props.thread === undefined && room === "phone" ? [ui.el("div", { class: "setup", key: "setup" },
        ui.el("div", { class: "setup-choices" },
          ui.el("div", { class: "modes", role: "radiogroup", "aria-label": "Mode" }, ...modeOptions.map(({ value, label, icon: mark, short }) =>
            radio(ui, { id: props.at + "mode", name: "mode", value, chosen: value === mode, class: "mode", onChoose: choose.mode },
              icon(ui, mark), ui.el("b", {}, label), ui.el("small", {}, short)))),
          ui.el("div", { class: "models", role: "radiogroup", "aria-label": "Model" },
            ...modelOptions.filter(({ value }) => props.providers[providerOf(value)]).map(({ value, label }) =>
              choice(ui, { id: props.at + "model", name: "model", value, label, icon: glyph(ui, { model: value, state: "done" }), chosen: value === model, note: backOf(value, props.limits), onChoose: choose.model })),
            ...(["claude", "codex"] as const).filter((id) => !props.providers[id]).map((id) =>
              ui.el("a", { key: id, class: "choice", href: "/connect" }, "Set up " + (id === "claude" ? "Claude Code" : "Codex"))))),
        said,
        ui.el("div", { class: "setup-end" },
          choices(ui, { look: "plain", text: ["Effort", ui.el("small", {}, effortLabel(effort))], group: "Effort" }, ...effortItems(ui, { at: props.at, model, effort, onEffort: choose.effort })),
          microphone,
          Button(ui, { ...send, look: "main", wide: true, icon: mark, text: pending ? "Starting…" : starts, attrs: props.intent })))] : [ui.el(
        "div",
        { class: "controls", key: "controls" },
        modelPicker(ui, { at: props.at, model, effort, providers: props.providers, limits: props.limits, onModel: choose.model, onEffort: choose.effort }),
        // They go to a next line together. The microphone is last: what stands before it changes when a turn
        // ends or words arrive, and it must stay under the pointer that is about to press it again.
        ui.el("div", { class: "ends", key: "ends" }, ...(props.stop !== undefined ? [
          ui.el("input", { key: "mode", type: "hidden", name: "mode", value: mode }),
          // Only once there is something to send.
          Button(ui, { ...send, key: "send", look: "text", text: [pending ? "Sending…" : "Send", hint(ui, "↵")], attrs: props.intent }),
          Button(ui, { key: "stop", id: props.at + "stop", submit: true, look: "stop", icon: "squareFill", text: ["Stop", hint(ui, "esc")], attrs: props.stop })]
          : [split(ui, "send",
            Button(ui, { ...send, look: "split", icon: mark, text: label, end: [hint(ui, "↵", true)],
              attrs: { "aria-label": pending ? "Starting" : `Send in ${label} mode`, ...props.intent } }),
            choices(ui, { look: "split", label: "Change mode", group: "Mode" }, ...modeOptions.map(({ value, label, icon, about }) =>
              choice(ui, { id: props.at + "mode", name: "mode", value, label, about, icon, chosen: value === mode, onChoose: choose.mode }))))]), microphone),
      ), said]),
    )
  },
)

// ---------------------------------------------------------------- Sidebar

const gear = Array.from({ length: 7 }, (_, tooth) =>
  [6, 8.6, 8.6, 6].map((r, i) => {
    const angle = (tooth + [0, .14, .46, .6][i]!) * 2 * Math.PI / 7
    return `${(r * Math.cos(angle)).toFixed(2)},${(r * Math.sin(angle)).toFixed(2)}`
  }).join(" "),
).join(" ")

const spin = Page.ref<HTMLElement>()((element, _, signal) => Effect.sync(() => {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)")
  let frame = 0
  const draw = (time: number) => {
    element.style.transform = `rotateY(${18 * Math.sin(time * .0007)}deg) rotateX(35deg) rotate(${time * .075}deg)`
    frame = requestAnimationFrame(draw)
  }
  const sync = () => {
    cancelAnimationFrame(frame)
    element.style.removeProperty("transform")
    if (!reduced.matches) frame = requestAnimationFrame(draw)
  }
  reduced.addEventListener("change", sync, { signal })
  signal.addEventListener("abort", () => cancelAnimationFrame(frame))
  sync()
}))

/** A gear for a thread a person started, goggles for a helper another thread created. It moves while
 * the thread works, unless `still`. */
const glyph = (ui: Page.TemplateUI, thread: Pick<ThreadSummary, "model" | "state"> & Partial<Pick<ThreadSummary, "parent" | "waiting" | "inLine">>, still = false) => {
  const provider = providerOf(thread.model)
  const helper = thread.parent !== undefined
  const working = thread.state === "running" && !thread.waiting && !thread.inLine
  const moving = working && !still
  return ui.el("span", { class: "glyph", role: "img", "aria-label": (provider === "claude" ? "Claude" : "Codex") + (working ? ", working" : ""), "data-provider": provider, ...(moving && { "data-moving": "" }) },
    ui.el("span", { class: helper ? "goggles" : "gear", key: String(moving), ...(moving && !helper && { ref: spin() }) },
      ui.svg("svg", { viewBox: "-10 -10 20 20", width: "16", height: "16", fill: "none", stroke: "currentColor", "stroke-width": "1.625", "stroke-linejoin": "round", "stroke-linecap": "round" },
        ...(helper
          ? [ui.svg("circle", { cx: "-4.8", r: "4" }), ui.svg("circle", { cx: "4.8", r: "4" }), ui.svg("path", { d: "M-8.8 0C-8 -8 8 -8 8.8 0" })]
          : [ui.svg("polygon", { points: gear }), ui.svg("circle", { r: "2.8" })]))),
  )
}

const waitingFor = ({ state, helpers = 0 }: ThreadSummary) =>
  helpers > 0 && state !== "running" ? `Waiting for ${helpers} ${helpers === 1 ? "helper" : "helpers"}` : ""

/** Whom a helper waits for before its turn begins. */
const lineWords = ({ inLine }: ThreadSummary) => inLine === undefined ? "" : withBack("Waiting for " + titleOf(inLine.name), inLine.limit, Date.now()).replace(/\.$/, "")
/** Why nobody in the line of a crew can start, above its helpers. */
const lineStill = (ui: Page.TemplateUI, crew: Parameters<typeof stillWords>[0]) => {
  const words = stillWords(crew)
  return notice(ui, words && [icon(ui, "hourglass", { size: 14 }), ui.el("span", {}, words)], { tone: "note", class: "line-still" })
}
/** The same at the end of its commander's thread, unless that works. What the commander itself asks is in its dock. */
const crewStill = (ui: Page.TemplateUI, thread: ReadThread) =>
  leadOf(thread) || thread.state === "running" || thread.ask ? [] : [lineStill(ui, { lead: thread, helpers: thread.line })]
/** What is said of work that the checks held back. A helper that commits on the conversation's branch has nothing to merge. */
const heldWords = (worktree: Pick<Worktree, "shared"> | undefined) => worktree?.shared ? "Not finished" : "Not merged"

/** The model as the picker names it, or else as its agent does. */
const modelLabel = (model: Model) => {
  const pinned = pinnedModel(model)
  return modelOptions.find(({ value }) => value === pinned)?.label ?? modelName(pinned)
}

/** A command whose words stay whole where they fit on a line. Left alone, a line can end inside
 * `--access`, which then reads as something else. */
const unbroken = (ui: Page.TemplateUI, command: string) =>
  command.split(/(\s+)/).map((part) => part.trim() === "" ? part : ui.el("span", { class: "whole" }, part))

/** Why the thread needs the person, in the few words a row has room for. */
const whyOf = (thread: ThreadSummary, need: Need) =>
  Match.value(need).pipe(
    Match.when("approval", () => "Wants to run a command"),
    Match.when("question", () => thread.ask?.question ?? ""),
    Match.when("failed", () => failureOf(thread) || "Turn failed"),
    Match.when("held", () => heldReason(thread.worktree?.detail).why),
    Match.exhaustive,
  )

/** How long `ms` is, in one unit. */
const ageOf = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return seconds < 60 ? `${seconds} s` : seconds < 7200 ? `${Math.floor(seconds / 60)} min` : `${Math.floor(seconds / 3600)} h`
}

/** Why a helper's health is what it is, with the time that belongs to it. */
const healthReason = ({ now, health: { word, reason, at, limit } }: Pulse) => {
  const age = at === undefined ? "" : ageOf(now - at)
  if (limit) return withBack(reason, limit, now).replace(/\.$/, "")
  return Match.value(word).pipe(
    Match.whenOr("Done", "Stopped", () => reason + (at === undefined ? "" : " at " + sentAt(at))),
    Match.whenOr("Not merged", "Not finished", () => heldReason(reason).why),
    Match.when("Quiet", () => `${reason} for ${age}`),
    Match.when("Steady", () => age && `${reason} ${age} ago`),
    Match.when("Waiting", () => age ? `${age}, ${reason[0]!.toLowerCase()}${reason.slice(1)}` : reason),
    Match.orElse(() => reason),
  )
}
const healthLine = (pulse: Pulse) => {
  const reason = healthReason(pulse)
  return pulse.health.word + (reason ? ", " + reason[0]!.toLowerCase() + reason.slice(1) : "")
}

const strips = {
  row: { most: 12, wide: 2.5, step: 5, high: 16 }, card: { most: 33, wide: 4, step: 9, high: 30 },
  panel: { most: 36, wide: 4, step: 9, high: 30 }, now: { most: 40, wide: 4, step: 9, high: 36 },
  // Beside the commander.
  part: { most: 28, wide: 4, step: 9, high: 32 },
}
const barHeights: Record<string, number> = { r: 0.28, c: 0.58, o: 0.58, p: 1, f: 1 }

/** Where the bars of a strip are. `tail` is how many places the wait or the silence after them takes. */
const stripOf = ({ now, bars, count, health: { word, at } }: Pulse, size: keyof typeof strips) => {
  const { most, wide, step } = strips[size]
  const tail = word === "Quiet" ? 10 : word === "Waiting" && at !== undefined ? Math.min(10, Math.floor((now - at) / 20_000)) : 0
  const drawn = bars.slice(-(most - tail))
  const slots = drawn.length + tail
  return { drawn, tail, slots, first: count - drawn.length, width: slots * step - (step - wide) }
}

/** A helper's newest actions, a bar for each. While it waits, a dot follows for every 20 seconds. When
 * it is quiet, a flat line does. Nothing is drawn for a helper that did nothing yet. `named` when what
 * is around it says how the helper is doing. */
const pulseStrip = (ui: Page.TemplateUI, pulse: Pulse, size: keyof typeof strips, named = false) => {
  const { wide, step, high } = strips[size]
  const { drawn, tail, slots, first, width } = stripOf(pulse, size)
  if (slots === 0) return []
  const middle = String(high / 2)
  return [ui.svg("svg", { class: "pulse", ...(named ? { "aria-hidden": "true" } : { role: "img", "aria-label": healthLine(pulse) }), width: String(width), height: String(high), viewBox: `0 0 ${width} ${high}` },
    ...[...drawn].map((bar, index) => {
      const tall = barHeights[bar]! * high
      // Its number in all that the helper did, so that a bar keeps its element while newer ones push it left.
      return ui.svg("rect", { key: String(first + index), "data-bar": bar, y: String((high - tall) / 2), width: String(wide), height: String(tall), rx: String(wide / 2), style: `transform: translateX(${index * step}px)` })
    }),
    ...(pulse.health.word === "Quiet" ? [ui.svg("rect", { key: "flat", "data-bar": "flat", x: String(drawn.length * step - 1), y: String(high / 2 - 0.75), width: String(width - drawn.length * step + 1), height: "1.5" })]
      : Array.from({ length: tail }, (_, index) => ui.svg("circle", { key: "dot" + index, cx: String((drawn.length + index) * step + wide / 2), cy: middle, r: "1.3" }))))]
}

/** The card of one bar: a line on what it was, the error of a check, and a line on when. */
interface BarWords {
  readonly verb: string
  readonly code: string
  /** Whether `code` is a file, whose name at its end matters most. */
  readonly file?: boolean
  readonly name?: string
  readonly end?: { readonly word: string; readonly bad: boolean } | undefined
  readonly lines?: { readonly added: number; readonly removed: number } | undefined
  readonly error?: string | undefined
  readonly when: ReadonlyArray<string>
  /** A file or a command at the end of `when`. */
  readonly after?: string | undefined
}
const ordinal = (count: number) => count + Match.value(new Intl.PluralRules("en", { type: "ordinal" }).select(count)).pipe(
  Match.when("one", () => "st"), Match.when("two", () => "nd"), Match.when("few", () => "rd"), Match.orElse(() => "th"))

const actWords = ({ kind, ok, verb = "", code, at, took: lasted, added = 0, removed = 0, error, times = 0, outside = 0 }: Act, now: number): BarWords => {
  const time = [
    ...(at === undefined || ok === undefined ? [] : [sentAt(at)]),
    ...(ok === undefined ? (at === undefined ? [] : [`${ageOf(now - at)} so far`]) : lasted === undefined ? [] : [lasted < 0.5 ? "under 1 s" : took(lasted)]),
  ].join(", ")
  return {
    verb, code, error, file: kind === "change" || /\bread(?:ing)?$/i.test(verb),
    end: ok === undefined ? undefined : kind === "check" ? { word: ok ? "passed" : "failed", bad: !ok }
      // Its bar isn't rose either. One that its turn's end cut short has no end of its own.
      : !ok && !verb && code ? { word: lasted === undefined ? "didn't finish" : "failed", bad: false } : undefined,
    lines: added || removed ? { added, removed } : undefined,
    when: [time, ...(times > 1 ? [ordinal(times) + " time with this error"] : []), ...(outside ? [`Its brief doesn't name ${outside === 1 ? "this file" : `${outside} of these files`}`] : [])].filter(Boolean),
  }
}

/** The wait or the silence at the end of a strip, as one piece. */
const tailWords = ({ now, health: { word, reason, at } }: Pulse, last: Act | undefined): BarWords => {
  const since = at === undefined ? "" : "Since " + sentAt(at)
  const age = at === undefined ? "" : ageOf(now - at)
  return Match.value(word).pipe(
    Match.when("Quiet", () => {
      const did = Match.value(last).pipe(
        Match.when({ kind: "change" }, () => "changing"), Match.when({ verb: "Read" }, () => "reading"),
        Match.when({ verb: undefined, code: (code) => code !== "" }, () => "running"), Match.orElse(() => undefined))
      return { verb: "No action for " + age, code: "", when: [since + (did ? ", after " + did : "")], after: did && last?.code }
    }),
    // The name of the thread it waits for stands out. Other reasons are plain words.
    Match.orElse(() => {
      const plain = /^For (?:an answer|an approval|the checks|background commands)$|^To start$/.test(reason)
      return { verb: "Waiting " + (plain ? reason[0]!.toLowerCase() + reason.slice(1) : "for"), code: "", ...(!plain && { name: reason.replace(/^For /, "") }), when: [[since, age].filter(Boolean).join(", ")] }
    }),
  )
}

const barCard = (ui: Page.TemplateUI, { verb, code, file, name, end, lines, error, when, after }: BarWords) => {
  const what = [...(verb ? [verb] : []), ...(code ? [ui.el("code", {}, ...(file ? code.split(/(?<=\/)/).flatMap((part, index) => index ? [ui.el("wbr", {}), part] : [part]) : [code]))] : []), ...(name ? [ui.el("b", {}, name)] : [])]
  return [
    ui.el("span", { class: "bar-what", ...(file && { "data-file": "" }) }, ui.el("span", {}, ...what.flatMap((part, index) => index ? [" ", part] : [part])),
      // Outside the words, which are cut after two lines.
      ...(end ? [ui.el("span", { class: "bar-end", ...(end.bad && { "data-bad": "" }) }, end.word)] : []), ...(lines ? counted(ui, lines.added, lines.removed) : [])),
    ...(error ? [ui.el("code", { class: "bar-error" }, error)] : []),
    ...(when.length ? [ui.el("small", {}, when.join(". "), ...(after ? [" ", ui.el("code", {}, after)] : []))] : []),
  ]
}
const barSaid = ({ verb, code, name = "", end, lines, error = "", when, after = "" }: BarWords) => [
  [verb, code, name, end?.word].filter(Boolean).join(" ") + (lines ? `, ${lines.added} added, ${lines.removed} removed` : ""), error.replace(/\.$/, ""), when.join(". ") + (after && " " + after)].filter(Boolean).join(". ")

/** Reads what the bars were while someone points at one, and again as the helper goes on. */
const readBars = Page.ref<HTMLElement, { readonly id: string }>()((_, { id }) =>
  Effect.flatMap(LiveFeed, ({ readActs }) => readActs(id).pipe(Effect.andThen(Effect.sleep("2 seconds")), Effect.forever)))

/** A helper's pulse, whose bars say what they were. It is one stop for the keyboard, and a link to the
 * action in its thread. On a phone, that thread lists them, and there it is only a picture. */
const PulseBars = Page.component(
  {
    uses: { feed: LiveFeed, room: Room },
    follows: ({ feed, room }) => ({ read: feed.acts, room }),
    state: () => ({
      // The number of the action, or the wait after them all.
      at: undefined as number | "tail" | undefined, open: false, moved: false,
    }),
  },
  ({ id, title, pulse, size }: { readonly id: string; readonly title: string; readonly pulse: Pulse; readonly size: "card" | "panel" | "now" | "part" }, _services, ui, { read, room }) => {
    const { at, open, moved } = ui.state.value
    const { step, wide } = strips[size]
    const { drawn, tail, slots, first, width } = stripOf(pulse, size)
    if (room === "phone") return ui.el("span", { class: "bars" }, ...pulseStrip(ui, pulse, size))
    const index = at === "tail" ? (tail ? drawn.length : -1) : at === undefined ? -1 : at - first
    // One that left the strip takes its card with it.
    const shown = index >= 0 && index < slots
    const acts = read?.id === id ? read.acts : []
    const act = shown && typeof at === "number" ? acts.find(({ number }) => number === at) : undefined
    const words = !shown ? undefined : at === "tail" ? tailWords(pulse, acts.at(-1)) : act && actWords(act, read!.now)
    const place = `${id}-${size}-bar`
    const set = (at: number | "tail" | undefined, more: { readonly open?: boolean; readonly moved?: boolean } = {}) => ui.state.update((s) => ({ ...s, at, ...more }))
    const pieceAt = (index: number) => index >= drawn.length && tail ? "tail" as const : first + Math.max(0, Math.min(drawn.length - 1, index))
    const point = (event: PointerEvent) => Effect.suspend(() => {
      const link = event.currentTarget
      if (event.pointerType === "touch" || !(link instanceof Element)) return Effect.void
      const { left, width: across } = link.getBoundingClientRect()
      const next = pieceAt(Math.floor(((event.clientX - left) / across * width + (step - wide) / 2) / step))
      return next === ui.state.value.at ? Effect.void : set(next, { moved: false })
    })
    const keys = (event: KeyboardEvent) => Effect.suspend(() => {
      const now = Math.max(0, index)
      const last = drawn.length - (tail ? 0 : 1)
      const to = Match.value(event.key).pipe(
        Match.when("ArrowLeft", () => Math.min(now, last) - 1), Match.when("ArrowRight", () => now + 1),
        Match.when("Home", () => 0), Match.when("End", () => last), Match.orElse(() => undefined))
      if (to === undefined || event.altKey || event.metaKey || event.ctrlKey) return Effect.void
      event.preventDefault()
      return set(pieceAt(Math.max(0, Math.min(last, to))), { open: true, moved: true })
    })
    return Tooltip(ui, {
      id: `bar-${size}-${id}`, host: "bars", class: "bar-card", open: open && words !== undefined, onOpenChange: (open) => ui.state.update((s) => ({ ...s, open })), anchor: `[id="${place}"]`,
      link: {
        href: threadHref(id, { turn: act?.turn, step: act?.step }), "aria-label": `Actions of ${title}. ${healthLine(pulse)}`,
        on: {
          pointermove: point, pointerenter: point, keydown: keys,
          pointerleave: ({ currentTarget }: Event) => currentTarget === document.activeElement ? Effect.void : set(undefined),
          focus: () => ui.state.value.at === undefined ? set(drawn.length ? first + drawn.length - 1 : "tail", { moved: false }) : Effect.void,
          blur: () => set(undefined, { open: false }),
        },
      },
      words: [
        ...(shown ? [ui.el("span", { class: "bar-at", id: place, key: "at", ref: readBars({ id }), style: `left: ${(index * step - (step - wide) / 2) / width * 100}%; width: ${(at === "tail" ? tail : 1) * step / width * 100}%` })] : []),
        ...pulseStrip(ui, pulse, size, true)],
      content: words ? barCard(ui, words) : [],
      // The tooltip describes the link once. This says what the arrows move to.
      end: [unseen(ui, moved && words ? barSaid(words) : "", true)],
    })
  },
)

const tiles = {
  question: { tone: "moss", mark: "question", label: "Question" },
  approval: { tone: "moss", mark: "terminal", label: "Approval" },
  failed: { tone: "rose", mark: "alert", label: "Turn failed" },
  held: { tone: "rose", mark: "notMerged", label: "Not merged" },
  checking: { tone: "neutral", mark: "gitMergeQueue", label: "Checking" },
  merged: { tone: "merged", mark: "gitMerge", label: "Merged" },
} as const satisfies Record<string, { readonly tone: TileWords["tone"]; readonly mark: IconName | "notMerged"; readonly label: string }>
type TileKind = keyof typeof tiles

/** The tile of a thread's state. `named` when no word beside it says the same. */
const stateTile = (ui: Page.TemplateUI, kind: TileKind, named = false) => {
  const { tone, mark, label } = tiles[kind]
  return tile(ui, { tone, mark: mark === "notMerged" ? notMerged(ui) : mark, label: named ? label : undefined })
}

/** The end of a row: what the thread is doing, or when it last did something. */
const rowState = (ui: Page.TemplateUI, thread: ThreadSummary, need: Need | undefined, pulse?: Pulse) => {
  if (need) return stateTile(ui, need, true)
  // A helper in trouble isn't done with, also between its turns.
  const strip = pulse && (thread.state === "running" || pulse.health.word === "Waiting" || (thread.state === "done" && unwell.includes(pulse.health.word))) ? pulseStrip(ui, pulse, "row") : []
  if (strip.length) return strip[0]!
  // Its commander sees to it: the mark says what happened, without the tile that calls the person.
  const trouble = troubleOf(thread)
  if (trouble === "held" || trouble === "failed") return ui.el("span", { class: "trouble" }, trouble === "held" ? notMerged(ui, heldWords(thread.worktree)) : icon(ui, "alert", { size: 14, label: "Turn failed" }))
  const words = (text: string) => ui.el("span", { class: "when" }, text)
  if (trouble) return words("Waiting")
  return Match.value(thread).pipe(
    Match.when({ state: "running", worktree: { state: "merging" } }, () => icon(ui, "gitMergeQueue", { size: 14, label: "Checking" })),
    Match.when(({ inLine }) => inLine !== undefined, () => words("Waiting")),
    Match.when({ state: "running", waiting: true }, () => words("Waiting")),
    Match.when({ state: "running" }, () => words("Working")),
    Match.when({ helpers: (count: number | undefined) => count !== undefined && count > 0 }, () => words("Waiting")),
    Match.when({ state: "stopped" }, () => words("Stopped")),
    Match.when({ worktree: { state: "merged", helps: undefined } }, () => ui.el("span", { class: "merged" }, icon(ui, "gitMerge", { size: 14, label: "Merged" }))),
    // A time without its day would read as today's.
    Match.orElse(({ updated }) => words(updated !== undefined && new Date(updated).toDateString() === new Date().toDateString() ? clockTime(updated) : "")),
  )
}

const plural = (count: number, one: string) => `${count} ${count === 1 ? one : one + "s"}`

/** What became of the thread, at the end of its card. */
const cardEnd = (ui: Page.TemplateUI, thread: ThreadSummary) => {
  const end = (tone: "fault" | "accent" | "plain", mark: Page.TemplateNode, head: string, line: Page.TemplateNode | string = "") =>
    [ui.el("div", { class: "card-end", "data-tone": tone }, mark, ui.el("div", {}, ui.el("strong", {}, head), ...(line ? [ui.el("span", {}, line)] : [])))]
  return Match.value(troubleOf(thread)).pipe(
    Match.when("held", () => {
      const { why, line } = heldReason(thread.worktree?.detail)
      return end("fault", notMerged(ui), heldWords(thread.worktree) + ", " + why[0]!.toLowerCase() + why.slice(1), line && ui.el("code", {}, line))
    }),
    Match.when("failed", () => end("fault", icon(ui, "alert"), "Turn failed", failureOf(thread))),
    Match.when("question", () => end("accent", icon(ui, "question"), "Question", thread.ask?.question)),
    Match.when("approval", () => end("accent", icon(ui, "terminal"), "Wants to run a command")),
    Match.orElse(() => Match.value(thread.worktree).pipe(
      Match.when({ state: "merging" }, () => end("plain", icon(ui, "gitMergeQueue"), "Checking its work")),
      Match.when({ state: "merged" }, ({ detail, helps }) => helps ? end("accent", icon(ui, "check"), "Finished") : end("accent", icon(ui, "gitMerge"), "Merged", detail)),
      Match.orElse(() => []),
    )),
  )
}

/** The words that call for someone to look at a helper. */
const unwell: ReadonlyArray<Pulse["health"]["word"]> = ["In circles", "Off its brief", "Quiet"]

/** How a helper is doing, and what its commander told it, at the end of its card. What became of a turn
 * that ended says more than its health, unless the helper goes in circles. */
const healthEnd = (ui: Page.TemplateUI, thread: ThreadSummary, pulse: Pulse) => {
  const bad = unwell.includes(pulse.health.word)
  const waits = pulse.health.word === "Waiting" && thread.state === "done" && troubleOf(thread) === undefined
  // Someone chose this, so it says more than what became of the work.
  const stopped = pulse.health.word === "Stopped" || pulse.health.word === "Built"
  if (!bad && !waits && !stopped && (thread.state !== "running" || thread.worktree?.state === "merging")) return cardEnd(ui, thread)
  return [ui.el("div", { class: "card-end", "data-tone": bad ? "fault" : "plain" }, ui.el("div", {}, ui.el("strong", {}, healthLine(pulse)),
    ...(pulse.told ? [ui.el("span", {}, "The commander wrote: " + pulse.told.text)] : [])))]
}

/** Remembers the helper whose row has keyboard focus. Its list doesn't fold it once it is done, which
 * would drop the focus. One in a list of done helpers is there already. */
const holding = (hold: (id: string | undefined) => Effect.Effect<void>) => ({
  focusout: ({ relatedTarget }: FocusEvent) =>
    relatedTarget instanceof Element && !relatedTarget.closest("li[data-helper]") ? hold(undefined) : Effect.void,
  focusin: ({ target }: Event) => Effect.suspend(() => {
    if (!(target instanceof HTMLElement) || !target.matches(":focus-visible")) return Effect.void
    return hold(target.closest("details, [data-done]") ? undefined : target.closest<HTMLElement>("li[data-helper]")?.dataset.helper)
  }),
})

/** How many of its goals a helper reached: a mark for each, or one bar when there are many. */
const goalCount = (ui: Page.TemplateUI, goals: ReadonlyArray<Goal>) => {
  const done = goals.filter((goal) => goal.done !== undefined).length
  return [
    goals.length > 6 ? ui.el("span", { class: "goal-bar", "aria-hidden": "true" }, ui.el("i", { style: `width: ${done / goals.length * 100}%` }))
      : ui.el("span", { class: "goal-marks", "aria-hidden": "true" }, ...goals.map((_, index) => ui.el("i", { ...(index < done && { "data-done": "" }) }))),
    ui.el("span", {}, `${done} of ${plural(goals.length, "goal")}`),
  ]
}
/** The same where it only shows. A helper from before there were goals has none. */
const goalsLine = (ui: Page.TemplateUI, { goals = [] }: ThreadSummary) => goals.length ? [ui.el("span", { class: "goals" }, ...goalCount(ui, goals))] : []

const goalItem = (ui: Page.TemplateUI, text: string, state: "done" | "now" | "next") =>
  ui.el("li", { "data-state": state }, state === "done" ? icon(ui, "check", { size: 14, label: "Done" }) : ui.el("i", { "aria-hidden": "true" }), ui.el("span", {}, text))

/** Draws the time again when its words change, and rests while the page is hidden. `own` when it goes by
 * this computer's clock. */
const keepTime = Page.ref<HTMLElement, { readonly now: number | undefined; readonly own: boolean; readonly wait: number | undefined; readonly set: (now: number) => Effect.Effect<void> }>()((element, { now, own, wait, set }) => Effect.suspend(() => {
  if (wait === undefined) return Effect.void
  const from = Date.now()
  const page = element.ownerDocument
  // Time went on while the feed was lost, so its own clock may already be past the change. What the
  // server says of the thread by then is drawn first.
  return Effect.sleep(own && now !== undefined ? Math.max(500, now + wait - from) : wait).pipe(
    Effect.andThen(Effect.suspend(() => page.hidden ? Stream.runDrain(Stream.fromEventListener(page, "visibilitychange").pipe(Stream.filter(() => !page.hidden), Stream.take(1))) : Effect.void)),
    Effect.andThen(Effect.suspend(() => set(own || now === undefined ? Date.now() : now + Date.now() - from))),
  )
}))

/** How long helpers worked and how many tokens they used. It goes on by itself while one works, from
 * `read`, the server's time, so that the browser first draws what the server did. It stands still while
 * the server can't be heard, which then tells the time again. `card` also says what
 * came from the cache, and `crew` whose sum it is. */
const SpentLine = Page.component(
  { uses: { feed: LiveFeed }, follows: ({ feed }) => ({ lost: feed.lost }), state: () => undefined as number | undefined },
  ({ spent, read, look = "row" }: { readonly spent: Spent; readonly read: number | undefined; readonly look?: "row" | "card" | "crew" }, _services, ui, { lost }) => {
    const ticked = ui.state.value
    const now = read === undefined ? ticked ?? lost : Math.max(read, ticked ?? 0)
    const worked = workedBy(spent, now)
    // The time is told in whole units, so a moment past the change is enough.
    const wait = spent.since.length === 0 || lost !== undefined ? undefined : now === undefined ? 0 : untilNext(worked) / spent.since.length + 20
    const said = (inWords: boolean) => [
      ...(worked || spent.since.length ? [workTime(worked, inWords) + (inWords || look !== "row" ? " of work" : "")] : []),
      ...(spent.tokens ? [tokenWords(spent.tokens, inWords)] : []),
      ...(look === "card" && spent.tokens && spent.cached ? [tokenCount(spent.cached, inWords) + " from the cache"] : []),
    ]
    const whose = look === "crew" ? "Helpers: " : ""
    return ui.el("span", { class: "spent", ref: keepTime({ now, own: read === undefined, wait, set: ui.state.set }) },
      ui.el("span", { "aria-hidden": "true" }, whose, ...said(false).flatMap((part, index) => [...(index ? [look === "card" ? ", " : " · "] : []), ui.el("span", {}, part)])),
      unseen(ui, whose + said(true).join(", ")))
  },
)
/** What `threads` spent by now, each with its newest pulse, whose tokens are newer than the thread's.
 * One that hasn't started shows nothing. */
const spentLine = (ui: Page.TemplateUI, threads: ReadonlyArray<readonly [ThreadSummary, Pulse | undefined]>, { read, ...more }: { readonly read?: number; readonly look?: "row" | "card" | "crew" } = {}) => {
  const spent = spentBy(threads.map(([{ worked, workingSince, tokens, cached }, pulse]) => ({ worked, workingSince, ...(pulse?.tokens === undefined ? { tokens, cached } : { tokens: pulse.tokens, cached: pulse.cached }) })))
  const times = [read, ...threads.map(([, pulse]) => pulse?.now)].filter((time) => time !== undefined)
  return spent ? [SpentLine(ui, { key: "spent " + (threads.length === 1 ? threads[0]![0].id : ""), spent, read: times.length ? Math.max(...times) : undefined, ...more })] : []
}

/** What a helper was started for, without what the server adds for its agent. */
const jobOf = (thread: ThreadSummary) => {
  const asked = readPrompt({ text: thread.prompt })
  return asked._tag === "Notes" ? withoutOwnWords(asked.notes[0]?.text ?? "") : thread.prompt
}

/** After a helper's own name, the job that it was started for. */
const jobName = (ui: Page.TemplateUI, { job }: Pick<ThreadSummary, "job">) => job === undefined ? [] : [ui.el("span", { class: "job-name" }, ", " + job.name)]

/** What the thread runs on, changed and took, and what became of it. `job` also says what a helper was started for. */
const threadCard = (ui: Page.TemplateUI, { thread, files }: Pick<ThreadsProps["threads"][number], "thread" | "files">, commander: string | undefined, pulse: Pulse | undefined, job = false) => {
  const about = pulse ? jobOf(thread) : thread.preview
  const spent = spentLine(ui, [[thread, pulse]], { look: "card" })
  const fact = (mark: Page.TemplateNode, ...content: ReadonlyArray<Page.TemplateNode | string>) => ui.el("div", { class: "fact" }, mark, ui.el("span", {}, ...content))
  return [
    ui.el("div", { class: "card-body" },
      ui.el("strong", {}, titleOf(thread.title), ...(job ? jobName(ui, thread) : [])),
      ...(about ? [ui.el("p", {}, about)] : []),
      ...(pulse && stripOf(pulse, "card").slots ? [PulseBars(ui, { key: "pulse", id: thread.id, title: titleOf(thread.title), pulse, size: "card" })] : []),
      ...goalsLine(ui, thread),
      fact(glyph(ui, thread, true), modelLabel(thread.model) + (commander === undefined ? "" : ", helping " + titleOf(commander))),
      ...(files?.length ? [fact(icon(ui, "fileDiff"), plural(files.length, "file"), ...changeCount(ui, files))] : []),
      ...(spent.length ? [ui.el("div", { class: "fact" }, icon(ui, "stopwatch"), ...spent)] : []),
    ),
    ...(pulse ? healthEnd(ui, thread, pulse) : cardEnd(ui, thread)),
  ]
}

/** On a phone, a finger held on a row opens the thread's details. */
const holdForDetails = Page.ref<HTMLElement, { readonly href: string }>()((row, { href }, _, signal) => Effect.flatMap(Navigator, (nav) => {
  const phone = matchMedia("(max-width: 760px)")
  let start: PointerEvent | undefined
  let held = false
  // Not in the stream below, which hears of a short touch only after its click.
  row.addEventListener("pointerdown", (event) => {
    held = false
    start = event.pointerType === "touch" && phone.matches ? event : undefined
  }, { signal })
  // The end of the touch would also click: that opens the thread, and takes the focus from its details.
  row.addEventListener("touchend", (event) => {
    if (held) event.preventDefault()
  }, { signal, passive: false })
  // Android's own menu for links, which the same touch opens.
  row.addEventListener("contextmenu", (event) => {
    if (start) event.preventDefault()
  }, { signal })
  const touches = Stream.fromEventListener<PointerEvent>(row, "pointerdown").pipe(Stream.map(() => start !== undefined))
  const ends = Stream.mergeAll([
    Stream.fromEventListener<PointerEvent>(row, "pointermove").pipe(Stream.filter((event) => start !== undefined && Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) > 10)),
    Stream.fromEventListener<PointerEvent>(row, "pointerup"),
    Stream.fromEventListener<PointerEvent>(row, "pointercancel"),
  ], { concurrency: "unbounded" }).pipe(Stream.map(() => false))
  return Stream.merge(touches, ends).pipe(
    Stream.switchMap((down) => (down ? Stream.fromEffect(Effect.sleep("500 millis")) : Stream.empty)),
    Stream.runForEach(() => Effect.suspend(() => {
      held = true
      return nav.go(href)
    })),
  )
}))

interface RowProps {
  readonly row: ThreadsProps["threads"][number]
  /** What the person must see to, on the thread that asks for it. */
  readonly asks?: Pick<Crew<ThreadsProps["threads"][number]>, "need" | "from">
  /** Whether it started other threads. They show below it, and say what they do themselves. */
  readonly leads: "no" | "open" | "closed"
  readonly commander: string | undefined
  readonly pulse?: Pulse | undefined
}

/** The newer of what the thread list says of a helper and what the feed told since. */
const newest = ({ id, pulse }: ThreadSummary, live: Pulses) => (live[id] && pulse && live[id].now > pulse.now ? live[id] : pulse)

/** A thread's link. Resting on it opens a card with more about the thread. On a phone, holding it does. */
const ThreadLink = Page.component(
  {
    uses: { status: RouterStatus, room: Room },
    follows: ({ status, room }) => ({ page: status.page, room }),
    state: () => false,
  },
  ({ row, asks, leads, commander, pulse }: RowProps, _services, ui, { page, room }) => {
    const { thread, href, beside } = row
    const need = asks?.need
    const resting = !need && (thread.waiting || (thread.state !== "running" && !thread.helpers))
    return HoverCard(ui, {
      id: "card-" + thread.id, class: "thread-card", open: ui.state.value, disabled: room === "phone", onOpenChange: ui.state.set,
      host: { class: "row-link", ref: holdForDetails({ href: row.details }) },
      link: {
        class: "thread-link",
        href,
        ...(need && { "data-need": need }),
        ...(resting && { "data-resting": "" }),
        ...((need || leads !== "no") && { "data-strong": "" }),
        ...(thread.worktree?.state === "merged" && !need && { "data-merged": "" }),
        ...(page.href.split("?")[0] === href ? { "aria-current": "page" as const } : {}),
      },
      words: [
        glyph(ui, thread),
        ui.el("span", { class: "words" },
          ui.el("span", { class: "title" }, titleOf(thread.title)),
          ...(need ? [ui.el("span", { class: "why" }, whyOf(asks!.from, need))] : [])),
        ...(leads === "open" && !need ? [] : [rowState(ui, thread, need, pulse)])],
      content: [
        ...threadCard(ui, row, commander, pulse, true),
        ui.el("div", { class: "card-actions" },
          ...(beside === undefined ? [] : [buttonLink(ui, { look: "flat", href: beside, icon: "columns", text: "Open beside", attrs: { on: { click: () => ui.state.set(false) } } })]),
          CopyLink(ui, { id: "copy-" + thread.id, href, place: "card" }))],
    })
  },
)

const linesOf = (files: ReadonlyArray<FileChange>, key: "added" | "removed") => files.reduce((total, file) => total + file[key], 0)
/** How many lines `files` gained and lost. */
const changeCount = (ui: Page.TemplateUI, files: ReadonlyArray<FileChange>) => counted(ui, linesOf(files, "added"), linesOf(files, "removed"))
/** How many characters those counts take, signs included. */
const changeDigits = (files: ReadonlyArray<FileChange>) =>
  [linesOf(files, "added"), linesOf(files, "removed")].reduce((total, lines) => total + (lines ? String(lines).length + 1 : 0), 0)
const counted = (ui: Page.TemplateUI, added: number, removed: number) => [
  ...(added ? [ui.el("span", { class: "add" }, `+${added}`)] : []),
  ...(removed ? [ui.el("span", { class: "del" }, `−${removed}`)] : []),
]

interface ThreadsProps {
  readonly project: string
  readonly branch: string
  readonly newHref: string
  readonly layout: Layout
  /** `beside` opens the thread next to the one on screen; there is none on the new-thread page.
   * `files` is what a helper changed in its own worktree: what it hasn't merged, or else what it did. `details` opens the
   * thread's details over this page. */
  readonly threads: ReadonlyArray<{ readonly thread: ThreadSummary; readonly href: string; readonly details: string; readonly beside?: string; readonly files?: ReadonlyArray<FileChange> }>
}

/** Moves the focus of an element that goes away to the one that `find` names for it. Make it once, outside a view: a new one at each
 * redraw forgets what had the focus. */
const followFocus = (find: (list: HTMLElement, last: Element) => HTMLElement | null) => Page.ref<HTMLElement>()((list, _, signal) => Effect.acquireRelease(Effect.sync(() => {
  let last: Element | undefined
  list.addEventListener("focusin", ({ target }) => { last = target instanceof Element ? target : undefined }, { signal })
  // A browser blurs what is removed or folded away, which isn't leaving it.
  list.addEventListener("focusout", () => queueMicrotask(() => { if (last?.checkVisibility() && !list.contains(document.activeElement)) last = undefined }), { signal })
  const changed = new MutationObserver(() => {
    // It falls to the page, or to the drawer around the list.
    if (last === undefined || last.isConnected || !document.activeElement?.contains(list)) return
    find(list, last)?.focus({ preventScroll: true })
  })
  changed.observe(list, { childList: true, subtree: true })
  return changed
}), (changed) => Effect.sync(() => changed.disconnect())).pipe(Effect.asVoid))
/** From a form that is done to what it did. */
const keepSaid = followFocus((part) => part.querySelector<HTMLElement>(".notice"))
/** From a row such as what a helper does now to the newest row of the same thread. */
const keepRow = followFocus((list, last) =>
  list.querySelector<HTMLElement>(`li[data-by="${CSS.escape(last.closest("li")?.dataset.by ?? "")}"] > a`) ?? list.querySelector<HTMLElement>("li > a"))
/** From a thread to its own row in another group of the sidebar, such as Recent once its crew is done. */
const keepThread = followFocus((list, last) =>
  last.id ? list.querySelector<HTMLElement>("#" + CSS.escape(last.id)) : list.querySelector<HTMLElement>(`[href="${CSS.escape(last.getAttribute("href") ?? "")}"]`))

const crewsKey = "adeptus-code:crews"
const decodeCrews = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Boolean)))

/** The crews the person opened or closed, by commander. The others open by themselves. This browser
 * remembers it. */
class Crews extends Context.Service<Crews, {
  readonly chosen: SubscriptionRef.SubscriptionRef<Readonly<Record<string, boolean>>>
  readonly remember: Effect.Effect<void>
  readonly choose: (lead: string, open: boolean) => Effect.Effect<void>
  /** The helper whose row has keyboard focus. Its crew's rows are drawn anew in another group. */
  readonly held: SubscriptionRef.SubscriptionRef<string | undefined>
}>()("harness/Crews") {
  static readonly layer = Layer.effect(Crews, Effect.gen(function* () {
    const chosen = yield* SubscriptionRef.make<Readonly<Record<string, boolean>>>({})
    return {
      chosen,
      held: yield* SubscriptionRef.make<string | undefined>(undefined),
      remember: Effect.suspend(() => Option.match(Option.flatMap(readStored(crewsKey), decodeCrews), {
        onNone: () => Effect.void,
        onSome: (saved) => SubscriptionRef.set(chosen, saved),
      })),
      choose: (lead, open) => SubscriptionRef.updateAndGet(chosen, (now) => ({ ...now, [lead]: open })).pipe(
        Effect.map((next) => saveStored(crewsKey, JSON.stringify(next))),
        Effect.asVoid,
      ),
    }
  }))
}

/** A thread with the helpers it started, on a tree line below it. */
const CrewRows = Page.component(
  {
    uses: { crews: Crews, status: RouterStatus, feed: LiveFeed },
    follows: ({ crews, status, feed }) => ({ chosen: crews.chosen, held: crews.held, page: status.page, live: feed.pulses }),
  },
  ({ crew: { lead, helpers, need, from, group } }: { readonly crew: Crew<ThreadsProps["threads"][number]> }, { crews }, ui, { chosen, held, page, live }) => {
    const { id, title } = lead.thread
    const busy = group === "needs" || group === "working"
    // A helper on screen is never hidden from the list by itself.
    const shown = ({ href }: typeof lead) => href === page.href.split("?")[0]
    // Neither is one with keyboard focus, which closing the list would drop.
    const open = chosen[id] ?? (busy || helpers.some(shown) || helpers.some(({ thread }) => thread.id === held))
    const doneOpen = chosen[id + ":done"] ?? false
    // Nobody leaves the list of those that are done while it is open, or rows would jump under the pointer.
    const { listed, done } = foldedOf(helpers, ({ thread }) => newest(thread, live)?.health.word, (helper) => !doneOpen && (shown(helper) || helper.thread.id === held))
    const list = "crew-" + id
    const row = (member: typeof lead, leads: RowProps["leads"], commander?: string) =>
      ui.el("div", { class: "row" },
        ThreadLink(ui, { row: member, ...(member === lead && { asks: { need, from } }), leads, commander, pulse: newest(member.thread, live) }),
        ...(member.beside === undefined ? []
          : [iconLink(ui, { class: "beside", href: member.beside, icon: "columns", label: "Open beside: " + titleOf(member.thread.title) })]),
        ...(leads === "no" ? [] : [Press(ui, {
          id: "fold-" + id, content: [String(helpers.length), icon(ui, open ? "chevronDown" : "chevronRight", { size: 12 })],
          attrs: { class: "fold js-only", "aria-expanded": String(open), "aria-controls": list, "aria-label": `${plural(helpers.length, "helper")} of ${titleOf(title)}`, on: { click: () => crews.choose(id, !open) } },
        })]),
      )
    if (helpers.length === 0) return ui.el("div", {}, row(lead, "no"))
    return ui.el("div", { class: "crew" },
      row(lead, open ? "open" : "closed"),
      ui.el("ul", { id: list, class: "helpers", "aria-label": "Helpers of " + titleOf(title), ...(!open && { "data-closed": "" }), on: holding((helper) => SubscriptionRef.set(crews.held, helper)) },
        ...listed.map((helper) => ui.el("li", { key: helper.thread.id, "data-helper": helper.thread.id }, row(helper, "no", title))),
        ...(done.length === 0 ? [] : [ui.el("li", { key: "done", class: "js-only" }, Press(ui, {
          id: "done-" + id, content: [icon(ui, doneOpen ? "chevronDown" : "chevronRight", { size: 12 }), `${done.length} done`],
          attrs: { class: "fold-done", "aria-expanded": String(doneOpen), on: { click: () => crews.choose(id + ":done", !doneOpen) } },
        }))]),
        ...done.map((helper) => ui.el("li", { key: helper.thread.id, "data-done": "", ...(!doneOpen && { "data-folded": "" }) }, row(helper, "no", title)))))
  },
)

/** The project's name, and New thread at the end. Search sits between them, in the shell. */
const Brand = (ui: Page.TemplateUI, props: ThreadsProps) =>
  ui.el(
    "p",
    { class: "brand" },
    ui.el("span", { class: "mark" }),
    ui.el("strong", { title: props.branch }, props.project),
    iconLink(ui, { class: "new-thread", href: props.newHref, icon: "plus", label: "New thread", attrs: { title: "New thread" } }),
  )

const groupNames: Record<Group, string> = { needs: "Needs you", working: "Working", recent: "Recent", inactive: "Inactive" }

/** The sidebar's links. On a phone the sidebar is the home screen. `end` goes below them. */
const ThreadList = (ui: Page.TemplateUI, props: ThreadsProps, ...end: ReadonlyArray<Page.TemplateNode>) => {
  const groups = groupsOf(props.threads)
  const rows = (crews: (typeof groups)[number]["crews"]) =>
    ui.el("ul", {}, ...crews.map((crew) => ui.el("li", { key: crew.lead.thread.id }, CrewRows(ui, { crew }))))
  return ui.el("div", { class: "threads", ref: keepThread() },
    ...(groups.length ? [] : [ui.el("p", { class: "empty" }, "No threads yet.")]),
    ...groups.map(({ name, crews }) => name === "inactive"
      ? disclosure(ui, { key: name, head: "group", words: [groupNames[name], ui.el("small", {}, String(crews.length))] }, rows(crews))
      : ui.el("section", { key: name, "aria-label": groupNames[name] },
        ui.el("h2", { class: "group" },
          groupNames[name],
          ...(name === "recent" ? [] : [ui.el("small", {}, String(crews.length))])),
        rows(crews))),
    ...end,
  )
}

interface ChangesProps {
  readonly shown: ShownChanges
  /** The uncommitted files of the main checkout, whoever made them. */
  readonly shared: ReadonlyArray<FileChange>
  readonly checkout: Place
  readonly intent: Intent<"commit">
  readonly merge: Intent<"merge">
}
/** Whose changes the panel shows. A helper has its own, unless it works in its commander's folder. A conversation
 * with a branch of its own has all that is on it. Any other commander has those of its helpers, above what is
 * uncommitted in the main checkout, and any other thread only that. `unread` is while the server still has
 * to read them, as after it starts. */
export type ShownChanges =
  | { readonly of: "helper"; readonly thread: ThreadSummary; readonly changes: HelperChanges | undefined; readonly unread: boolean }
  | { readonly of: "crew"; readonly helpers: ReadonlyArray<{ readonly thread: ThreadSummary; readonly changes: HelperChanges }>; readonly unread: boolean }
  | { readonly of: "conversation"; readonly thread: ThreadSummary; readonly conversation: Conversation; readonly files: ReadonlyArray<FileChange>; readonly unread: boolean
      /** Its helpers that changed each file, by path. */
      readonly by: Readonly<Record<string, ReadonlyArray<ThreadSummary>>>; readonly helpers: ReadonlyArray<ThreadSummary> }
  | { readonly of: "shares"; readonly thread: ThreadSummary; readonly lead: ThreadSummary | undefined }
  | { readonly of: "checkout" }
/** Picks what Changes shows for the thread `id`. Of a commander's helpers it lists only those that changed
 * something, first the ones whose work isn't merged. */
export const changesOf = (id: string | undefined, { threads, builders, read }: { readonly threads: ReadonlyArray<ThreadSummary>; readonly builders: ReadonlyArray<HelperChanges>; readonly read: boolean }): ShownChanges => {
  const thread = threads.find((thread) => thread.id === id)
  const by = new Map(builders.map((changes) => [changes.thread, changes]))
  const helpers = id === undefined ? [] : threads.filter(({ parent }) => parent === id)
  if (thread?.conversation) {
    const changes = by.get(thread.id)
    return { of: "conversation", thread, conversation: thread.conversation, helpers, files: changes?.files ?? [], unread: !read && !changes?.files.length,
      by: Object.fromEntries(Object.entries(changes?.by ?? {}).map(([path, ids]) => [path, ids.flatMap((id) => threads.find((thread) => thread.id === id) ?? [])])) }
  }
  if (thread?.shares !== undefined) return { of: "shares", thread, lead: threads.find(({ id }) => id === thread.shares) }
  if (thread?.apart) {
    const changes = by.get(thread.id)
    return { of: "helper", thread, changes, unread: !read && !changes?.files.length }
  }
  if (helpers.length === 0) return { of: "checkout" }
  const changed = helpers.flatMap((thread) => {
    const changes = by.get(thread.id)
    return changes && (changes.files.length > 0 || changes.lost) ? [{ thread, changes }] : []
  })
  return { of: "crew", unread: !read, helpers: changed.sort((a, b) =>
    Number(a.changes.merged !== undefined) - Number(b.changes.merged !== undefined) || (b.thread.created ?? 0) - (a.thread.created ?? 0)) }
}
/** The files that the count on the Changes button stands for. Those of the main checkout belong to no thread,
 * so they never count. */
export const countedIn = (shown: ShownChanges): ReadonlyArray<FileChange> =>
  shown.of === "helper" ? shown.changes?.files ?? [] : shown.of === "conversation" ? shown.files : shown.of === "crew" ? shown.helpers.flatMap(({ changes }) => changes.files) : []
/** What stands above the uncommitted files of the main checkout. */
export const sharedWords = (count: number, checkout: Place) =>
  `${count === 0 ? "No uncommitted files" : plural(count, "uncommitted file")} ${checkout.branch === undefined ? "in the main checkout, detached" + (checkout.commit ? " at " + checkout.commit : "") : "on " + checkout.branch}, shared by all threads here`

/** What takes the commit form's place for a builder's changes, which the server merges itself. */
const mergeStatus = (ui: Page.TemplateUI, { branch, state, detail, helps, shared }: Worktree) =>
  ui.el(
    "div",
    { class: "commit" },
    notice(ui,
      Match.value(state).pipe(
        Match.when("working", () => shared ? `On ${branch}, which it shares with the others. It is finished once it has committed its work and the checks pass.` : `On ${branch}. Its commits are merged when a turn finishes and the checks pass.`),
        Match.when("merging", () => shared ? "Running the checks…" : "Running the checks, then merging…"),
        Match.when("merged", () => helps ? `Finished. Its work is in the conversation's branch${detail ? " as " + detail : ""}.` : `Merged as ${detail ?? "a new commit"}.`),
        Match.when("held", () => `${heldWords({ shared })}. ${detail ?? ""}`),
        Match.when("unchanged", () => shared ? "Finished without a change." : "Finished with nothing to merge."),
        Match.exhaustive,
      ),
      { tone: state === "held" ? "fault" : "ok", class: "merge-said" }),
  )

/** Two helpers can have changed the same file. */
const fileCount = (files: ReadonlyArray<FileChange>) => (files.length ? plural(new Set(files.map(({ path }) => path)).size, "file") : "")
const committed = (commit: string, checkout: Place) => `Committed ${commit} ${checkout.branch === undefined ? "on no branch" : "on " + checkout.branch}.`
/** Closes a drawer that the URL opened. It goes Back when the page without it is the entry before, so
 * Back never reopens it, and replaces the URL otherwise, as after opening a shared link. */
const closeTo = (nav: Navigator["Service"], closed: string) => Effect.suspend(() => {
  // ADEPTUS-WORKAROUND: Navigator.urlAt also gives entries of an earlier page load, though it says it
  // doesn't. Back to one of those loads the page again, which loses the focus. Fixed after 0.7.1, by
  // Adeptus commit 7b0b5d0d.
  const before = window.navigation?.entries()[(window.navigation.currentEntry?.index ?? 0) - 1]?.sameDocument === false ? Option.none<URL>() : nav.urlAt(-1)
  return Option.isSome(before) && before.value.pathname + before.value.search === closed
    ? nav.back
    : nav.go(closed, { history: "replace" })
})

/** `href` with one more field. The shell's own fields aren't in the types of its pages. */
const withField = (href: string, name: "panel" | "details", value: string) => href + (href.includes("?") ? "&" : "?") + name + "=" + encodeURIComponent(value)
const panelHref = (href: string, panel: "crew" | "changes") => withField(href, "panel", panel)

/** The top of the panel beside a page. A thread without a crew has only its changes, and a sheet shows
 * one panel, so neither has tabs. */
const sidePanelHead = (ui: Page.TemplateUI, { shown, count = "", beside, ...hrefs }: { readonly shown: "crew" | "changes"; readonly count?: string; readonly beside?: Page.TemplateNode; readonly crew?: string; readonly changes?: string }, ...end: ReadonlyArray<Page.TemplateNode>) =>
  panelHead(ui, hrefs.crew === undefined ? [ui.el("h2", {}, shown === "crew" ? "Crew" : "Changes"), beside ?? ui.el("span", {}, count)]
    : [tabs(ui, { label: "Panels", items: (["crew", "changes"] as const).map((name) => ({
        href: hrefs[name]!, text: name === "crew" ? "Crew" : "Changes", current: name === shown, attrs: {
          key: name,
          // The other panel brings its own tabs, so focus moves to its button in the toolbar.
          on: { click: () => Effect.sync(() => document.querySelector<HTMLElement>(`.${name}-button`)?.focus()) },
        },
      })) })], ...end)

const changesLabel = (files: ReadonlyArray<FileChange>) => "Changes" + (files.length ? ", " + fileCount(files) : "")

/** The Changes panel where it has no room beside the page. The URL opens it, as it does the panel. */
const ChangesDrawer = Page.component(
  {
    uses: { nav: Navigator, status: RouterStatus, room: Room },
    follows: ({ status, room }) => ({ page: status.page, room }),
  },
  (props: ChangesProps & { readonly asked: boolean; readonly crewed: boolean; readonly closed: string; readonly thread: string | undefined; readonly sides: boolean }, { nav }, ui, { page, room }) => {
    const beside = new URLSearchParams(page.href.split("?")[1]).get("with")
    const phone = room === "phone"
    const open = props.asked && room !== undefined && (!props.sides || phone) && (room !== "wide" || (beside !== null && beside !== props.thread))
    return Drawer(ui, {
      id: "changes-drawer", title: "Changes", look: phone ? "tall" : "side", open, finalFocus: ".changes-button",
      onOpenChange: (next) => (next ? Effect.void : closeTo(nav, props.closed)),
      host: { ref: followRoom(), "data-room": room },
      content: ({ close }) => [
        sidePanelHead(ui, { shown: "changes", count: fileCount(countedIn(props.shown)), changes: panelHref(props.closed, "changes"), ...(props.crewed && !phone && { crew: panelHref(props.closed, "crew") }) },
          close("Close changes")),
        ...changesPanel(ui, "drawer", { ...props, phone }),
      ],
    })
  },
)

/** A thread's details, over the list or the thread itself. Only a phone opens it: elsewhere the row's
 * card and the menu beside the title hold the same. */
const DetailsSheet = Page.component(
  {
    uses: { nav: Navigator, room: Room, pick: PickBeside, feed: LiveFeed },
    follows: ({ room, feed }) => ({ room, live: feed.pulses }),
    // `leaving` is what the sheet shows while it slides away, and `after` what to do once it has.
    state: () => ({ leaving: undefined as DetailsProps["row"], after: Effect.void }),
  },
  ({ row, commander, current, closed }: DetailsProps, { nav, pick }, ui, { room, live }) => {
    const { leaving, after } = ui.state.value
    const shown = row ?? leaving
    const close = (after = Effect.void) => Effect.andThen(ui.state.update((s) => ({ ...s, leaving: row, after })), closeTo(nav, closed))
    const manage = (name: "rename" | "delete") => ({ href: `${shown?.href}?manage=${name}`, "data-router-history": "replace" as const })
    const { thread, href } = shown ?? { thread: undefined, href: "" }
    return Drawer(ui, {
      id: "details", title: "Details of " + titleOf(thread?.title ?? ""), look: "sheet", open: row !== undefined && room === "phone",
      finalFocus: current ? ".details-button, .crew-button" : `.sidebar [href="${href}"]`,
      onOpenChange: (next) => (next ? Effect.void : close()),
      onOpenChangeComplete: (next) => next ? Effect.void : Effect.andThen(ui.state.update((s) => ({ ...s, leaving: undefined, after: Effect.void })), after),
      content: (parts) => shown === undefined || thread === undefined ? [] : [
        parts.close("Close details", "sheet-close"),
        ui.el("div", { class: "sheet-body thread-card" },
          ...threadCard(ui, shown, commander, newest(thread, live)),
          ui.el("div", { class: "sheet-actions" },
            ...(current ? [Press(ui, { id: "details-beside", content: [icon(ui, "columns"), "Open a thread beside"], attrs: { on: { click: () => close(SubscriptionRef.set(pick, true)) } } })] : []),
            CopyLink(ui, { id: "copy-details", href, place: "sheet" }),
            ui.el("a", manage("rename"), icon(ui, "pencil"), "Rename"),
            ui.el("a", { class: "danger", ...manage("delete") }, icon(ui, "trash"), "Delete")))],
    })
  },
)
interface DetailsProps {
  readonly row: ThreadsProps["threads"][number] | undefined
  /** The title of the thread it helps. */
  readonly commander: string | undefined
  /** Whether the page behind is this thread's. */
  readonly current: boolean
  readonly closed: string
}

// ---------------------------------------------------------------- Thread

/** A thread page's two turns: its own, and the one opened beside it. A component follows
 * the one its `pane` prop names. */
const panes = { main: Turn, side: SideTurn }

/** Why a turn didn't end well, which its trace shows. */
const problem = (status: Status): string =>
  Match.value(status).pipe(
    Match.tag("Done", ({ ok, left }) => (!ok ? "Ended with an error" : left ? `Stopped ${backgroundCommands(left)} that ran too long` : "")),
    Match.tag("Failed", ({ reason, limit }) => withBack(reason, limit, Date.now())),
    Match.orElse(() => ""),
  )

/** How a turn stands. One that a person stopped didn't fail. */
const stateOf = (status: Status): ThreadState =>
  Match.value(status).pipe(
    Match.tag("Done", ({ ok }): ThreadState => (ok ? "done" : "failed")),
    Match.tag("Failed", ({ reason }): ThreadState => (reason.startsWith("Stopped") ? "stopped" : "failed")),
    Match.orElse((): ThreadState => "running"),
  )

/** What a turn ran on and what it took. It shows with the opened steps. */
const turnFacts = ({ model, mode, effort, status }: { readonly model: string; readonly mode: Mode; readonly effort: Effort | undefined; readonly status: Status }) => {
  const done = status._tag === "Done" ? status : undefined
  // Codex runs max as xhigh, so that is what its line says.
  const ran = effort === "max" && providerOf(model) === "codex" ? "xhigh" : effort
  return [
    model ? modelName(model) : "Claude Code",
    modeLabel(mode),
    ...(ran ? [effortLabel(ran).toLowerCase() + " effort"] : []),
    ...(done?.tokens === undefined ? [] : [tokenWords(done.tokens)]),
    ...(done?.cost === undefined ? [] : [`${done.cost > 0 && done.cost < 0.01 ? "<$0.01" : "$" + done.cost.toFixed(2)} at API rates`]),
  ].join(" · ")
}

// No aria-live on a reply: it would re-announce it on every token. The progress line
// announces when the turn ends, and aria-busy tells readers the reply is still coming.
const drawReply = (ui: Page.TemplateUI, reply: ReadonlyArray<string>, busy: boolean) => {
  // Once the turn ends, what the agent said on the way folds away. The answer starts at its longest
  // part, so one followed by a last tool call and a closing line still shows.
  const answer = busy ? 0 : reply.reduce((best, text, index) => (text.length > reply[best]!.length ? index : best), 0)
  // Each part of the reply is Markdown, drawn again as it streams in.
  const parts = reply.map((text, index) => ui.el("div", { key: index, class: "part" }, ...markdown(ui, text)))
  const notes = parts.slice(0, answer)
  return ui.el(
    "div",
    { class: "reply", "aria-busy": busy ? "true" : "false" },
    ...(notes.length ? [disclosure(ui, { look: "line", class: "notes", words: [`${notes.length} ${notes.length === 1 ? "note" : "notes"} while working`] }, ...notes)] : []),
    ...parts.slice(answer),
  )
}

const turnIn = (pane: Pane): Effect.Effect<TurnReader, never, Turn | SideTurn> => panes[pane]

const Reply = Page.component(
  { uses: panes, follows: (turns, { pane, log }: { readonly pane: Pane; readonly log: ReadThread["log"] }) => ({ reply: turns[pane].of(log).reply, status: turns[pane].of(log).status }) },
  (_: { readonly pane: Pane; readonly log: ReadThread["log"] }, _services, ui, { reply, status }) =>
    drawReply(ui, reply, status._tag === "Running" || status._tag === "Connecting"),
)

type Others = ReadonlyArray<ThreadSummary>
/** What an open thread knows about the threads that write to it. */
type Known = Pick<OpenThread, "others" | "exchanges" | "crewed" | "passed" | "parent" | "goals"> & { /** Whether its helpers work for a conversation with a branch of its own. */ readonly branched: boolean; /** What came after the turn, for one before the newest. */ readonly since?: Since }
const knownOf = ({ others, exchanges, crewed, passed, parent, goals, conversation }: OpenThread): Known => ({ others, exchanges, crewed, passed, parent, goals, branched: conversation !== undefined })

/** What the person wrote, with the helper it is about. */
const drawWords = (ui: Page.TemplateUI, { text, about }: { readonly text: string; readonly about?: string | undefined }, crewed: Known["crewed"]) => {
  const helper = crewed.find(({ id }) => id === about)
  return ui.el("div", { class: "user-message" }, ...(helper ? [ui.el("a", { class: "helper-chip", href: threadHref(helper.id) }, ...helperChip(ui, helper)), " "]
    : about ? [ui.el("span", { class: "helper-chip" }, ui.el("span", {}, "A deleted helper")), " "] : []), text)
}

const passedStates: Record<Passed["state"], readonly [string, IconName]> = {
  waiting: ["Waiting", "hourglass"],
  working: ["Working on it", "check"],
  done: ["Done", "check"],
  held: ["Not merged", "alert"],
  failed: ["Didn't finish", "alert"],
  stopped: ["Stopped", "squareFill"],
  lost: ["Never read", "alert"],
}
/** What the commander passed on to helpers in turn `turn`, and what came of it. */
const drawPassed = (ui: Page.TemplateUI, { crewed, passed }: Known, turn: number) =>
  passed.filter((note) => note.turn === turn).flatMap(({ thread, at, text, state }) => {
    const helper = crewed.find(({ id }) => id === thread)
    if (helper === undefined) return []
    const [said, mark] = passedStates[state]
    return [ui.el("section", { class: "note plain", key: `passed-${thread}-${at}`, "aria-label": "Passed on to " + titleOf(helper.title) },
      ui.el("a", { class: "note-head", href: threadHref(thread) },
        ui.el("small", {}, "Passed on to"), glyph(ui, helper, true), ui.el("strong", {}, titleOf(helper.title)), ui.el("small", {}, sentAt(at)), spacer(ui),
        ui.el("small", { class: "passed", "data-state": state }, icon(ui, mark, { size: 14 }), said)),
      ui.el("div", { class: "reply" }, ...markdown(ui, text)))]
  })

/** What the newest turn passed on. */
const NewestPassed = Page.component(
  { uses: panes, follows: (turns, { pane, thread }: { readonly pane: Pane; readonly thread: ReadThread }) => ({ prompt: turns[pane].of(thread.log).prompt, history: turns[pane].of(thread.log).history }) },
  ({ thread }: { readonly pane: Pane; readonly thread: ReadThread }, _services, ui, { prompt, history }) =>
    ui.el("div", { class: "notes-in" }, ...drawPassed(ui, knownOf(thread), prompt === "" ? thread.turns : history.length + 1)),
)

/** What the person wrote while the thread worked. It reads that once its turn ends. */
const drawQueued = (ui: Page.TemplateUI, { queued, crewed }: OpenThread) =>
  queued.length === 0 ? [] : [ui.el("div", { class: "queued", key: "queued" }, ...queued.map((message) =>
    ui.el("div", { key: message.id }, drawWords(ui, message, crewed),
      ui.el("small", {}, icon(ui, "hourglass", { size: 12 }), crewed.length ? "Waiting for the commander" : "Waiting for this turn to end"))))]

/** The name of a thread that a message came from, as a link while it exists. */
const nameIn = (ui: Page.TemplateUI, thread: ThreadSummary | undefined, name = "A deleted thread") =>
  thread ? ui.el("a", { href: threadHref(thread.id) }, titleOf(thread.title)) : ui.el("strong", {}, titleOf(name))

/** A message from another thread: who wrote it, when, and only what they wrote. It shows with what
 * came back for it, in both threads. The link goes to the turn that wrote it. */
const drawNote = (ui: Page.TemplateUI, { thread: id, name, turn, at, text, yours }: Note, { others, exchanges, parent }: Known, began?: number) => {
  const thread = others.find((other) => other.id === id)
  const exchange = exchanges.find((exchange) => exchange.thread === id && exchange.at === at)
  const said = (text: string) => ui.el("div", { class: "reply" }, ...markdown(ui, text))
  // Why no answer came is written for the one that asked. In the other thread, "it" is that thread.
  const replied = exchange?.missed && exchange.sent === text ? exchange.replied.replace(/^It\b/, "This thread") : exchange?.replied ?? ""
  const lead = thread !== undefined && id === parent
  const title = lead ? "Commander" : titleOf(thread?.title ?? name ?? "A deleted thread")
  const head = [
    ...(thread ? [glyph(ui, thread, true)] : [ui.el("span", { class: "glyph" })]),
    ui.el("strong", {}, title),
    ui.el("small", {}, sentAt(at ?? began)),
    spacer(ui),
  ]
  return ui.el("section", { class: lead && !exchange ? "note plain" : "note", "aria-label": (exchange ? "Exchange with " : "Message from ") + title, ...(thread && thread.state !== "running" && { "data-resting": "" }) },
    thread ? ui.el("a", { class: "note-head", href: threadHref(thread.id, { turn }) }, ...head, ui.el("small", { class: "go" }, ...(yours ? ["From your message"] : lead && !exchange ? [] : ["Open", icon(ui, "chevronRight", { size: 12 })]))) : ui.el("div", { class: "note-head" }, ...head),
    ...(exchange === undefined ? [said(text)]
      : [ui.el("dl", {}, ui.el("dt", {}, exchange.asks ? "Asked" : "Sent"), ui.el("dd", {}, said(exchange.sent)), ui.el("dt", {}, exchange.missed ? "No answer" : exchange.asks ? "Answered" : "Replied"), ui.el("dd", {}, said(replied)))]))
}

/** What came of a helper's turn. A log from before that was kept says nothing. */
const resultEnd = (ui: Page.TemplateUI, { ok, cut, commit, held, verdict }: Result, branched: boolean) => {
  const end = (tone: "accent" | "fault" | "plain", mark: Page.TemplateNode | string, ...words: ReadonlyArray<Page.TemplateNode | string>) =>
    [ui.el("span", { class: "result-end", "data-tone": tone }, mark, ui.el("span", {}, ...words))]
  if (cut) return end("plain", icon(ui, "hourglass"), "Its plan ran out")
  if (ok === false) return end("fault", icon(ui, "alert"), "Didn't finish")
  if (verdict) return verdict.ok === undefined ? end("plain", "", "No verdict") : verdict.ok ? end("accent", icon(ui, "check"), "Passes") : end("fault", icon(ui, "alert"), "Doesn't pass")
  if (held !== undefined) return end("fault", notMerged(ui), branched ? "Not finished" : "Not merged")
  return commit === undefined ? [] : branched ? end("accent", icon(ui, "check"), "Finished") : end("accent", icon(ui, "gitMerge"), "Merged ", ui.el("code", {}, commit))
}

/** The results a commander got from its helpers, one row for each. A helper that reported twice shows
 * its last reply, and still what became of its work when the later turn had none to merge. */
const drawResults = (ui: Page.TemplateUI, all: ReadonlyArray<Result>, { others, branched }: Known) => {
  const results = [...Map.groupBy(all, ({ thread }) => thread).values()].map((turns) => {
    const work = turns.findLast(({ commit, held }) => commit !== undefined || held !== undefined)
    return { ...turns.at(-1)!, commit: work?.commit, held: work?.held }
  })
  const finished = results.filter(({ ok }) => ok).length
  const head = results.some(({ ok }) => ok === undefined) ? "Results from " + plural(results.length, "helper")
    : (finished === results.length ? "" : `${finished} of `) + plural(results.length, "helper") + " finished"
  return ui.el("section", { class: "results", "aria-label": "Helper results" },
    ui.el("strong", {}, head),
    ui.el("ul", {}, ...results.map((result) => {
      const thread = others.find(({ id }) => id === result.thread)
      return ui.el("li", { key: result.thread },
        thread ? glyph(ui, thread, true) : ui.el("span", { class: "glyph" }),
        ui.el("div", {}, nameIn(ui, thread), ...(result.verdict?.text ?? result.said ? [ui.el("p", {}, result.verdict?.text ?? result.said ?? "")] : [])),
        ...resultEnd(ui, result, branched))
    })))
}

/** The helpers whose trouble the server told their commander about. */
const drawNotices = (ui: Page.TemplateUI, notices: ReadonlyArray<HealthNotice>, others: Others) =>
  ui.el("section", { class: "results", "aria-label": "Helpers that need the commander" },
    ui.el("strong", {}, notices.length === 1 ? "A helper needs the commander" : `${notices.length} helpers need the commander`),
    ui.el("ul", {}, ...notices.map(({ thread: id, word, reason }) => {
      const thread = others.find((other) => other.id === id)
      return ui.el("li", { key: id }, thread ? glyph(ui, thread, true) : ui.el("span", { class: "glyph" }),
        ui.el("div", {}, nameIn(ui, thread), ui.el("p", {}, reason)),
        ui.el("span", { class: "result-end", "data-tone": word === "Running low" ? "plain" : "fault" }, word))
    })))

/** The helpers that the person stopped, as their commander was told. */
const drawStops = (ui: Page.TemplateUI, stops: ReadonlyArray<Stopped>, others: Others) =>
  ui.el("section", { class: "results stops", "aria-label": "Helpers you stopped" },
    ui.el("strong", {}, stops.length === 1 ? "You stopped a helper" : `You stopped ${stops.length} helpers`),
    ui.el("ul", {}, ...stops.map(({ thread: id, at }) => {
      const thread = others.find((other) => other.id === id)
      return ui.el("li", { key: id }, thread ? glyph(ui, thread, true) : ui.el("span", { class: "glyph" }),
        ui.el("div", {}, nameIn(ui, thread), ui.el("p", {}, "It stays stopped until you ask for it again.")),
        ui.el("span", { class: "result-end" }, "Stopped", ui.el("small", {}, sentAt(at))))
    })))

/** Why the conversation can't be merged yet, as the server told its commander, or why a builder got its work back. */
const drawCheck = (ui: Page.TemplateUI, { reason, tries }: { readonly reason: string; readonly tries: number }, helper: boolean) => {
  const { why, line } = holdOf(reason)
  return ui.el("section", { class: "results", "aria-label": helper ? "Checks of its work" : "Checks of the conversation" },
    ui.el("strong", {}, helper ? "This work isn't finished yet" : "This conversation can't be merged yet"),
    ui.el("ul", {}, ui.el("li", {}, ui.el("span", { class: "glyph" }, notMerged(ui)),
      ui.el("div", {}, ui.el("strong", {}, why), ...(line ? [ui.el("p", {}, line)] : [])),
      ui.el("span", { class: "result-end" }, ui.el("small", {}, `Try ${tries} of ${maxTries}`)))))
}

/** Why no helper can start, as the server told their commander. */
const drawLine = (ui: Page.TemplateUI, { thread: id, reason, until }: LineNotice, others: Others) => {
  const thread = others.find((other) => other.id === id)
  return ui.el("section", { class: "results", "aria-label": "Helpers that wait" },
    ui.el("strong", {}, "A helper can't start yet"),
    ui.el("ul", {}, ui.el("li", {}, thread ? glyph(ui, thread, true) : ui.el("span", { class: "glyph" }),
      ui.el("div", {}, nameIn(ui, thread), ui.el("p", {}, withBack(reason[0]!.toUpperCase() + reason.slice(1), { until }, Date.now()))),
      ui.el("span", { class: "result-end", "data-tone": "plain" }, "Waiting"))))
}

/** What had to pass next, as the server told the commander once it was due, and what came of it since. */
const drawDue = (ui: Page.TemplateUI, { moment, jobs }: Due, { others, since }: Known) => {
  const came = jobs.map((job) => ({ ...job, result: since && resultFor(job.id, since, others) }))
  const open = !since?.merged && came.some(({ result }) => result === undefined)
  return ui.el("section", { class: "results", "aria-label": open ? "What has to pass next" : "What had to pass" },
    ui.el("strong", {}, moment === "merge" ? open ? "The checks passed. One thing is left before you can merge" : "The checks passed" : "The builders are done"),
    ui.el("ul", {}, ...came.map(({ id, name, result }) => {
      const over = result !== undefined || since?.merged === true
      const ends = result ? resultEnd(ui, result, true) : []
      return ui.el("li", { key: id }, ui.el("span", { class: "glyph" }, icon(ui, over ? "check" : "hourglass", { size: 14 })),
        ui.el("div", {}, ui.el("strong", {}, name), ui.el("p", {}, moment === "merge" ? over ? "Looked at all of it before the merge" : "Looks at all of it before the merge" : over ? "Checked their work" : "Checks their work before it counts as done")),
        ...(ends.length ? ends : [ui.el("span", { class: "result-end", "data-tone": "plain" }, over ? "Over" : "Next")]))
    })))
}

/** The merge of a conversation into the main branch, below the turn it came after: what each helper brought to it. */
const drawMerge = (ui: Page.TemplateUI, { commit, at, on, added = 0, removed = 0, packages, crew = [] }: ConversationMerge, { main, names }: MergedInto) => {
  const lines = (added: number | undefined, removed: number | undefined) => added === undefined || removed === undefined ? "" : added || removed ? ui.el("span", { class: "counts" }, ...counted(ui, added, removed)) : ui.el("small", {}, "No changes")
  return ui.el("section", { class: "results merged-card", key: "merge " + commit, "aria-label": "Merged into " + main },
    ui.el("div", { class: "merged-head" }, markBeside(ui, "done", 0.94), ui.el("strong", {}, "Merged into " + main), ui.el("code", {}, commit.slice(0, 7)),
      spacer(ui), ...(crew.length ? [] : [lines(added, removed)]), ui.el("time", {}, sentAt(at))),
    ...(crew.length ? [ui.el("ul", {}, ...crew.map(({ thread, end, added, removed }) => ui.el("li", { key: thread },
      markBeside(ui, end, 0.94), ui.el("div", {}, ui.el("a", { href: threadHref(thread) }, titleOf(names.find(({ id }) => id === thread)?.title ?? "A deleted thread"))),
      end === "done" || added || removed ? lines(added, removed) : ui.el("small", {}, end === "fault" ? "Didn't finish" : "Stopped"))))] : []),
    ...(packages ? [ui.el("p", {}, "It changed packages. Run ", ui.el("code", {}, "npm install"), " in the main folder.")] : []),
    ...(on === false ? [ui.el("p", {}, `It isn't on ${main} any more.`)] : []))
}
interface MergedInto { readonly main: string; readonly names: ReadonlyArray<HelperName>; readonly merges: ReadonlyArray<ConversationMerge> }
const mergedInto = ({ conversation, crewed }: OpenThread): MergedInto => ({ main: conversation?.target ?? "main", names: crewed, merges: conversation?.merges ?? [] })
/** The merges after a turn that began at `from`, and before the one that began at `to`. */
const drawMerges = (ui: Page.TemplateUI, into: MergedInto, from: number | undefined, to: number | undefined) =>
  from === undefined ? [] : into.merges.filter(({ at }) => at >= from && (to === undefined || at < to)).map((merge) => drawMerge(ui, merge, into))
/** Those after the newest turn. */
const NewestMerges = Page.component(
  { uses: panes, follows: (turns, { pane, thread }: { readonly pane: Pane; readonly thread: ReadThread }) => ({ prompt: turns[pane].of(thread.log).prompt, began: turns[pane].of(thread.log).began }) },
  ({ thread }: { readonly pane: Pane; readonly thread: ReadThread }, _services, ui, { prompt, began }) =>
    ui.el("div", { class: "newest-merges" }, ...drawMerges(ui, mergedInto(thread), prompt ? began : thread.began, undefined)),
)

/** What a turn was asked, without the text that is only for the agent. `starts` on the first turn,
 * which another thread's agent may have asked for. */
const drawPrompt = (ui: Page.TemplateUI, asked: Prompted, { starts, began, ...known }: Known & { readonly starts: boolean; readonly began: number | undefined }) =>
  Match.valueTags(asked, {
    Words: (words) => drawWords(ui, words, known.crewed),
    Unready: (unready) => drawCheck(ui, unready, known.parent !== undefined),
    Line: (line) => drawLine(ui, line, known.others),
    Due: (due) => drawDue(ui, due, known),
    Resumes: ({ model, restart }) => ui.el("section", { class: "results", "aria-label": "It goes on" },
      ui.el("strong", {}, restart ? "It goes on after the server restarted" : model === undefined ? "It goes on after its plan ran out" : `It goes on with ${modelName(model)}`)),
    Decision: ({ command, approved, text }) => ui.el("div", { class: "user-message" }, approved ? "Approved" : text, ui.el("code", {}, command)),
    Results: ({ results }) => drawResults(ui, results, known),
    Notices: ({ notices }) => drawNotices(ui, notices, known.others),
    Stops: ({ stops }) => drawStops(ui, stops, known.others),
    Notes: ({ notes }) => {
      const [first] = notes
      const lead = known.others.find(({ id }) => id === first?.thread)
      const time = sentAt(first?.at ?? began)
      return starts && notes.length === 1
        ? ui.el("div", { class: "brief" },
          ui.el("p", { class: "started" }, "Started by ", nameIn(ui, lead, first?.name), ...(time ? [" at " + time] : [])),
          ui.el("div", { class: "reply" }, ...markdown(ui, first!.text)),
          ...(known.goals?.length ? [ui.el("section", { class: "all-goals", "aria-label": "Goals" }, ui.el("span", { class: "goals" }, ...goalCount(ui, known.goals)),
            ui.el("ol", {}, ...known.goals.map(({ text, done }) => goalItem(ui, text, done === undefined ? "next" : "done"))))] : []))
        : ui.el("div", { class: "notes-in" }, ...notes.map((note) => drawNote(ui, note, known, began)))
    },
  })

/** What the newest turn was asked: the server's answer first, then the log's. */
const Asked = Page.component(
  { uses: panes, follows: (turns, { pane, thread }: { readonly pane: Pane; readonly thread: ReadThread }) => ({ prompt: turns[pane].of(thread.log).prompt, asked: turns[pane].of(thread.log).asked, history: turns[pane].of(thread.log).history, began: turns[pane].of(thread.log).began }) },
  ({ thread }: { readonly thread: ReadThread; readonly pane: Pane }, _services, ui, { prompt, asked, history, began }) =>
    prompt ? drawPrompt(ui, asked, { ...knownOf(thread), starts: history.length === 0, began, since: sinceOf([], began, mergedInto(thread).merges) })
      : drawPrompt(ui, thread.asked, { ...knownOf(thread), starts: thread.turns === 1, began: thread.began, since: sinceOf([], thread.began, mergedInto(thread).merges) }),
)

const clockTime = (began?: number) => began === undefined ? "—" : new Date(began).toTimeString().slice(0, 5)
const dayOf = (at: number) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })
const midnightOf = (at: number) => new Date(at).setHours(0, 0, 0, 0)
/** A time, with its day when that isn't today. */
const sentAt = (at?: number) => at === undefined ? "" : (midnightOf(at) === midnightOf(Date.now()) ? "" : dayOf(at) + ", ") + clockTime(at)

/** Under a reply that has ended: copy it, and when it came. */
const ReplyEnd = Page.component(
  { state: () => false },
  ({ id, text, at }: { readonly id: string; readonly text: string; readonly at: number | undefined }, _services, ui) => {
    const copied = ui.state.value
    const say = ui.state.set
    const copy = Effect.tryPromise(() => navigator.clipboard.writeText(text)).pipe(
      Effect.andThen(say(true)), Effect.andThen(Effect.sleep("2 seconds")), Effect.andThen(say(false)), Effect.ignore)
    return ui.el("div", { class: "reply-end" },
      IconButton(ui, { id, class: "js-only", icon: copied ? "check" : "copy", size: 14, label: copied ? "Copied" : "Copy reply", attrs: { on: { click: () => copy } } }),
      sentAt(at))
  },
)
const endOf = (began: number | undefined, elapsed: number) => (began === undefined ? undefined : began + elapsed * 1000)

/** The end of the newest turn's reply. */
const NewestEnd = Page.component(
  { uses: panes, follows: (turns, { pane, log }: { readonly pane: Pane; readonly log: ReadThread["log"] }) => ({ status: turns[pane].of(log).status, reply: turns[pane].of(log).reply, began: turns[pane].of(log).began, elapsed: turns[pane].of(log).elapsed, history: turns[pane].of(log).history }) },
  ({ pane }: { readonly pane: Pane; readonly log: ReadThread["log"] }, _services, ui, { status, reply, began, elapsed, history }) =>
    ui.el("div", {}, ui.when((status._tag === "Done" || status._tag === "Failed") && reply.join("").trim() !== "", () =>
      ReplyEnd(ui, { key: history.length, id: `${pane}-copy-${history.length}`, text: reply.join("\n\n").trim(), at: endOf(began, elapsed) }))),
)

/** The turns before the newest, drawn once each as they end. */
const History = Page.component(
  { uses: panes, follows: (turns, { pane, log }: { readonly pane: Pane; readonly log: ReadThread["log"] }) => ({ history: turns[pane].of(log).history, began: turns[pane].of(log).began, newest: turns[pane].of(log).asked }) },
  ({ known, target, helps, shared, into, log: _, ...links }: StepLinks & { readonly log: ReadThread["log"] } & { readonly known: Known; readonly into: MergedInto } & Pick<Worktree, "target" | "helps" | "shared">, _services, ui, { history, began, newest }) =>
    ui.el(
      "div",
      { class: "history" },
      ...history.map((exchange, index) =>
        ui.el(
          "div",
          { key: index, class: "exchange" },
          drawPrompt(ui, exchange.asked, { ...known, starts: index === 0, began: exchange.began,
            ...(exchange.asked._tag === "Due" && { since: sinceOf([...history.slice(index + 1).map(({ asked }) => asked), newest], exchange.began, into.merges) }) }),
          ui.el("div", { class: "agent-message" },
            drawTrace(ui, exchange, links), drawReply(ui, exchange.reply, false)),
          ...drawPassed(ui, known, index + 1),
          ...(exchange.landed ? landedCard(ui, exchange.landed, { target, helps, shared, worked: exchange.elapsed }) : []),
          ...drawMerges(ui, into, exchange.began, history[index + 1]?.began ?? began),
        ),
      ),
    ),
)

/** Where each step's inspector is, and which step is open, from the page's URL. */
interface StepLinks {
  /** The pane whose turn the links belong to. */
  readonly pane: Pane
  readonly href: (step: string) => string
  readonly open: string | undefined
}

/** Each call links to its inspector, so a step can be shared and Back closes it. */
const traceRow = (ui: Page.TemplateUI, step: Step, total: number, links: StepLinks) => {
  const info = describeStep(step)
  const end = step.ended ?? total
  const lines = step.name === "Read" && step.state === "done" ? info.output?.match(/^\s*\d+\t/gm)?.length : undefined
  return ui.el(
    "li",
    { key: step.id },
    ...(step.caption ? [ui.el("p", { class: "caption" }, step.caption)] : []),
    ui.el(
      "a",
      {
        class: "step",
        href: links.href(step.id),
        "data-state": step.state,
        ...(links.open === step.id ? { "aria-current": "true" } : {}),
      },
      ui.el("span", { class: "kind" }, info.name, ...(info.server ? [ui.el("small", {}, info.server)] : [])),
      ui.el("code", { class: "label" }, info.detail),
      ui.el("span", { class: "dur", title: seconds(end - step.at) }, lines
        ? `${lines}${info.output?.endsWith("… cut short") ? "+" : ""} ${lines === 1 ? "line" : "lines"}`
        : step.state === "done" ? seconds(end - step.at) : isRefused(step) ? "refused" : step.state),
    ),
  )
}

/** A turn's steps in one sentence, which opens to the list, and the files it edited. The code itself
 * is a tap away, in each step and in Changes, so it never buries the answer. */
const drawTrace = (
  ui: Page.TemplateUI,
  { steps, status, elapsed, ...ran }: { readonly steps: ReadonlyArray<Step>; readonly status: Status; readonly elapsed: number; readonly model: string; readonly mode: Mode; readonly effort?: Effort | undefined },
  links: StepLinks,
  /** How the turn went, when something else on the page says that. */
  elsewhere?: ThreadState,
) => {
  const over = status._tag === "Done" || status._tag === "Failed"
  const wrong = stateOf(status) === elsewhere ? "" : problem(status)
  const said = wrong ? [ui.el("p", { class: "outcome", ...(stateOf(status) === "stopped" && { "data-stopped": "" }) }, ...linked(ui, wrong))] : []
  const edits = new Map<string, { readonly step: string; readonly added: number; readonly removed: number }>()
  for (const step of steps) for (const { path, lines } of editPreviews(step)) {
    const removed = lines.filter((line) => line.startsWith("-")).length
    const before = edits.get(path)
    edits.set(path, { step: step.id, added: (before?.added ?? 0) + lines.length - removed, removed: (before?.removed ?? 0) + removed })
  }
  const total = Math.max(elapsed, ...steps.map((step) => step.ended ?? step.at))
  const chips = [...edits].map(([path, { step, added, removed }]) =>
    ui.el("li", { key: path }, buttonLink(ui, { look: "chip", href: links.href(step), icon: "fileDiff", text: [fileName(ui, path), ...counted(ui, added, removed)], attrs: { title: path } })))
  return ui.el("div", { class: "turn-tools", "data-status": status._tag },
    ...(steps.length ? [disclosure(ui, { key: steps[0]!.id, look: "line", class: "trace", words: [ui.el("span", {}, stepsSentence(steps)), ...(over ? [ui.el("small", {}, took(elapsed))] : [])] },
      ui.el("ol", { class: "steps" }, ...steps.map((step) => traceRow(ui, step, total, links))),
      ui.el("p", { class: "turn-facts" }, turnFacts({ ...ran, effort: ran.effort, status })))] : []),
    // A few files show at once. More would push the answer away.
    ...(chips.length === 0 ? [] : chips.length <= 3 ? [ui.el("ul", { class: "chips", key: "edits" }, ...chips)]
      : [disclosure(ui, { key: "edits", look: "line", class: "trace", words: [ui.el("span", {}, `${chips.length} files changed`)] },
        ui.el("ul", { class: "chips" }, ...chips))]),
    ...said)
}

/** A file's name, then its folder, which gives way first. */
const fileName = (ui: Page.TemplateUI, path: string) => {
  const at = path.lastIndexOf("/")
  return ui.el("span", { class: "file-name" }, ui.el("span", {}, path.slice(at + 1)), ...(at < 0 ? [] : [ui.el("small", {}, path.slice(0, at))]))
}

/** The newest turn's steps. The dock says why it failed. `crewed` in a helper, the end of its thread says
 * who stopped it instead. */
const Trace = Page.component(
  { uses: panes, follows: (turns, { pane, log }: { readonly pane: Pane; readonly log: ReadThread["log"] }) => ({ steps: turns[pane].of(log).steps, status: turns[pane].of(log).status, elapsed: turns[pane].of(log).elapsed, model: turns[pane].of(log).model, mode: turns[pane].of(log).mode, effort: turns[pane].of(log).effort }) },
  ({ crewed, log: _, ...links }: StepLinks & { readonly crewed: boolean; readonly log: ReadThread["log"] }, _services, ui, turn) => drawTrace(ui, turn, links, crewed ? "stopped" : "failed"),
)

interface StepProps {
  readonly open: string | undefined
  readonly closed: string
  readonly main: string
  readonly side?: string
  readonly log: ReadThread["log"]
  readonly sideLog: ReadThread["log"]
}
/** One step's full input and result, in a drawer opened by the page's `?step=`. */
const StepInspector = Page.component(
  {
    uses: { turn: Turn, beside: SideTurn, nav: Navigator },
    // A step may be either pane's: their ids come from separate turns, so they don't collide.
    follows: ({ turn, beside }, { log, sideLog }: StepProps) => {
      const [main, side] = [turn.of(log), beside.of(sideLog)]
      return { history: main.history, steps: main.steps, status: main.status, sideHistory: side.history, sideSteps: side.steps, sideStatus: side.status }
    },
  },
  (
    props: StepProps,
    { nav },
    ui,
    { history, steps, status, sideHistory, sideSteps, sideStatus },
  ) => {
    const main = history.flatMap(exchange => exchange.steps).concat(steps).find(s => s.id === props.open)
    const step = main ?? sideHistory.flatMap(exchange => exchange.steps).concat(sideSteps).find(s => s.id === props.open)
    const info = step && describeStep(step)
    // A turn that runs can still come to a step that isn't found yet.
    const reading = [status, sideStatus].some(({ _tag }) => _tag === "Connecting" || _tag === "Running")
    return Drawer(ui, {
      id: "step-inspector", title: info?.title ?? "Step", titled: true, look: "wide", open: props.open !== undefined,
      onOpenChange: (next) => (next ? Effect.void : closeTo(nav, props.closed)),
      host: { class: "inspector-host" },
      content: ({ heading, close }) => [
        panelHead(ui, [heading], close("Close step")),
        step === undefined ? ui.el("p", { class: "inspector-body inspector-note" }, reading ? "Reading this thread…" : "This thread has no such step.")
          : ui.el("div", { class: "inspector-body" },
            ui.el("p", { class: "inspector-meta" }, `${step.name} · ${main ? props.main : props.side}`),
            ui.el("p", { class: "inspector-meta", "data-state": step.state },
              step.state === "running" ? `Running, started at ${seconds(step.at)}`
                : isRefused(step) ? `Refused, at ${seconds(step.at)} into the turn` : `${step.state === "failed" ? "Failed" : "Done"} in ${seconds((step.ended ?? step.at) - step.at)}, at ${seconds(step.at)} into the turn`),
            ui.el("h3", {}, "Input"),
            codeBlock(ui, step.input || "Not recorded for this step."),
            ui.el("h3", {}, isRefused(step) ? "Why it was refused" : step.state === "failed" ? "Error" : "Result"),
            // Logs from before results were kept read as empty, and the CLI words a tool's
            // empty answer itself, so an empty result was never recorded.
            codeBlock(ui, step.state === "running" && !step.output ? "The tool hasn't answered yet." : info?.output || "Not recorded for this step.", step.state === "failed")),
      ],
    })
  },
)

/** Rename and Delete beside the thread's title, each in a dialog the page's `?manage=` opens. A
 * rename closes its dialog as it is sent: the title changes at once, and a refusal shows beside it. */
const ThreadActions = Page.component(
  {
    uses: { status: RouterStatus, nav: Navigator },
    follows: ({ status }) => ({ renamed: status.form(rename), removed: status.form(remove) }),
  },
  (
    props: {
      readonly title: string
      /** The dialog the URL opens, and the hrefs that open and close it. */
      readonly manage: "rename" | "delete" | undefined
      readonly closed: string
      /** Where its forms are posted. */
      readonly post: string
      readonly rename: Intent<"rename">
      readonly remove: Intent<"remove">
    },
    { nav },
    ui,
    { renamed, removed },
  ) => {
    const close = closeTo(nav, props.closed)
    const openChange = (open: boolean) => (open ? Effect.void : close)
    // What held the link has closed, so focus goes back to what opens it: the menu's button, or on a
    // phone the title.
    const menuButton = () => ['.actions:not(.helper-switch) summary', ".details-button", ".crew-button"]
      .map((name) => document.querySelector<HTMLElement>(`[data-pane="main"] ${name}`)).find((button) => button?.checkVisibility())
    // A link, so it also closes the dialog without JavaScript.
    const cancel = () => buttonLink(ui, { href: props.closed, text: "Cancel", attrs: { on: { click: (event) => Effect.suspend(() => {
      event.preventDefault()
      return close
    }) } } })
    // A name above the limit, such as a long first prompt, would start the field refused.
    const prefill = props.title.split("\n")[0]!.trim().slice(0, 120)
    const issues = Form.field(renamed, { name: "title", id: "rename-title" })
    const said =
      renamed._tag === "Invalid"
        ? "Not renamed: " + issues.issues.map((issue) => issue.message).join(" ")
        : renamed._tag === "Refused"
          ? "Not renamed: " + renamed.error
          : renamed._tag === "Failed"
            ? "Not renamed: " + renamed.message
            : removed._tag === "Refused"
              ? "Not deleted: " + removed.error
              : removed._tag === "Failed"
                ? "Not deleted: " + removed.message
                : ""
    return ui.el(
      "div",
      { class: "thread-actions" },
      Dialog(ui, { id: "rename-thread", title: "Rename thread", open: props.manage === "rename", onOpenChange: openChange, finalFocus: menuButton, content: [
        dialogForm(ui, { action: props.post, on: { submit: () => close } },
          [TextField(ui, { id: "rename-field", name: "title", label: "Name", look: "boxed", attrs: { value: prefill, required: true, maxlength: 120, autocomplete: "off" } })],
          cancel(), Button(ui, { id: "rename-save", submit: true, look: "main", text: "Save", busy: renamed._tag === "Pending", attrs: props.rename })),
      ] }),
      ConfirmDialog(ui, { id: "delete-thread", title: "Delete this thread?", open: props.manage === "delete", onOpenChange: openChange, finalFocus: menuButton,
        about: "Its turns and their traces are deleted from this machine. A running turn is stopped first. Files the agent changed stay as they are, and a builder's unmerged work stays on its branch.",
        content: [dialogForm(ui, { action: props.post }, [],
          cancel(), Button(ui, { id: "delete-confirm", submit: true, look: "danger", text: removed._tag === "Pending" ? "Deleting…" : "Delete", busy: removed._tag === "Pending", attrs: props.remove }))] }),
      notice(ui, said),
    )
  },
)

interface SendProps {
  readonly from: string
  readonly to: string
  readonly intent: Intent<"sendBeside" | "sendBack">
  readonly log: ReadThread["log"]
  readonly otherLog: ReadThread["log"]
}
/** Under a pane's finished reply: sends it to the thread in the other pane. */
const sendOver = (pane: Pane) =>
  Page.component(
    {
      uses: { ...panes, status: RouterStatus },
      follows: (services, { log, otherLog }: SendProps) => {
        const { reply, status } = services[pane].of(log)
        return {
          reply,
          state: status,
          sent: services.status.form(pane === "main" ? sendBeside : sendBack),
          other: services[pane === "main" ? "side" : "main"].of(otherLog).status,
        }
      },
    },
    (
      props: SendProps,
      _services,
      ui,
      { reply, state, sent, other },
    ) => {
      // "Already running" stops being true once the other thread's turn ends, so it goes then.
      const busy = other._tag === "Connecting" || other._tag === "Running"
      const said = Match.value(sent).pipe(
        Match.when({ _tag: "Refused", error: (error: string) => !busy && error.startsWith("This thread is already running") }, () => ""),
        Match.tag("Refused", ({ error }) => "Not sent: " + error),
        Match.tag("Failed", ({ message }) => "Not sent: " + message),
        Match.orElse(() => ""),
      )
      const pending = sent._tag === "Pending"
      return ui.el(
        "form",
        { method: "post", class: "send-over" },
        ...(state._tag === "Done" && reply.join("").trim() !== ""
          ? [
              ui.el("input", { type: "hidden", name: "from", value: props.from }),
              ui.el("input", { type: "hidden", name: "to", value: props.to }),
              Button(ui, { id: pane + "-send-over", submit: true, text: pending ? "Sending…" : "Send this reply to the thread beside", busy: pending, attrs: props.intent }),
            ]
          : []),
        notice(ui, said),
      )
    },
  )

const SendBeside = sendOver("main")
const SendBack = sendOver("side")

// Removing a focused control can leave focus on the body before the replacement ref runs.
const focused = new WeakMap<TurnReader, Element>()
/** The controls of a dock that have had focus. */
const docked = new WeakSet<Element>()
/** When a key was last pressed in a pane. */
const typedAt = new WeakMap<TurnReader, number>()
/** The controls that were last pressed by neither a key nor a mouse, so a text field that takes their
 * focus could open a keyboard on the screen. A screen reader's click without a press counts as one. */
const touched = new WeakSet<Element>()
/** The names of panes that took the focus of such a control. */
const parked = new WeakSet<Element>()
/** The pane's control that had focus, if it is gone and left that to the page's body. */
const droppedIn = (turn: TurnReader, doc: Document) => {
  const last = focused.get(turn)
  return last?.isConnected === false && doc.activeElement === doc.body ? last : undefined
}
/** Calls `look` whenever elements of `area` come or go. */
const whenChanged = (area: Element, look: (records: ReadonlyArray<MutationRecord>) => void, signal: AbortSignal) => {
  const changed = new MutationObserver(look)
  changed.observe(area, { childList: true, subtree: true, characterData: true })
  signal.addEventListener("abort", () => changed.disconnect())
}

/** How long, in milliseconds, an answer has to stand in its place before it can be given. */
const moment = 600
/** Marks a button that answers a request or starts work, for `guardOf`. `asked` tells two requests with the
 * same words apart. */
const answering = (asked: string | number = "") => ({ "data-answer": String(asked) })
/** What is said when it holds a press back. */
const heldPress = "This only just appeared here, so nothing was sent. Press again."

/** What an answer's button would send now. What the person writes or chooses isn't in it. */
const sends = (answer: Element) => JSON.stringify([answer.getAttribute("data-answer"),
  ...Array.from((answer as HTMLButtonElement).form?.elements ?? []).flatMap((field) => field.matches("input[type='hidden']") ? [[(field as HTMLInputElement).name, (field as HTMLInputElement).value]] : [])])
/** Where an answer stands on screen, for which request, and since when. */
interface Standing {
  readonly sends: string
  readonly x: number
  readonly y: number
  readonly since: number
  /** Where it was seen last, and since when it hasn't moved at all. */
  readonly rest: { readonly y: number; readonly since: number }
}
const standsAt = (sends: string, x: number, y: number): Standing => {
  const since = performance.now()
  return { sends, x, y, since, rest: { y, since } }
}
interface Pressed { readonly at: number; readonly x: number; readonly y: number; readonly target: Node }
interface Region { readonly list: Element; readonly check: () => void; readonly renew: () => void; readonly doubt: () => void }
interface Guard {
  readonly regions: Set<Region>
  readonly standing: WeakMap<Element, Standing>
  /** When a key that scrolls or moves the focus was last pressed. */
  key: number
}
const guards = new WeakMap<Document, Guard>()
/** Holds back a press on any answer of the page, unless it is known that for the last moment the same
 * answer stood there for the same request, or came there only by the person's own scrolling. It stays as
 * long as the page does, so a press between two drawings is held too. */
const guardOf = (doc: Document): Guard => {
  const known = guards.get(doc)
  if (known) return known
  const standing = new WeakMap<Element, Standing>()
  const guard: Guard = { regions: new Set(), standing, key: -Infinity }
  guards.set(doc, guard)
  /** The press that is making a click, and the one before it. */
  let [down, done, before] = [undefined, undefined, undefined] as [Pressed | undefined, Pressed | undefined, Pressed | undefined]
  const checkAll = () => guard.regions.forEach((region) => region.check())
  const renewAll = () => guard.regions.forEach((region) => region.renew())

  /** While a dialog covers the page, nobody sees an answer behind it. Its closing brings them all. */
  const covered = () => Array.from(doc.querySelectorAll("[role='dialog']:not(.hover-card), [role='alertdialog']")).some((dialog) => dialog.getClientRects().length > 0)
  let covering = false
  const cover = () => {
    if (covering || !covered()) return
    covering = true
    const wait = () => setTimeout(() => {
      if (covered()) return void wait()
      covering = false
      renewAll()
    }, 50)
    wait()
  }
  doc.addEventListener("focusin", cover)
  doc.addEventListener("visibilitychange", renewAll)

  doc.addEventListener("pointerdown", (event) => {
    before = done
    down = { at: event.timeStamp, x: event.clientX, y: event.clientY, target: event.target as Node }
    cover()
    // A press can come before the browser tells of a move.
    checkAll()
  }, { capture: true })
  doc.addEventListener("pointerup", () => { done = down }, { capture: true })
  doc.addEventListener("pointercancel", () => { down = undefined })
  doc.addEventListener("keydown", (event) => {
    const { key, target, repeat } = event
    const on = (selector: string) => (target as Partial<Element>).closest?.(selector)
    // Each repeat of a held Enter would press the button again, whatever it asks by then.
    if (repeat && key === "Enter" && on("[data-answer]")) event.preventDefault()
    // In a text these keys move the caret, and Space presses a button.
    if (key === "Tab" || /^(Arrow(Up|Down)|Page(Up|Down)|Home|End| )$/.test(key) && !on("input, textarea, select, [contenteditable]" + (key === " " ? ", button, a, summary" : ""))) guard.key = performance.now()
  }, { capture: true })
  doc.addEventListener("click", (event) => {
    const answer = (event.target as Partial<Element>).closest?.("[data-answer]")
    if (!answer) return
    for (const region of guard.regions) if (region.list.contains(answer)) region.check()
    const stands = standing.get(answer)
    // One that no region knows is held once, and can be given a moment later.
    if (stands?.sends !== sends(answer)) standing.set(answer, standsAt(sends(answer), 0, 0))
    // A key's click, and most screen readers', has no pointer behind it.
    const pressed = event.detail > 0
    const at = pressed ? down?.at ?? event.timeStamp : event.timeStamp
    const { left, right, top, bottom } = answer.getBoundingClientRect()
    /** The last press was on something else, in the place that the answer has now, such as a menu that it closed. */
    const uncovered = pressed && before !== undefined && at - before.at < moment && !answer.contains(before.target) &&
      before.x >= left && before.x <= right && before.y >= top && before.y <= bottom
    if (uncovered || at - standing.get(answer)!.since < moment) event.preventDefault()
  }, { capture: true })
  doc.addEventListener("click", () => { down = undefined })
  return guard
}
/** Whether a click was one on an answer that the guard held back. */
const isHeld = (event: Event) => event.defaultPrevented && (event.target as Element).closest("[data-answer]") !== null

/** Answers whether what scrolls `scroller` now is the person: their wheel, finger, key or its scrollbar, or
 * what still runs on from that, as after a flick, which sends nothing but scrolls. */
const scrollOf = (scroller: Element, guard: Guard, signal: AbortSignal) => {
  let [input, ran, bar] = [-Infinity, -Infinity, false]
  const own = () => {
    const now = performance.now()
    return bar || now - Math.max(input, guard.key) < 200 || now - ran < 150
  }
  const moves = () => { input = performance.now() }
  scroller.addEventListener("wheel", moves, { passive: true, signal })
  scroller.addEventListener("touchmove", moves, { passive: true, signal })
  scroller.addEventListener("pointerdown", (event) => {
    const { clientX, pointerType, target } = event as PointerEvent
    bar = target === scroller && pointerType === "mouse" && scroller.getBoundingClientRect().right - clientX < 18
  }, { signal })
  // While the scrollbar is dragged, the page hears no pointer.
  scroller.addEventListener("pointermove", () => { bar = false }, { signal })
  scroller.addEventListener("scroll", () => { if (own()) ran = performance.now() }, { passive: true, signal })
  return own
}
/** Tells the guard where the answers of `list` stand, which scrolls in `scroller`. An answer that moved
 * begins its moment again, whatever moved it. It keeps it only when nothing but the person's scrolling can
 * have: they do scroll, it moved by just as much, and everything in the list is still the same, for the
 * same requests, in the same order, place and size. A list that did change stays in doubt until the browser
 * has drawn it, since only then does it correct the scroll. Answers with what to call when the list shows
 * again. */
const standsIn = (list: Element, scroller: Element, signal: AbortSignal) => {
  const guard = guardOf(list.ownerDocument)
  const own = scrollOf(scroller, guard, signal)
  const look = () => {
    const screen = window.visualViewport
    const scrolled = scroller.scrollTop
    const answers = Array.from(list.querySelectorAll("[data-answer]"), (answer) => {
      // Its middle: a button shrinks a little while it is pressed.
      const { left, right, top, bottom } = answer.getBoundingClientRect()
      return { answer, sends: sends(answer), x: (left + right) / 2 - (screen?.offsetLeft ?? 0), y: (top + bottom) / 2 - (screen?.offsetTop ?? 0) }
    })
    return {
      scrolled, answers,
      // What the person's scrolling leaves as it is: each part, and its numbers.
      parts: [
        ...answers.map(({ answer, sends, x, y }) => ({ part: answer, sends, is: [x, y + scrolled] })),
        ...Array.from(list.children, (part) => {
          const { top, height } = part.getBoundingClientRect()
          return { part, sends: "", is: [top + scrolled, height] }
        }),
        { part: scroller, sends: "", is: [scroller.scrollHeight, scroller.clientHeight, screen?.offsetLeft ?? 0, screen?.offsetTop ?? 0, screen?.scale ?? 1] },
      ],
    }
  }
  let last = look()
  let doubted: object | undefined
  const doubt = () => {
    const [mine, began] = [{}, performance.now()]
    doubted = mine
    const drawn = (frames: number) => requestAnimationFrame(() => {
      if (doubted !== mine || signal.aborted) return
      if (frames > 1 || performance.now() - began < 100) return void drawn(frames - 1)
      check()
      if (doubted === mine) doubted = undefined
    })
    drawn(2)
  }
  const check = () => {
    const [before, now] = [last, last = look()]
    const same = now.parts.length === before.parts.length && now.parts.every(({ part, sends, is }, index) => {
      const was = before.parts[index]!
      return part === was.part && sends === was.sends && is.every((value, at) => Math.abs(value - was.is[at]!) <= 1)
    })
    if (!same) doubt()
    // Only what is known to be the person's.
    const by = same && !doubted && own() ? now.scrolled - before.scrolled : 0
    for (const { answer, sends, x, y } of now.answers) {
      const stood = guard.standing.get(answer)
      const time = performance.now()
      const rest = stood && Math.abs(y - stood.rest.y) < 0.5 ? stood.rest : { y, since: time }
      // Measured from where it last stood still for a moment, so that no slow drift adds up unseen. A few
      // pixels bring no other answer under a finger: a scroll that runs out leaves some, and so does a press.
      const stands = stood && time - rest.since >= moment ? { ...stood, y: rest.y + by } : stood
      const stays = stands !== undefined && stands.sends === sends && Math.abs(x - stands.x) <= 4 && Math.abs(y + by - stands.y) <= 4
      guard.standing.set(answer, stays ? { ...stands, y: stands.y - by, rest } : standsAt(sends, x, y))
    }
  }
  const renew = () => {
    last = look()
    for (const { answer, sends, x, y } of last.answers) guard.standing.set(answer, standsAt(sends, x, y))
  }
  renew()
  const region = { list, check, renew, doubt }
  guard.regions.add(region)
  signal.addEventListener("abort", () => guard.regions.delete(region))
  whenChanged(list, (records) => {
    // What went and came back can have moved the scroll too.
    if (records.some(({ type }) => type === "childList")) doubt()
    check()
  }, signal)
  const sized = new ResizeObserver(check)
  sized.observe(list)
  sized.observe(scroller)
  signal.addEventListener("abort", () => sized.disconnect())
  scroller.addEventListener("scroll", check, { passive: true, signal })
  for (const name of ["scroll", "resize"]) {
    window.addEventListener(name, check, { passive: true, signal })
    window.visualViewport?.addEventListener(name, check, { passive: true, signal })
  }
  return renew
}

export const trackPaneFocus = (element: HTMLElement, turn: TurnReader, signal: AbortSignal) => {
  const remember = () => {
    const active = element.ownerDocument.activeElement
    if (active && element.contains(active)) {
      focused.set(turn, active)
      if (active.closest(".composer-area")) docked.add(active)
    } else focused.delete(turn)
  }
  remember()
  element.ownerDocument.addEventListener("focusin", remember, { signal })
  let press: KeyboardEvent | PointerEvent | undefined
  element.addEventListener("keydown", (event) => {
    press = event
    typedAt.set(turn, performance.now())
  }, { signal })
  // A key can also press nothing here, such as the Escape that cancels a recording. Space makes its click
  // right after this event.
  element.ownerDocument.addEventListener("keyup", () => setTimeout(() => { if (press?.type === "keydown") press = undefined }), { signal })
  element.addEventListener("pointerdown", (event) => { press = event }, { signal })
  // Before the control's own handler, which can take it away at once.
  element.addEventListener("click", ({ target }) => {
    // A press makes one click. The next click can come without any.
    const by = press
    press = undefined
    const control = (target as Element).closest("button, a")
    if (!control) return
    // TalkBack can press as a mouse does, but without pressure.
    const plain = by && control.contains(by.target as Node) && (!("pointerType" in by) || by.pointerType === "mouse" && by.pressure > 0)
    if (plain) touched.delete(control)
    else touched.add(control)
  }, { capture: true, signal })
  // Some browsers blur a node as it is removed. Distinguish that from leaving it voluntarily.
  element.addEventListener("focusout", () => queueMicrotask(() => {
    if (focused.get(turn)?.isConnected) remember()
  }), { signal })
}

const watch = Page.ref<HTMLElement, { readonly pane: Pane; readonly id: string; readonly turns: number }>()(
  (element, { pane, id, turns }, _, signal) => Effect.gen(function* () {
    const turn = yield* turnIn(pane)
    trackPaneFocus(element, turn, signal)
    yield* turn.watch(id, turns)
  }),
)

/** The parts of a turn that a place in it is told by. They are the same while it runs and after, and none
 * of them is a step, since those fold away. */
const turnBlocks = ".user-message, .brief > *, .brief .reply > *, .results li, .note, .agent-message > .reply .part > *"
/** What turn `turn` of a conversation is drawn as. The newest isn't in the history yet. */
const turnParts = (conversation: HTMLElement, turn: number): ReadonlyArray<Element> => {
  const history = conversation.querySelector(":scope > .history")
  const past = history?.children[turn - 1]
  if (past) return [past]
  if (turn !== (history?.childElementCount ?? 0) + 1) return []
  return [...conversation.children].filter((part) => part !== history && !part.matches(".queued"))
}
const blocksIn = (conversation: HTMLElement, turn: number): ReadonlyArray<Block> => {
  const { top } = conversation.getBoundingClientRect()
  return turnParts(conversation, turn).flatMap((part) => [...(part.matches(turnBlocks) ? [part] : []), ...part.querySelectorAll(turnBlocks)]).map((block) => {
    const at = block.getBoundingClientRect()
    // What is folded away can still have a box.
    return { top: at.top - top, height: at.height, shown: block.checkVisibility() }
  })
}

/** What can be folded away in turn `turn`, by a name that stays the same while the turn grows. */
const foldsIn = (conversation: HTMLElement, turn: number): ReadonlyArray<readonly [string, HTMLDetailsElement]> => {
  const seen = new Map<string, number>()
  return turnParts(conversation, turn).flatMap((part) => [...part.querySelectorAll<HTMLDetailsElement>("details.disclosure")]).map((fold) => {
    const name = fold.className + "/" + (fold.children[1]?.className ?? "")
    const before = seen.get(name) ?? 0
    seen.set(name, before + 1)
    return [name + before, fold]
  })
}

const placeKey = (pane: Pane, id: string) => `adeptus-code:place:${pane}:${id}`
const leftWire = Schema.fromJsonString(Left)
const decodeLeft = Schema.decodeUnknownOption(leftWire)

/** Keeps a conversation at its newest message as it grows, such as a turn the thread beside
 * started, while the reader is at the bottom. One who scrolled up to read stays where they are.
 * When a turn has ended, it shows its answer from the start instead of the answer's last lines,
 * until the reader scrolls: from then on the end is where they went, so it keeps them there. A link
 * to one turn, such as `#turn-2`, or to `#goals`, opens the page's own thread there instead, or the helper
 * open beside its commander.
 *
 * A reader who comes back finds the conversation where they left it, for as long as the tab is open. It is
 * held there until the reader scrolls or writes. */
const followNewest = Page.ref<HTMLElement, { readonly id: string; readonly pane: Pane }>()((element, { id, pane }) =>
  Effect.asVoid(
    Effect.acquireRelease(
      Effect.sync(() => {
        const key = placeKey(pane, id)
        let left = Option.getOrElse(Option.flatMap(readStored(key), decodeLeft), () => nowhere)
        const leave = (at: Partial<Left>) => {
          left = { ...left, ...at }
          saveStored(key, JSON.stringify(left))
        }
        let atEnd = true
        let height = element.scrollHeight
        let placed = -1
        let turns = 0
        const past = () => element.querySelector(":scope > .history")?.childElementCount ?? 0
        const ended = () => element.querySelector(':scope > .agent-message > .reply[aria-busy="false"] > .part')
        // The address changes while the page before is still there, whose turns the link doesn't mean.
        const here = () => (pane === "main" ? location.pathname === threadHref(id) : new URLSearchParams(location.search).get("with") === id)
        /** The turn that the link names. The goals are in the first. */
        const linkedTurn = () => pane !== (element.closest(".panes[data-helper]") ? "side" : "main") || !here() ? 0 : location.hash === "#goals" ? 1 : Number(/^#turn-(\d+)$/.exec(location.hash)?.[1] ?? 0)
        // Back leads to the entry of a link again, and then to where the reader went from there.
        const entry = () => { const at = window.navigation?.currentEntry?.key; return at && at + location.hash }
        let linked = linkedTurn()
        let link = entry()
        if (linked && left.anchor && (link ? left.links.includes(link) : returning)) linked = 0
        /** The place that it is held at. */
        let kept = linked ? undefined : left.anchor
        const free = () => {
          if (kept === undefined) return
          kept = undefined
          atEnd = false
        }
        const toKept = (kept: Anchor) => {
          turns = past()
          atEnd = false
          // Another part of the page is in its place, as on a phone.
          if (element.clientHeight === 0) return
          const end = kept.turn > turns ? element.scrollHeight - element.scrollTop : blocksIn(element, kept.turn + 1).find(({ shown }) => shown)?.top ?? element.scrollHeight - element.scrollTop
          const by = scrollFor(kept, blocksIn(element, kept.turn), end)
          const to = by === undefined ? undefined : element.scrollTop + by
          if (to !== undefined) element.scrollTop = to
          placed = element.scrollTop
          height = element.scrollHeight
        }
        /** Keeps where the reader is now. */
        const leaveHere = () => {
          if (element.clientHeight === 0) return
          const { top } = element.getBoundingClientRect()
          const exchanges = [...element.querySelector(":scope > .history")?.children ?? []]
          const at = exchanges.findIndex((exchange) => exchange.getBoundingClientRect().bottom > top)
          const turn = at < 0 ? exchanges.length + 1 : at + 1
          leave({ anchor: atEnd ? undefined : anchorAt(turn, blocksIn(element, turn)) })
        }
        /** What each fold on the page was when it was last set to how the reader had it. A turn is drawn anew
         * as it goes into the history, and an element can be used again for the next turn. */
        const set = new WeakMap<HTMLDetailsElement, string>()
        const unfold = () => {
          for (const turn of new Set([...(left.folds ?? []).map(({ turn }) => turn), past() + 1])) for (const [name, fold] of foldsIn(element, turn)) {
            const [was, is] = [set.get(fold), turn + "/" + name]
            if (was === is) continue
            set.set(fold, is)
            const open = isOpen(left.folds, { turn, name })
            if (open || was !== undefined) fold.open = open
          }
        }
        const toLinked = () => {
          turns = past()
          const [part] = turnParts(element, linked)
          const turn = (location.hash === "#goals" ? element.querySelector(".all-goals") : null) ?? part
          if (turn) element.scrollTop += turn.getBoundingClientRect().top - element.getBoundingClientRect().top - 16
          placed = element.scrollTop
          atEnd = false
          if (!turn) return
          leaveHere()
          if (link && !left.links.includes(link)) leave({ links: [...left.links, link].slice(-20) })
        }
        const followLink = () => {
          linked = linkedTurn()
          if (!linked) return
          link = entry()
          kept = undefined
          toLinked()
        }
        const toEnd = () => {
          if (linked) return toLinked()
          if (kept) return toKept(kept)
          // A new turn is where the reader wants to be, wherever they were in the last one.
          if (past() > turns) atEnd = true
          turns = past()
          if (!atEnd) return
          const answer = ended()
          element.scrollTop = answer && left.read !== turns + 1
            ? element.scrollTop + answer.getBoundingClientRect().top - element.getBoundingClientRect().top - 16
            : element.scrollHeight
          placed = element.scrollTop
          if (left.anchor) leave({ anchor: undefined })
        }
        // A scroll is the reader's when it follows their wheel, touch, key or pointer, or when the
        // content kept its height. Otherwise the content changed under it, such as a turn redrawn
        // from its start, and the browser moved the scroll: that says nothing about the reader.
        let byReader = false
        let holding = false
        const reader = () => {
          byReader = true
          free()
        }
        const hold = (down: boolean) => () => {
          holding = down
          if (down) free()
        }
        /** The reader went to where they are now, or changed what is there. */
        const stay = () => {
          atEnd = element.scrollHeight - element.scrollTop - element.clientHeight < 80
          linked = 0
          leaveHere()
          leave({ read: ended() ? past() + 1 : 0 })
        }
        const onScroll = () => {
          if (Math.abs(element.scrollTop - placed) > 1 && element.clientHeight > 0 && (byReader || holding || element.scrollHeight === height)) {
            free()
            stay()
          }
          byReader = false
          height = element.scrollHeight
        }
        // What the reader unfolds is part of where they are. What the page unfolded for them is as they had it.
        const onToggle = ({ target }: Event) => {
          if (!(target instanceof HTMLDetailsElement)) return
          const exchange = target.closest(".exchange")
          const turn = exchange ? [...exchange.parentElement!.children].indexOf(exchange) + 1 : past() + 1
          const name = foldsIn(element, turn).find(([, fold]) => fold === target)?.[0]
          if (name === undefined || isOpen(left.folds, { turn, name }) === target.open) return
          set.set(target, turn + "/" + name)
          leave({ folds: foldsAfter(left.folds, { turn, name }, target.open) })
          if (element.clientHeight === 0) return
          free()
          stay()
        }
        const inputs = [
          ["wheel", reader],
          ["touchmove", reader],
          ["keydown", reader],
          ["pointerdown", hold(true)],
          ["pointerup", hold(false)],
          ["pointercancel", hold(false)],
        ] as const
        const grown = new MutationObserver(() => {
          unfold()
          toEnd()
        })
        // Also when the pane is shown, such as the phone's Beside tab: while hidden it had no height.
        let hidden = element.clientHeight === 0
        const resized = new ResizeObserver(() => {
          // Not every browser keeps the scroll of what is hidden.
          if (hidden && element.clientHeight > 0 && !linked && !atEnd) kept ??= left.anchor
          hidden = element.clientHeight === 0
          toEnd()
        })
        element.addEventListener("scroll", onScroll, { passive: true })
        // It doesn't bubble.
        element.addEventListener("toggle", onToggle, { capture: true })
        for (const [name, listener] of inputs) element.addEventListener(name, listener, { passive: true })
        // What the reader writes takes them to it, as any new turn does unless it is held.
        const section = element.closest("section.thread")
        section?.addEventListener("submit", free)
        grown.observe(element, { childList: true, subtree: true, characterData: true, attributeFilter: ["aria-busy"] })
        resized.observe(element)
        window.addEventListener("hashchange", followLink)
        // The router moves within a page without that event.
        let hash = location.hash
        const followEntry = () => {
          if (location.hash === hash) return
          hash = location.hash
          followLink()
        }
        window.navigation?.addEventListener("currententrychange", followEntry)
        unfold()
        toEnd()
        return () => {
          window.removeEventListener("hashchange", followLink)
          window.navigation?.removeEventListener("currententrychange", followEntry)
          grown.disconnect()
          resized.disconnect()
          section?.removeEventListener("submit", free)
          element.removeEventListener("scroll", onScroll)
          element.removeEventListener("toggle", onToggle, { capture: true })
          for (const [name, listener] of inputs) element.removeEventListener(name, listener)
        }
      }),
      (stop) => Effect.sync(stop),
    ),
  ),
)

// ---------------------------------------------------------------- Dock

interface DockState {
  /** What the dock asked when it held back an Enter or a press, so that it says so until that is answered. */
  readonly asks: string
  readonly by: "key" | "press"
  /** Whether the number keys answer nothing, since the pane's name has the focus of a touched control. */
  readonly quiet: boolean
}

/** The dock's keys, and its focus. Escape stops the turn, and a number presses the answer it marks.
 * `shows` changes with what the dock asks: when a control that had focus went away with the last one,
 * focus moves to the new text field, where a key that is being typed can't approve anything. After a
 * touch it moves to the pane's name instead, which opens no keyboard, and a number approves nothing there. */
const dockKeys = Page.ref<HTMLElement, { readonly pane: Pane; readonly shows: string; readonly update: (change: (state: DockState) => DockState) => Effect.Effect<void> }>()((dock, { pane, shows, update }, _, signal) =>
  Effect.gen(function* () {
    const turn = yield* turnIn(pane)
    const doc = dock.ownerDocument
    const section = dock.closest("section.thread")!
    // A helper's bar has no field, only the way to its commander.
    const field = dock.querySelector<HTMLElement>("textarea, input[name='prompt']:not([type='hidden']), .bar .main")
    /** Moves the focus that a control of the dock left behind, and answers whether one did. */
    const refocus = () => {
      const last = droppedIn(turn, doc)
      if (!last || !docked.has(last)) return false
      const name = touched.has(last) && !field?.matches(".main") ? section.querySelector<HTMLElement>("h1, h2") : null
      if (name) parked.add(name)
      ;(name ?? field)?.focus({ preventScroll: true })
      return true
    }
    const moved = refocus()
    // A control can also go while the dock asks the same, as Stop does when its turn ends. When the
    // field went too, the dock asks something else, and the line above moves focus for the new one.
    whenChanged(dock, () => {
      if (field?.isConnected !== false) refocus()
    }, signal)
    const renew = standsIn(dock, dock, signal)
    // On a phone, a tab shows a pane whose request may have come long before.
    let seen = true
    const shown = new IntersectionObserver((entries) => {
      const now = entries.at(-1)!.isIntersecting
      if (now && !seen) renew()
      seen = now
    })
    shown.observe(dock)
    signal.addEventListener("abort", () => shown.disconnect())
    let since = performance.now()
    // Someone may still be typing a message when a request takes its place. Until they pause, the first
    // Enter doesn't send the rest of it as the answer. The dock then says so, and the next one does.
    let typed = field?.matches("input") && (moved || since - (typedAt.get(turn) ?? -Infinity) < 1000) ? since : undefined
    field?.addEventListener("keydown", (event) => {
      if (typed === undefined) return
      const now = performance.now()
      typed = now - typed < 1000 ? now : undefined
      if (typed === undefined || event.key !== "Enter") return
      event.preventDefault()
      if (!event.repeat) typed = undefined
    }, { signal })
    /** Whether all of `element` is on screen, inside the dock's own scrolling. */
    const inView = (element: Element) => {
      const box = element.getBoundingClientRect()
      const frame = dock.getBoundingClientRect()
      return box.top >= Math.max(0, frame.top) - 1 && box.bottom <= Math.min(window.innerHeight, frame.bottom) + 1
    }
    doc.addEventListener("keydown", (event) => {
      const active = doc.activeElement
      // An answer needs a moment without any key, whatever that key was. Someone who presses the same
      // one again and again hasn't read it, and in "V1" or "16px" the "1" is no answer.
      const rested = performance.now() - since > moment
      since = performance.now()
      // With two threads on screen, a key is for the one that has focus.
      const mine = section.contains(active) || (active?.contains(section) && !doc.querySelector(".panes[data-split]"))
      if (!mine || event.defaultPrevented || event.repeat || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || !nothingOpen(doc)) return
      // The first Escape cancels a recording, wherever it is. See `Dictation`.
      if (event.key === "Escape" && doc.querySelector(".voice-cancel")) return
      if (event.key === "Escape") return dock.querySelector<HTMLButtonElement>("button:is(.stop, .halt)")?.click()
      if (active && (parked.has(active) || active.matches("input:not([type='hidden']), textarea, select, [contenteditable]"))) return
      const answer = dock.querySelector<HTMLButtonElement>(`button[data-digit="${CSS.escape(event.key)}"]`)
      const command = dock.querySelector(".code-block")
      // The answer was on screen long enough to be read, and all of what it approves is.
      if (answer && rested && inView(answer) && (command === null || inView(command))) answer.click()
    }, { signal })
    const enters = field?.matches("input") ? Stream.fromEventListener<KeyboardEvent>(field, "keydown").pipe(
      Stream.filter((event) => event.key === "Enter" && event.defaultPrevented)) : Stream.empty
    const hold = (by: DockState["by"]) => () => update((state) => ({ ...state, asks: shows, by }))
    const quieted = Stream.mergeAll([Stream.succeed(null), Stream.fromEventListener(doc, "focusin"), Stream.fromEventListener(doc, "focusout")], { concurrency: "unbounded" }).pipe(
      Stream.map(() => doc.activeElement !== null && parked.has(doc.activeElement)),
      Stream.changes,
      Stream.map((quiet) => update((state) => state.quiet === quiet ? state : { ...state, quiet })))
    yield* Stream.mergeAll([Stream.map(enters, hold("key")), Stream.map(Stream.filter(Stream.fromEventListener<Event>(dock, "click"), isHeld), hold("press")), quieted], { concurrency: "unbounded" }).pipe(
      Stream.runForEach((change) => change))
  }),
)

/** The key that presses an answer. While the keys are `quiet`, no screen reader names it. */
const pressedBy = (digit: number, quiet: boolean) => ({ "data-digit": String(digit), ...(!quiet && { "aria-keyshortcuts": String(digit) }) })

/** The dock's last row: words of one's own. */
const ownWords = (ui: Page.TemplateUI, { id, placeholder, busy, intent }: { readonly id: string; readonly placeholder: string; readonly busy: boolean; readonly intent: Intent<"answer" | "reply" | "replyBeside"> }) =>
  ui.el("div", { class: "own" },
    TextInput(ui, { id, label: placeholder, look: "flat", attrs: { name: "prompt", required: true, autocomplete: "off", placeholder } }),
    Button(ui, { id: id + "-send", submit: true, look: "text", text: "Send", busy, attrs: intent }))

/** What the dock says about its thread, beside the tile of its state. */
const dockHead = (ui: Page.TemplateUI, kind: TileKind, title: string, about: string, ...end: ReadonlyArray<Page.TemplateNode>) =>
  ui.el("div", { class: "dock-head" }, stateTile(ui, kind),
    ui.el("div", {}, ui.el("h3", {}, title), ...(about ? [ui.el("p", {}, ...linked(ui, about))] : [])), ...end)

/** The first sentence of `text`, and the rest. An agent writes a question and its reasons as one text. */
const parted = (text: string): readonly [string, string] => {
  const [first = ""] = text.trim().match(/^[^\n]*?[.?!](?=\s)|^[^\n]*/) ?? []
  return [first, text.trim().slice(first.length).trim()]
}

/** `pane` is where the commander is, if it is on screen too. */
interface Lead { readonly thread: ThreadSummary; readonly href: Addressing["href"]; readonly pane: Pane | undefined }
interface DockProps {
  readonly pane: Pane
  readonly thread: ReadThread
  readonly providers: Providers
  readonly limits: Limits | undefined
  readonly answer: Intent<"answer">
  readonly retry: Intent<"retry">
  readonly reply: Intent<"reply" | "replyBeside">
  readonly stop: Intent<"stop" | "stopBeside">
  /** Opens the thread's changes. */
  readonly changes: string
  /** What the empty message box says, when it isn't clear whom it writes to. */
  readonly placeholder?: string
  /** In a helper, its commander, which alone gives it instructions, and the page to write to it on,
   * about a helper or not. */
  readonly lead?: Lead | undefined
  /** The helper that the page's address names, and the page with another one. */
  readonly about: string | undefined
  readonly address: Addressing["href"]
  /** The helper open beside this thread, which leads it. */
  readonly open?: string | undefined
}

/** What a form of the dock was refused, when it was this thread's. */
const refusalOf = (run: { readonly _tag: string }): string =>
  Match.value(run as { readonly _tag: string; readonly error?: unknown; readonly message?: string; readonly issues?: ReadonlyArray<{ readonly message: string }> }).pipe(
    Match.when({ _tag: "Refused" }, ({ error }) => String(error)),
    Match.when({ _tag: "Failed" }, ({ message = "" }) => message),
    Match.when({ _tag: "Invalid" }, ({ issues = [] }) => issues.map(({ message }) => message).join(" ")),
    Match.orElse(() => ""),
  )

/** What the dock says of a request, beside it. */
/** What the dock says when it holds back an Enter that may belong to the message typed before it. */
const heldEnter = "This request is new. Press Enter again to answer it."

interface Asking {
  /** The helper that the commander asks for, if it isn't its own request. */
  readonly helper: string | undefined
  /** How many more wait after this one. */
  readonly more: number
  readonly strip: ReadonlyArray<Page.TemplateNode<Dictation>>
  readonly busy: boolean
  readonly said: string
  /** What it says of a press that it held back. That stands above the answers: below them, it would push
   * them up under the finger that presses again. */
  readonly early: string
  readonly quiet: boolean
}

/** A question, or a command that was held back, with its answers. Every control posts `answer`, which
 * names what it answers and the thread that asked. */
const askDock = (ui: Page.TemplateUI, { pane, answer }: DockProps, thread: ThreadSummary, ask: Ask, { helper, more, strip, busy, said, early, quiet }: Asking) => {
  const { question, recommended, others, command } = ask
  const [title, about] = parted(question)
  const waiting = more ? [ui.el("small", { class: "more" }, `${more} more ${more === 1 ? "waits" : "wait"}`)] : []
  const form = (key: string, ...controls: ReadonlyArray<Page.TemplateNode>) =>
    ui.el("form", { key, method: "post" }, threadField(ui, thread.id), ui.el("input", { type: "hidden", name: "question", value: question }),
      ui.el("input", { type: "hidden", name: "at", value: String(thread.askedAt ?? "") }),
      ...(command === undefined ? [] : [ui.el("input", { type: "hidden", name: "command", value: command })]), ...controls)
  const answers = [recommended, ...others].map((text, index) =>
{
    const key = keycap(ui, String(index + 1))
    const button = { id: `${pane}-answer-${index}`, submit: true, busy, attrs: { ...answer, ...answering(), ...pressedBy(index + 1, quiet) } }
    return form(String(index), ui.el("input", { type: "hidden", name: "prompt", value: text }), command !== undefined
      ? Button(ui, { ...button, wide: true, text: index === 0 ? "Approve" : "Don't run it", end: [key] })
      : Press(ui, { ...button, attrs: { ...button.attrs, class: index === 0 ? "option main" : "option" },
        content: [key, ui.el("span", { class: "words" }, text), ...(index === 0 ? [ui.el("small", {}, "Recommended")] : [])] }))
  })
  // Keyed by the request, so that words written for one never stand in the next one's field.
  return ui.el("section", { class: "dock", key: `ask-${thread.id}-${thread.askedAt}`, "aria-label": command === undefined ? "Question" : "Approval", ...(quiet && { "data-quiet": "" }) },
    ...strip,
    command === undefined ? dockHead(ui, "question", title, [helper && helper + " asks this.", about].filter(Boolean).join(" "), ...waiting)
      : dockHead(ui, "approval", helper ? `Run this command for ${helper}?` : "Run this command?", question, ...waiting),
    ...(command === undefined ? [] : [codeBlock(ui, unbroken(ui, command))]),
    notice(ui, early, { tone: "note", class: "early" }),
    ui.el("div", { class: command === undefined ? "options" : "decide" }, ...answers),
    // Nothing failed: it only asks for one more Enter.
    notice(ui, said, said === heldEnter ? { tone: "note" } : {}),
    form("own", ownWords(ui, { id: pane + "-own-answer", placeholder: command === undefined ? "Or write your own" : "Or say what to do instead", busy, intent: answer })))
}

/** A turn that failed: try again, on another model if this one ran out, or say something else. */
const FailedDock = Page.component(
  { uses: { picks: Picks }, follows: ({ picks }) => ({ picked: picks.all }) },
  ({ reason, busy, said, early, ...props }: DockProps & { readonly reason: string; readonly busy: boolean; readonly said: string; readonly early: string }, { picks }, ui, { picked }) => {
    const { pane, thread } = props
    const { model, effort } = runsNext(picked[thread.id], thread)
    const [title, about] = parted(reason)
    return ui.el("section", { class: "dock", "aria-label": "Turn failed" },
      dockHead(ui, "failed", title.replace(/\.$/, "") || "Turn failed", about),
      retryForm(ui, pane, thread),
      ui.el("form", { method: "post" },
        threadField(ui, thread.id), ui.el("input", { type: "hidden", name: "mode", value: thread.mode }),
        ui.el("input", { type: "hidden", name: "model", value: model }), ui.el("input", { type: "hidden", name: "effort", value: effort }),
        notice(ui, early, { tone: "note", class: "early" }),
        ui.el("div", { class: "dock-acts" },
          Button(ui, { id: pane + "-retry", submit: true, icon: "sync", text: "Try again", busy, attrs: { ...props.retry, ...answering(), form: pane + "-retry-form" } }),
          modelPicker(ui, {
            at: pane + "-failed-", form: pane + "-retry-form", model, effort, providers: props.providers, limits: props.limits,
            onModel: (model) => picks.pick(thread.id, { model }, thread),
            onEffort: (effort) => picks.pick(thread.id, { effort }, thread),
          })),
        notice(ui, said),
        ownWords(ui, { id: pane + "-own-reply", placeholder: "Or write your own", busy, intent: props.reply })))
  },
)

/** The form behind "Try again" and "Fix it and merge", whose button stands in another one's row. */
const retryForm = (ui: Page.TemplateUI, pane: Pane, thread: ThreadSummary) =>
  ui.el("form", { id: pane + "-retry-form", method: "post", hidden: true }, threadField(ui, thread.id), ui.el("input", { type: "hidden", name: "turns", value: String(thread.turns) }))

/** Where a helper's work stands on its way to the main branch. */
type Merging = Pick<Partial<Worktree>, "detail" | "target" | "checks" | "shared"> & {
  /** How many seconds it took. */
  readonly worked: number | undefined
}
const mergingOf = ({ worktree, worked }: ThreadSummary): Merging => ({ ...worktree, worked: worked && worked / 1000 })

/** The way of a helper's work to the main branch. */
const mergeSteps = (ui: Page.TemplateUI, { detail = "", target, checks = [], worked, shared }: Merging, merging: boolean) => {
  // A log from before the checks were kept has only the reason.
  const old = heldReason(detail)
  const ran = checks.length ? checks : merging || old.command === undefined ? [] : [{ command: old.command, ok: false, error: old.line }]
  const step = (key: string, mark: Page.TemplateNode, words: Page.TemplateNode, end: string, ...more: ReadonlyArray<Page.TemplateNode>) =>
    ui.el("li", { key }, ui.el("div", {}, ui.el("span", { class: "step-mark" }, mark), words, ui.el("small", {}, end)), ...more)
  return ui.el("ol", { class: "merge-steps" },
    step("work", icon(ui, "check"), ui.el("span", {}, "Finished the work"), worked ? workTime(worked * 1000) : ""),
    ...ran.map(({ command, ok, error }) => step(command,
      ok === undefined ? ui.el("span", { class: "dot" }) : ui.el("span", { ...(ok === false && { "data-bad": "" }) }, icon(ui, ok ? "check" : "x")),
      ui.el("code", {}, command), ok === undefined ? "" : ok ? "Passed" : "Failed",
      ...(error ? [codeBlock(ui, error)] : []))),
    ...(shared ? [] : [step("merge", icon(ui, "gitMerge"), ui.el("span", { class: "quiet" }, target ? "Merge into " + target : "Merge"), merging ? "Next" : "Blocked")]))
}

/** Whether a check is what kept the work from being merged, and what to say of it. */
const heldBy = ({ detail = "", checks, shared }: Pick<Merging, "detail" | "checks" | "shared">) => {
  const checked = !!checks?.length || heldReason(detail).command !== undefined
  return { checked, about: checked ? shared ? "One check failed." : "One check failed, so this work is still on its own branch." : detail }
}

/** What became of a turn's work, below its reply. */
const landedCard = (ui: Page.TemplateUI, { ok, commit, reason, checks }: Omit<Landed, "_tag">, more: Pick<Merging, "target" | "worked" | "shared"> & Pick<Worktree, "helps">) => {
  if (commit && more.helps) return [ui.el("p", { class: "landed", key: "landed" }, icon(ui, "check"), "Finished")]
  if (commit) return [ui.el("p", { class: "landed", key: "landed" }, icon(ui, "gitMerge"), more.target ? "Merged into " + more.target : "Merged", ui.el("code", {}, commit))]
  if (ok) return []
  const { checked, about } = heldBy({ detail: reason, checks, shared: more.shared })
  return [ui.el("section", { class: "merge-card", key: "landed", "aria-label": more.shared ? "Checks" : "Merge" },
    ui.el("div", { class: "dock-head" }, notMerged(ui), ui.el("div", {}, ui.el("h3", {}, heldWords(more)), ui.el("p", {}, about))),
    ...(checked ? [mergeSteps(ui, { detail: reason, checks, ...more }, false)] : []))]
}

const haltedWords = (stopped: ThreadSummary["stopped"]) => stopped === undefined ? "Stopped"
  : Match.value(stopped.by).pipe(
    Match.when("person", () => "You stopped this helper at "),
    Match.when("crew", () => "You stopped this helper with its crew at "),
    Match.when("commander", () => "The commander stopped this helper at "),
    Match.exhaustive,
  ) + sentAt(stopped.at)

/** The end of a helper's thread: what it does now, or what became of its work. Its dock says neither.
 * The page stops reading the log when the turn ends, so the server says how the merge after it went. */
const HelperEnd = Page.component(
  { uses: panes, follows: (turns, { pane, thread }: { readonly pane: Pane; readonly thread: ReadThread }) => ({ prompt: turns[pane].of(thread.log).prompt, status: turns[pane].of(thread.log).status, steps: turns[pane].of(thread.log).steps, elapsed: turns[pane].of(thread.log).elapsed, history: turns[pane].of(thread.log).history }) },
  ({ thread }: { readonly pane: Pane; readonly thread: ReadThread }, _services, ui, { prompt, status, steps, elapsed, history }) => {
    const { worktree, mode } = thread
    const merging = worktree?.state === "merging"
    const early = prompt === ""
    const lead = leadOf(thread)
    const running = (early ? thread.state : stateOf(status)) === "running" && !merging
    const step = steps.at(-1)
    const waiting = status._tag === "Running" && status.waiting ? "Waiting for " + backgroundCommands(status.waiting) : ""
    const worked = early ? thread.worked && thread.worked / 1000 : elapsed
    // What it asks the person shows in the commander's thread.
    const health = thread.pulse?.health
    const waitsFor = thread.state === "done" && thread.ask === undefined && health?.word === "Waiting" ? "Waiting " + health.reason[0]!.toLowerCase() + health.reason.slice(1)
      : health?.word === "Built" ? health.reason : ""
    return ui.el("div", { class: "helper-end" },
      ...(running ? [ui.el("p", { class: "now", key: "now" }, glyph(ui, { ...thread, state: "running", waiting: waiting !== "" || thread.inLine !== undefined }), waiting || lineWords(thread) || (step?.state === "running" ? doingNow(step) : "Working")),
        ...(lead ? [lineStill(ui, { lead, helpers: thread.line })] : [])]
        : merging ? [ui.el("section", { class: "merge-card", key: "checking", "aria-label": worktree.shared ? "Checks" : "Merge" }, dockHead(ui, "checking", worktree.shared ? "Checking its work" : "Checking and merging", ""), mergeSteps(ui, { ...worktree, worked }, true))]
        : [
          ...(early && thread.failure ? [ui.el("p", { class: "outcome", key: "failure" }, ...linked(ui, failureOf(thread)))] : []),
          // Work from an earlier turn has its card there. A turn that was stopped or failed has none of its own.
          ...(worktree?.state === "held" && mode !== "plan" && ((early ? thread.state : stateOf(status)) === "done" || !history.some(({ landed }) => landed?.ok === false && landed.reason === worktree.detail)) ? landedCard(ui, { ok: false, reason: worktree.detail, checks: worktree.checks }, { ...worktree, worked })
            : worktree?.state === "merged" && !history.some(({ landed }) => landed?.commit === worktree.detail) ? landedCard(ui, { ok: true, commit: worktree.detail }, { ...worktree, worked }) : []),
          ...(thread.aside ? [ui.el("p", { class: "halted", key: "aside" }, icon(ui, "squareFill"), "The commander set its work aside at " + sentAt(thread.aside.at))]
            : (early ? thread.state : stateOf(status)) === "stopped" || thread.stopped ? [ui.el("p", { class: "halted", key: "stopped" }, icon(ui, "squareFill"), haltedWords(thread.stopped))]
            : thread.stuck ? [ui.el("p", { class: "now", key: "stuck" }, icon(ui, "hourglass"), thread.limit ? "The helpers behind it wait until its plan is back, or it goes on with another model" : "The helpers behind it wait until this is fixed or set aside")]
            : waitsFor ? [ui.el("p", { class: "now", key: "waits" }, icon(ui, "hourglass"), waitsFor)] : [])]))
  },
)

const heldDock = (ui: Page.TemplateUI, { pane, thread, retry, reply, changes }: DockProps, busy: boolean, said: string, early: string) => {
  const { detail = "" } = thread.worktree ?? {}
  const { checked, about } = heldBy(thread.worktree ?? {})
  return ui.el("section", { class: "dock", key: "held", "aria-label": "Merge" },
    dockHead(ui, "held", "Not merged", about),
    ...(checked ? [mergeSteps(ui, mergingOf(thread), false)] : []),
    retryForm(ui, pane, thread),
    ui.el("form", { method: "post" },
      threadField(ui, thread.id),
      ...(["mode", "model", "effort"] as const).map((name) => ui.el("input", { type: "hidden", name, value: thread[name] ?? defaultEffort })),
      notice(ui, early, { tone: "note", class: "early" }),
      ui.el("div", { class: "dock-acts" },
        Button(ui, { id: pane + "-fix", submit: true, look: "main", text: fixable(detail) ? "Fix it and merge" : "Try the merge again", busy, attrs: { ...retry, ...answering(), form: pane + "-retry-form" } }),
        buttonLink(ui, { href: changes, text: "View changes" })),
      notice(ui, said),
      ownWords(ui, { id: pane + "-own-fix", placeholder: "Or say what to do instead", busy, intent: reply })))
}

/** A helper's dock. It takes no instructions here, only Stop. */
const HelperBar = Page.component({ uses: { nav: Navigator } }, ({ thread, lead, asks, stop }: { readonly thread: ThreadSummary; readonly lead: Lead; readonly asks: boolean; readonly stop: Page.TemplateNode | undefined }, { nav }, ui) => {
  const { pane } = lead
  const href = lead.href(asks ? undefined : thread.id)
  // With the commander on screen, its text field is the place to go, and on a phone its tab.
  const toLead = (pane: Pane) => (event: MouseEvent) => Effect.suspend(() => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return Effect.void
    event.preventDefault()
    // The router has nowhere to go when the address stays the same.
    return (href === location.pathname + location.search ? Effect.void : nav.go(href, { history: "replace" })).pipe(Effect.andThen(Effect.sync(() => {
      document.querySelector<HTMLElement>(`.pane-tabs button[data-tab="${pane}"]`)?.click()
      requestAnimationFrame(() => writeIn(pane))
    })))
  })
  return ui.el("section", { class: "dock bar", key: "bar", "aria-label": "Instructions" },
    ui.el("p", {}, glyph(ui, lead.thread), asks ? ui.el("span", {}, "The commander is asking you about this")
      : ui.el("span", { class: "cut-name" }, ui.el("span", {}, "Only the commander gives"), ui.el("span", { class: "who" }, " " + titleOf(thread.title)), ui.el("span", {}, " instructions"))),
    ui.el("div", { class: "bar-acts" }, ...(stop ? [stop] : []),
      buttonLink(ui, { look: "main", href, text: asks ? "See the request" : "Message the commander", attrs: pane && { on: { click: toLead(pane) } } })))
})

/** Above a message about one helper, what else the commander needs from the person. That doesn't take
 * the message box's place meanwhile: what is written would answer it. */
const setAside = (ui: Page.TemplateUI, mark: IconName, said: ReadonlyArray<Page.TemplateNode | string>, link: string, href: string) =>
  ui.el("div", { class: "strip", key: "aside" }, icon(ui, mark), ui.el("strong", { class: "cut-name" }, ...said), spacer(ui),
    buttonLink(ui, { look: "text", href, text: link, attrs: { "data-router-history": "replace" } }))

/** The bottom of a thread: the message box, or what the thread needs instead. */
const Dock = Page.component(
  {
    uses: { ...panes, router: RouterStatus },
    follows: (services, { pane, thread }: { readonly pane: Pane; readonly thread: ReadThread }) => ({
      prompt: services[pane].of(thread.log).prompt,
      status: services[pane].of(thread.log).status,
      steps: services[pane].of(thread.log).steps,
      elapsed: services[pane].of(thread.log).elapsed,
      answered: services.router.form(answer),
      retried: services.router.form(retry),
      replied: services.router.form(pane === "main" ? reply : replyBeside),
      stopped: services.router.form(pane === "main" ? stop : stopBeside),
    }),
    state: (): DockState => ({ asks: "", by: "key", quiet: false }),
  },
  (props: DockProps, _services, ui, { prompt, status, steps, elapsed, answered, retried, replied, stopped }) => {
    const { pane, thread } = props
    const merging = thread.worktree?.state === "merging"
    const state = prompt === "" ? (merging ? "done" : thread.state) : stateOf(status)
    const running = state === "running"
    // Only what the server read after this turn ended says what the turn left behind.
    const known = running || thread.state === "running" && !merging ? undefined : thread
    const trouble = known && troubleOf({ ...known, state, inactive: false })
    const waiting = waitingFor({ ...thread, state })
    const left = running && prompt && status._tag === "Running" && status.waiting ? backgroundCommands(status.waiting) : ""
    // A commander asks for its helpers, also while it works.
    const requests = props.lead ? [] : requestsOf([...(known ? [{ ...known, state, inactive: false }] : []), ...thread.asking])
    const request = requests[0]
    const helper = thread.crewed.find(({ id }) => id === props.about)
    const writing = helper !== undefined && !merging
    const shows = props.lead ? "bar" : writing ? "message" : request ? "ask" : running ? "message" : state === "failed" ? "failed" : merging ? "checking" : trouble === "held" ? "held" : "message"

    // The router keeps a form's result by the page's path, so one for a thread that was beside before
    // is still here. A result is shown on the thread it was for.
    const mine = <R extends { readonly _tag: string }>(run: R) =>
      "input" in run && (run.input as { readonly thread?: string }).thread === thread.id
    // The page's own thread is in its path.
    const own = pane === "main" || mine(replied)
    const answers = request !== undefined && "input" in answered && answered.input.thread === request.id && answered.input.at === String(request.askedAt ?? "")
    // One that was answered elsewhere is gone, and its refusal has no other place.
    const late = !answers && "input" in answered && [thread, ...thread.crewed].some(({ id }) => id === answered.input.thread) ? refusalOf(answered) : ""
    // An answered request stays on screen until the page has read what came after it.
    const settled = answers && answered._tag === "Succeeded"
    const busy = settled || (answers && answered._tag === "Pending") || (mine(retried) && retried._tag === "Pending") || (own && replied._tag === "Pending")
    // A helper can also wait for someone's answer, which would start it again.
    const waits = props.lead !== undefined && !running && thread.state !== "running" && thread.pulse?.health.word === "Waiting"
    const stoppable = running || waiting !== "" || merging || waits
    const asks = shows === "ask" ? request!.id + request!.askedAt + JSON.stringify(request!.ask) : shows + thread.turns + (shows === "bar" && stoppable ? "stop" : "")
    const held = ui.state.value.asks === asks && !busy ? ui.state.value.by : undefined
    const early = held === "press" ? heldPress : ""
    const said = [held === "key" ? heldEnter : "", answers ? refusalOf(answered) : "", mine(retried) ? refusalOf(retried) : ""].filter(Boolean).join(" ")
    const otherStop = "input" in stopped && ((stopped.input.thread !== undefined && stopped.input.thread !== thread.id)
      || (stopped.input.turns !== undefined && stopped.input.turns !== String(thread.turns)))
    const notStopped = stoppable && !otherStop ? refusalOf(stopped) : ""
    const stopping = { ...props.stop, form: pane + "-stop" }
    const stopButton = (look: "text" | "plain", name: string) => Button(ui, { id: pane + "-stop-turn", submit: true, look, class: name, text: "Stop", attrs: stopping })

    const announced = Match.value(shows).pipe(
      Match.when("ask", () => "Needs your answer"),
      Match.when("failed", () => "Turn failed"),
      Match.when("checking", () => "Checking and merging"),
      Match.when("held", () => "Finished, but not merged"),
      Match.orElse(() => running ? (left ? "Waiting for " + left : lineWords(thread) || "Working") : waiting || (state === "stopped" || thread.stopped ? "Stopped" : prompt && status._tag === "Done" ? `Finished in ${took(elapsed)}` : "")),
    )
    const step = steps.at(-1)
    const strip = running
      ? [ui.el("div", { class: "strip", key: "strip" }, glyph(ui, { ...thread, state: "running", waiting: left !== "" }),
        ui.el("strong", {}, left ? "Waiting for " + left : step?.state === "running" ? doing(step.name) : "Working"), ...(step?.state === "running" ? [ui.el("code", {}, describeStep(step).detail)] : []),
        // The message box has its own, except while it records.
        ...(shows === "ask" ? [spacer(ui), stopButton("text", "stop")]
          : shows === "message" ? [spacer(ui), StopWhileRecording(ui, { key: "stop", id: pane + "-stop-turn", box: thread.id, attrs: stopping })] : []))]
      : waiting ? [ui.el("div", { class: "strip", key: "strip" }, icon(ui, "hourglass"), ui.el("strong", {}, waiting), spacer(ui), stopButton("text", "stop"))]
      : thread.pulse?.health.word === "Built" ? [ui.el("div", { class: "strip", key: "strip" }, icon(ui, "hourglass"), ui.el("strong", {}, thread.pulse.health.reason))]
      : thread.worktree?.state === "merged" && thread.worktree.helps ? [ui.el("div", { class: "strip", key: "strip", "data-tone": "merged" }, icon(ui, "check"), ui.el("strong", {}, "Finished"))]
      : thread.worktree?.state === "merged" ? [ui.el("div", { class: "strip", key: "strip", "data-tone": "merged" }, icon(ui, "gitMerge"),
        ui.el("strong", {}, thread.worktree.target ? "Merged into " + thread.worktree.target : "Merged"), spacer(ui), ui.el("code", {}, thread.worktree.detail ?? ""))]
      : []
    return ui.el("div", { class: "composer-area", ref: dockKeys({ pane, shows: asks, update: ui.state.update }) },
      unseen(ui, announced, true),
      ui.el("form", { id: stopping.form, method: "post", hidden: true }, ...(pane === "side" ? [threadField(ui, thread.id)] : []),
        ui.el("input", { type: "hidden", name: "turns", value: String(thread.turns) })),
      notice(ui, [notStopped && "Not stopped: " + notStopped, late].filter(Boolean).join(" ")),
      Match.value(shows).pipe(
        Match.when("bar", () => HelperBar(ui, { key: "bar", thread, lead: props.lead!, asks: trouble === "question" || trouble === "approval",
          stop: stoppable ? stopButton("plain", "halt") : undefined })),
        Match.when("ask", () => askDock(ui, props, request!, request!.ask!, {
          helper: request!.id === thread.id ? undefined : titleOf(request!.title), more: requests.length - 1, busy, said, early, quiet: ui.state.value.quiet, strip: running || waiting ? strip : [],
        })),
        Match.when("failed", () => FailedDock(ui, { ...props, key: "failed" + thread.turns, reason: problem(status) || failureOf(thread), busy, early, said: said || (own ? refusalOf(replied) : "") })),
        Match.when("checking", () => ui.el("section", { class: "dock", key: "checking", "aria-label": "Merge" },
          dockHead(ui, "checking", "Checking and merging", "", stopButton("text", "stop")), mergeSteps(ui, mergingOf(thread), true))),
        Match.when("held", () => heldDock(ui, props, busy, said || (own ? refusalOf(replied) : ""), early)),
        Match.when("message", () => ui.el("form", { method: "post", class: "dock", key: "message" },
          ...(pane === "side" ? [threadField(ui, thread.id)] : []),
          ...(!writing ? []
            : request ? [setAside(ui, request.ask?.command === undefined ? "question" : "terminal", [ui.el("span", { class: "who" }, titleOf(request.title)), ui.el("span", {}, " needs you")], "See the request", props.address())]
            : state === "failed" ? [setAside(ui, "alert", ["The last turn failed"], "See why", props.address())]
            : trouble === "held" ? [setAside(ui, "alert", ["Not merged"], "See why", props.address())] : []),
          ...strip,
          Composer(ui, {
            at: pane === "main" ? "" : "side-",
            providers: props.providers,
            limits: props.limits,
            // A new turn may arrive mid-keystroke. Keep the same textarea until the thread changes.
            key: thread.id,
            thread,
            intent: props.reply,
            about: { helpers: thread.crewed, helper, stays: thread.ask !== undefined || thread.asking.length > 0, href: props.address, open: thread.crewed.find(({ id }) => id === props.open) },
            placeholder: running ? "Add something while it works" : props.placeholder ?? "Ask for a follow-up",
            choice: thread,
            ...(running && { stop: stopping }),
          }))),
        Match.exhaustive,
      ))
  },
)

// ---------------------------------------------------------------- Changes panel

/** One changed file, which opens to its diff. A closed one draws no lines, so many files stay fast. */
const ChangedFile = Page.component(
  { state: ({ first }: { readonly first: boolean }) => first },
  ({ id, file, without }: { readonly id: string; readonly first: boolean; readonly file: FileChange; /** Why its lines aren't here. */ readonly without?: "reading" | "failed" | undefined }, _services, ui) => {
    const open = ui.state.value
    return ui.el("li", {},
      Press(ui, {
        id, attrs: { class: "file", title: file.path, "aria-expanded": String(open), "aria-controls": id + "-diff", on: { click: () => ui.state.set(!open) } },
        content: [
          ui.el("span", { class: "file-mark", ...(file.created && { "data-new": "" }) }, icon(ui, file.created ? "fileAdded" : file.deleted ? "fileRemoved" : "fileDiff", { label: file.created ? "New file" : file.deleted ? "Deleted file" : "Changed file" })),
          fileName(ui, file.path), spacer(ui), ...counted(ui, file.added, file.removed),
          icon(ui, open ? "chevronDown" : "chevronRight", { size: 12 })],
      }),
      ui.el("div", { id: id + "-diff", class: "diff", role: "group", "aria-label": "Diff of " + file.path, hidden: !open }, ...(!open ? [] : [
        ...(file.lines.length ? [] : without === "reading" ? [ui.el("p", { class: "js-only" }, "Reading the diff…"), ui.el("p", { class: "no-js-only" }, "The diff of merged work needs JavaScript.")]
          : [ui.el("p", {}, without ? "Could not read the diff. Open the changes again." : "No lines to show.")]),
        ...file.lines.map((line, index) => ui.el("div", { key: index, class: "line", "data-sign": line.sign },
          ui.el("span", { class: "number" }, String(line.line ?? "")),
          ui.el("span", { class: "sign" }, line.sign === "@" || line.sign === " " ? "" : line.sign === "-" ? "−" : line.sign),
          ui.el("span", {}, line.code))),
        ...(file.cut ? [ui.el("p", {}, "The rest is too long to show.")] : []),
      ])))
  },
)

type PanelPlace = "panel" | "drawer" | "main"
const fileList = (ui: Page.TemplateUI, at: PanelPlace, files: ReadonlyArray<FileChange>, without?: "reading" | "failed") =>
  ui.el("ul", { class: "files" }, ...files.map((file, index) => ChangedFile(ui, { key: file.path, id: at + "-file-" + file.path.replace(/[^\w-]/g, "_"), first: index === 0, file, without })))

/** Reads the lines of what a helper merged, which don't come with the page. */
const readMerged = Page.ref<HTMLElement, { readonly thread: string; readonly commit: string }>()((_, { thread, commit }) => Effect.flatMap(LiveFeed, ({ readMerged }) => readMerged(thread, commit)))
const MergedFiles = Page.component(
  { uses: { feed: LiveFeed }, follows: ({ feed }) => ({ merged: feed.merged }) },
  ({ at, thread, commit, files }: { readonly at: PanelPlace; readonly thread: string; readonly commit: string; readonly files: ReadonlyArray<FileChange> }, _services, ui, { merged }) => {
    const read = merged?.thread === thread && merged.commit === commit ? merged : undefined
    return ui.el("div", { ref: readMerged({ thread, commit }) }, fileList(ui, at, read?.files ?? files, read === undefined ? "reading" : read.files ? undefined : "failed"))
  },
)

/** A commander's helper that changed files. It opens that helper's own changes. */
const helperChanges = (ui: Page.TemplateUI, { thread, changes: { files, merged } }: { readonly thread: ThreadSummary; readonly changes: HelperChanges }) => {
  const { words, tone } = standing(thread)
  return ui.el("li", { key: thread.id }, ui.el("a", { class: "helper-changes", href: threadHref(thread.id, { panel: "changes" }) },
    glyph(ui, thread),
    ui.el("span", { class: "title" }, titleOf(thread.title)),
    ui.el("span", { class: "counts" }, ...changeCount(ui, files)),
    ui.el("small", {}, ui.el("span", { "data-tone": tone }, words), files.length ? ", " + fileCount(files) : "", merged && tone !== "merged" ? thread.worktree?.helps ? " finished earlier" : " merged earlier" : "")))
}

/** The diff that a press on a file opens below the list can be out of sight. */
const showDiff = Page.ref<HTMLElement, { readonly path: string; readonly asked: boolean }>()((diff, { asked }) => Effect.sync(() => {
  if (asked) diff.scrollIntoView({ block: "nearest" })
}))

/** How a merge of `thread` goes, from the form that asks for it, which all conversations share, and what the server says.
 * `pressed` is the conversation as it was drawn when that was sent: until the page has a newer one, it still goes on,
 * also when another one was pressed since. */
const mergeRun = (run: { readonly _tag: string; readonly input?: { readonly thread?: string | undefined } }, thread: string, conversation: Conversation, pressed: Conversation | undefined) => {
  const { state, refused } = conversation
  const own = run.input?.thread === thread
  const busy = state === "merging" || (own && run._tag === "Pending") || (pressed === conversation && (!own || run._tag === "Succeeded"))
  const doing = !busy ? undefined : queues(conversation) ? "Waiting" : state === "held" || checksAgain(conversation) ? "Checking" : "Merging"
  return { busy, doing, said: busy ? "" : (own && refusalOf(run)) || (refused ?? "") }
}

/** Asks the server to merge the conversation into the main branch, and says what became of it. */
const MergeForm = Page.component(
  { uses: { status: RouterStatus }, follows: ({ status }) => ({ run: status.form(merge) }), state: () => undefined as Conversation | undefined },
  ({ id, thread, conversation, pressed, intent, text, again = false, words, label }: { /** What `mergeRun` asks for, when another form of the row sent it. */ readonly pressed?: Conversation | undefined; readonly id: string; readonly thread: string; readonly conversation: Conversation; readonly intent: Intent<"merge">; readonly text: string; /** Whether it takes one that was held back. */ readonly again?: boolean; readonly words?: string; /** Its name, where the text alone says too little. */ readonly label?: string }, _services, ui, { run }) => {
    const { state, head } = conversation
    const { busy, doing, said } = mergeRun(run, thread, conversation, pressed ?? ui.state.value)
    return ui.el("form", { method: "post", class: "merge", on: { submit: () => ui.state.set(conversation) } },
      ui.el("input", { type: "hidden", name: "thread", value: thread }), ui.el("input", { type: "hidden", name: "head", value: head ?? "" }),
      // Off, it can still be focused, which tells why.
      Button(ui, { id, submit: true, text: doing ?? text, busy: busy || (state !== "ready" && !again) || head === undefined, attrs: { ...intent, ...(words !== undefined && { "aria-describedby": id + "-why" }), ...(label !== undefined && !busy && { "aria-label": label }) } }),
      ...(words === undefined ? [] : [ui.el("p", { id: id + "-why", class: "merge-why" }, words)]),
      // A list has its own place for that.
      ...(words === undefined ? [] : [notice(ui, said)]))
  },
)

/** All that a conversation changed, on its branch and not committed yet, against the main branch. One file at a
 * time shows its diff, below the list. */
const BranchChanges = Page.component(
  { state: () => undefined as string | undefined },
  ({ at, intent, shown: { thread, conversation, files, by, helpers, unread } }: { readonly at: PanelPlace; readonly shown: Extract<ShownChanges, { readonly of: "conversation" }>; readonly intent: Intent<"merge"> }, _services, ui) => {
    const main = conversation.target ?? "main"
    const chosen = ui.state.value
    const file = files.find(({ path }) => path === chosen) ?? files[0]
    const namesOf = (path: string) => (by[path] ?? []).map(({ title }) => titleOf(title))
    const byOf = (path: string) => {
      const names = namesOf(path)
      return names.length === 0 ? [] : [ui.el("small", { class: "by", title: names.join(", ") }, changedBy(names))]
    }
    const left = conversation.left.map((id) => titleOf(helpers.find((helper) => helper.id === id)?.title ?? "a deleted helper"))
    const again = !unread && canCheckAgain(thread, helpers)
    return ui.el("div", { class: "branch-changes" },
      ui.el("div", { class: "branch-head" }, icon(ui, "gitBranch"), ui.el("span", { class: "branch-name", title: conversation.branch }, conversation.branch), ui.el("span", { class: "distance" }, distance(conversation, main))),
      MergeForm(ui, { id: at + "-merge", thread: thread.id, conversation, intent, again, text: again ? againText(conversation) : "Merge into " + main, words: unread ? "Reading its changes…" : mergeWords(conversation, main, { files: files.length, crewed: helpers.length > 0, left, again }) }),
      ...(file === undefined ? [] : [
        ui.el("ul", { class: "files", "aria-label": "Changed files" }, ...files.map(({ path, added, removed, created, deleted }) => ui.el("li", { key: path }, Press(ui, {
          id: at + "-branch-file-" + path.replace(/[^\w-]/g, "_"),
          attrs: { class: "file branch-file", title: path + (created ? ", new" : deleted ? ", deleted" : ""), "aria-pressed": String(path === file.path), on: { click: () => ui.state.set(path) } },
          content: [ui.el("span", { class: "path" }, path), ...byOf(path), ui.el("span", { class: "counts" }, ...counted(ui, added, removed), ...(created || deleted ? [unseen(ui, created ? "New file" : "Deleted file")] : []))],
        })))),
        ui.el("section", { class: "file-diff", "aria-label": "Diff of " + file.path, ref: showDiff({ path: file.path, asked: chosen === file.path }) },
          ui.el("header", {}, ui.el("span", { class: "path", title: file.path }, file.path), ...byOf(file.path), ui.el("span", { class: "counts" }, ...counted(ui, file.added, file.removed))),
          ui.el("div", { class: "lines" },
            ...file.lines.map(({ sign, code }, index) => ui.el("div", { key: index, class: "line", "data-sign": sign }, ui.el("span", { class: "sign" }, sign === "@" || sign === " " ? "" : sign === "-" ? "−" : sign), ui.el("span", {}, code))),
            ...(file.lines.length ? [] : [ui.el("p", {}, "No lines to show.")]), ...(file.cut ? [ui.el("p", {}, "The rest is too long to show.")] : []))),
      ]))
  },
)

type PanelNode = Page.TemplateNode<RouterStatus | LiveFeed, LiveFeed | Room>
/** The panel's body, and what stands below it. */
const changesPanel = (ui: Page.TemplateUI, at: PanelPlace, { shown, shared, checkout, intent, merge, phone }: ChangesProps & { readonly phone?: boolean }): ReadonlyArray<PanelNode> => {
  const body = (...content: ReadonlyArray<PanelNode>): PanelNode => ui.el("div", { class: "panel-body", key: shown.of }, ...content)
  const Commit = at === "panel" ? PanelCommit : DrawerCommit
  return Match.value(shown).pipe(
    Match.when({ of: "helper" }, ({ thread: { id, worktree }, changes, unread }) => {
      const { files = [], merged, lost } = changes ?? {}
      return [
        body(
          ...(merged && files.length && worktree?.state !== "merged" ? [ui.el("p", { key: "earlier" }, worktree?.helps ? "It has nothing new. This is what it finished earlier." : "It has nothing new. This is what it merged earlier.")] : []),
          ...(lost ? [ui.el("p", { key: "lost" }, files.length ? "Git no longer knows what some of its merges changed." : "Git no longer knows what this merge changed.")] : []),
          ...(files.length === 0 ? lost ? [] : [ui.el("p", { key: "none" }, unread ? "Reading its changes…" : "No changes")]
            : merged ? [MergedFiles(ui, { key: "merged " + id, at, thread: id, commit: merged, files })] : [fileList(ui, at, files)])),
        worktree ? mergeStatus(ui, worktree) : ui.el("div", { class: "commit" }, notice(ui, "It only tests. Nothing it changes in its worktree is merged.", { tone: "note", class: "merge-said" })),
      ]
    }),
    Match.when({ of: "conversation" }, (shown) => [body(BranchChanges(ui, { key: shown.thread.id, at, shown, intent: merge }))]),
    Match.when({ of: "shares" }, ({ thread, lead }) => [body(ui.el("p", { key: "shares" }, thread.aside ? "Its work was set aside, so none of it counts as a change of the conversation. "
      : "It works in its commander's folder. What it commits there is part of the conversation's changes. ",
      ...(lead ? [ui.el("a", { href: threadHref(lead.id, { panel: "changes" }) }, "Changes of the conversation")] : [])))]),
    Match.when({ of: "crew" }, ({ helpers, unread }) => [
      body(
        helpers.length ? ui.el("ul", { class: "changed-by", "aria-label": "Helpers that changed files" }, ...helpers.map((helper) => helperChanges(ui, helper)))
          : ui.el("p", {}, unread ? "Reading what the helpers changed…" : "No changes yet. When a helper changes files, it is listed here."),
        SharedFiles(ui, { key: "shared", at, files: shared, checkout, intent, phone })),
    ]),
    Match.when({ of: "checkout" }, () => [
      body(ui.el("p", { class: "shared-label", title: checkout.path }, sharedWords(shared.length, checkout) + "."), ...(shared.length ? [fileList(ui, at, shared)] : [])),
      Commit(ui, { intent, checkout, files: shared.length, phone }),
    ]),
    Match.exhaustive,
  )
}

/** The Changes panel's footer: a message and a button that commit every uncommitted file of the main
 * checkout. It is drawn in the desktop panel and in the phone drawer, so each gets its own control ids. A
 * refusal or a commit's hash shows below it; a commit clears the message. */
const commitForm = (place: PanelPlace) =>
  Page.component(
    {
      uses: { status: RouterStatus },
      follows: ({ status }) => ({ run: status.form(commit) }),
    },
    (
      props: { readonly intent: Intent<"commit">; readonly checkout: Place; readonly files: number; readonly phone?: boolean | undefined },
      _services,
      ui,
      { run },
    ) => {
      const pending = run._tag === "Pending"
      const issues = Form.field(run, { name: "message", id: `${place}-commit-message` })
      // What a refused post sent, so the server's redraw keeps it; a commit starts empty.
      const typed = run._tag === "Idle" || run._tag === "Succeeded" ? "" : (run.input.message ?? "")
      const said =
        run._tag === "Succeeded"
          ? committed(run.result, props.checkout)
          : run._tag === "Refused"
            ? run.error.message
            : run._tag === "Failed"
              ? run.message
              : ""
      return ui.el(
        "form",
        { method: "post", class: "commit" },
        TextField(ui, { id: `${place}-commit-field`, class: "commit-field", name: "message", label: "Commit message", look: props.phone ? "boxed" : "flat",
          error: issues.issues.map((issue) => issue.message).join(" "), attrs: { value: typed, required: true, autocomplete: "off", placeholder: "Commit message" } }),
        ...(props.phone ? [] : [ui.el("small", { key: "count" }, props.files === 0 ? "Nothing to commit" : (props.files > 1 ? "All " : "") + plural(props.files, "file"))]),
        // Only a clean tree has nothing to commit; the server still says so if another tab got there first.
        Button(ui, {
          id: `${place}-commit`, submit: true, look: props.phone ? "main" : "plain", wide: props.phone, icon: "gitCommit", busy: pending || props.files === 0,
          text: pending ? "Committing…" : !props.phone ? "Commit" : props.files === 0 ? "Nothing to commit" : "Commit " + plural(props.files, "file"),
          attrs: { ref: Form.resetOnSuccess(), ...props.intent },
        }),
        notice(ui, said, { tone: run._tag === "Succeeded" ? "ok" : "fault" }),
      )
    },
  )
const PanelCommit = commitForm("panel")
const DrawerCommit = commitForm("drawer")
const MainCommit = commitForm("main")

/** Below a commander's helpers: the uncommitted files of the main checkout, in one line that opens. A commit
 * takes them away, so what it did shows in their place and has the focus that was in the form. */
const SharedFiles = Page.component(
  { uses: { status: RouterStatus }, follows: ({ status }) => ({ run: status.form(commit) }) },
  ({ at, files, checkout, intent, phone }: { readonly at: PanelPlace; readonly files: ReadonlyArray<FileChange>; readonly checkout: Place; readonly intent: Intent<"commit">; readonly phone?: boolean | undefined }, _services, ui, { run }) => {
    const Commit = at === "panel" ? PanelCommit : DrawerCommit
    return ui.el("div", { class: "shared", ref: keepSaid() },
      files.length ? disclosure(ui, { key: "files", look: "row", words: [ui.el("span", {}, sharedWords(files.length, checkout))], open: run._tag !== "Idle" && run._tag !== "Succeeded" },
        fileList(ui, at, files), Commit(ui, { intent, checkout, files: files.length, phone }))
      : run._tag === "Succeeded" ? ui.el("p", { key: "said", class: "notice", role: "status", "data-tone": "ok", tabindex: "-1" }, committed(run.result, checkout)) : "")
  },
)

// ---------------------------------------------------------------- Pages

// Draft text stays in this tab. The IDs of the last pair opened, and which crews are open, survive
// closing it.
const storageOf = (key: string) => (key === lastPair || key === crewsKey ? localStorage : sessionStorage)
const readStored = Option.liftThrowable((key: string) => storageOf(key).getItem(key))
const saveStored = Option.liftThrowable((key: string, value: string) => {
  const storage = storageOf(key)
  if (value === "") storage.removeItem(key)
  else storage.setItem(key, value)
})
const lastPair = "adeptus-code:pair"
const decodePair = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String])))
const decodeDraft = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({
  ...Choice,
  text: Schema.String,
  turns: Schema.optional(Schema.Number),
  submitted: Schema.optional(Schema.String),
  // The messages that waited when `submitted` was sent, so it is told from one with the same words.
  known: Schema.optional(Schema.Array(Schema.String)),
  // The helper that it is about, where the address doesn't say so.
  about: Schema.optional(Schema.String),
})))

type Draft = Option.Option.Value<ReturnType<typeof decodeDraft>>
/** The place of New thread's draft, where a thread's has its ID. */
const newDraft = "new"
/** What stays of New thread's draft once `thread` is open: what was typed after it was sent, if this is the
 * thread that it started. Undefined if the draft has nothing to do with it. */
export const leftOf = ({ text, submitted }: Pick<Draft, "text" | "submitted">, { turns, latest }: Pick<OpenThread, "turns" | "latest">): string | undefined =>
  submitted?.trim() && turns === 1 && latest.trim() === submitted.trim() ? text.slice(text.startsWith(submitted) ? submitted.length : text.length).trim() : undefined

// If session storage is unavailable, still let the reader copy a draft on deletion.
const unsavedDrafts = new Map<string, string>()
const keepDraft = Page.ref<HTMLElement, Pick<OpenThread, "id" | "turns" | "latest" | "queued"> & Choice & {
  about: string | undefined
  restore: (choice: Choice & { readonly about: string | undefined }) => Effect.Effect<void>
  /** The last message that the server took, which can be a moment before the page has read it. Until
   * the text goes, the next message would repeat it. */
  accepted: string | undefined
  /** Whether the server didn't take the last message, so the draft wasn't sent after all. */
  refused: boolean
  /** Runs once the server has the message. */
  sent: Effect.Effect<void>
}>()(
  (composer, { id, turns, latest, queued, mode, model, effort, about, restore, accepted, refused, sent }, _, signal) => Effect.gen(function* () {
    const key = "adeptus-code:draft:" + id
    const field = composer.querySelector<HTMLTextAreaElement>('textarea[name="prompt"]')!
    const saved = Option.getOrUndefined(Option.flatMap(readStored(key), decodeDraft))
    let submitted = refused ? undefined : saved?.submitted
    if (saved?.submitted !== submitted) saveStored(key, JSON.stringify({ ...saved, submitted }))
    // A start can leave New thread before its message box hears that it worked. If the box hears first, it
    // is empty by now, and `Dictation` knows what it sent.
    if (id !== newDraft) {
      const begun = Option.getOrUndefined(Option.flatMap(readStored("adeptus-code:draft:" + newDraft), decodeDraft))
      const left = begun && leftOf(begun, { turns, latest })
      if (left !== undefined) {
        saveStored("adeptus-code:draft:" + newDraft, left && JSON.stringify({ ...begun, text: left, submitted: undefined }))
        yield* forgetNew
        // What was being said there was for this thread.
        yield* Effect.flatMap(Dictation, ({ move }) => move(newDraft, id))
      } else if (turns === 1) yield* Effect.flatMap(Dictation, ({ began }) => began(newDraft, id, latest))
    }
    let known = saved?.known
    const write = () => {
      if (submitted && !field.value.startsWith(submitted)) submitted = undefined
      const result = saveStored(key, field.value && JSON.stringify({ text: field.value, mode, model, effort, turns, submitted, known, about }))
      if (Option.isNone(result)) unsavedDrafts.set(id, field.value)
      else unsavedDrafts.delete(id)
    }
    const differs = (choice: Choice & { readonly about?: string | undefined }) => about !== choice.about || mode !== choice.mode || model !== choice.model || effort !== choice.effort
    // The user can keep typing while the server accepts the prefix sent with Cmd+Enter.
    const waits = queued.some(({ id, text }) => text === submitted?.trim() && !known?.includes(id))
    if (submitted && saved?.turns !== undefined && (waits || accepted?.trim() === submitted.trim() || (turns > saved.turns && latest === submitted.trim()))) {
      if (!field.value) field.value = saved.text
      if (field.value.startsWith(submitted)) field.setRangeText("", 0, submitted.length, "preserve")
      if (id === newDraft) yield* Effect.andThen(forgetNew, Effect.flatMap(Dictation, ({ starts }) => starts(submitted!)))
      submitted = undefined
      write()
      field.dispatchEvent(new Event("input", { bubbles: true }))
      // Send goes away with the text.
      if (composer.contains(document.activeElement)) field.focus()
      yield* Effect.forkDetach(sent)
    } else if (saved && (!field.value || saved.turns !== turns)) {
      if (saved.turns !== turns) submitted = undefined
      saveStored(key, JSON.stringify({ ...saved, turns, submitted }))
      if (!field.value) {
        field.value = saved.text
        field.dispatchEvent(new Event("input", { bubbles: true }))
      }
      if (differs(saved)) return yield* restore({ mode: saved.mode, model: saved.model, effort: saved.effort, about: saved.about })
    } else if (saved && differs(saved)) {
      write()
    }
    // Before the message box draws itself again, which ends this listener.
    field.addEventListener("input", write, { capture: true, signal })
    field.form!.addEventListener("submit", () => {
      submitted = field.value
      known = queued.map(({ id }) => id)
      write()
    }, { capture: true, signal })
  }),
)

/** Remembers the last pair whose threads both exist. */
const rememberPair = Page.ref<HTMLElement, { readonly id: string; readonly with: string | undefined; readonly pair: boolean }>()(
  (_, { id, with: side, pair }) => Effect.sync(() => {
    if (pair) saveStored(lastPair, JSON.stringify([id, side]))
  }),
)
const readPair = Page.ref<HTMLElement, { show: (href: string) => Effect.Effect<void> }>()((_, { show }) =>
  Option.match(Option.flatMap(readStored(lastPair), decodePair), {
    onNone: () => Effect.void,
    onSome: ([main, side]) => show(pairHref(main, side)),
  }),
)
const ReopenPair = Page.component({ state: () => "" }, (_: {}, _services, ui) =>
  ui.state.value
    ? buttonLink(ui, { class: "reopen", href: ui.state.value, text: "Reopen last pair" })
    : ui.el("span", { hidden: true, ref: readPair({ show: ui.state.set }) }),
)

const planNames: Readonly<Record<Provider, { readonly name: string; readonly tool: string; readonly install: string }>> = {
  claude: { name: "Claude", tool: "Claude Code", install: "https://claude.com/product/claude-code" },
  codex: { name: "ChatGPT", tool: "Codex", install: "https://developers.openai.com/codex/cli" },
}

const connect = FormAction.define({ input: Schema.Struct({ provider: Provider }), success: Schema.Void, error: Schema.String })
const cancel = FormAction.define({ input: Schema.Struct({ provider: Provider }), success: Schema.Void, error: Schema.String })
/** The code Claude's sign-in page shows. It goes to Claude Code as one line. */
const finish = FormAction.define({
  input: Schema.Struct({ code: Schema.Trim.check(Schema.isPattern(/^\S+$/, { message: "Paste the whole code, without spaces." })) }),
  success: Schema.Void,
  error: Schema.String,
})

/** Moves the focus without moving the page under a pointer. Someone who uses the keyboard sees where it went. */
const focusQuietly = (element: HTMLElement) => {
  element.focus({ preventScroll: true })
  if (!element.matches(":focus-visible")) return
  // This scroll isn't the person's, even while they scroll.
  guardOf(element.ownerDocument).regions.forEach((region) => region.doubt())
  element.scrollIntoView({ block: "center" })
}

/** Moves focus to the first heading inside when the control that had it goes away, as Connect,
 * Cancel and the code field do when the sign-in moves on. Otherwise it would fall to the page's body.
 * A button that was disabled only while its form was sent gets focus back. */
const keepFocus = Page.ref<HTMLElement>()((card) =>
  Effect.asVoid(Effect.acquireRelease(
    Effect.sync(() => {
      let focused: EventTarget | null = null
      const enter = (event: FocusEvent) => { focused = event.target }
      // Leaving a control that is still here is the reader's own move, unless they left the window,
      // such as to sign in: then it stays the active element. A button that is disabled while its
      // form is sent loses focus without anyone moving it.
      const leave = ({ target }: FocusEvent) => queueMicrotask(() => {
        if (focused === target && target instanceof Element && target.isConnected && !target.matches(":disabled") && card.ownerDocument.activeElement !== target) focused = null
      })
      const changed = new MutationObserver(() => {
        if (!(focused instanceof HTMLElement) || focused.matches(":disabled") && focused.isConnected) return
        const lost = card.ownerDocument.activeElement === card.ownerDocument.body
        if (focused.isConnected) return lost ? focusQuietly(focused) : undefined
        focused = null
        const heading = card.querySelector<HTMLElement>("h1, h2")
        if (lost && heading) focusQuietly(heading)
      })
      card.addEventListener("focusin", enter)
      card.addEventListener("focusout", leave)
      changed.observe(card, { childList: true, subtree: true, attributeFilter: ["disabled"] })
      return () => {
        changed.disconnect()
        card.removeEventListener("focusin", enter)
        card.removeEventListener("focusout", leave)
      }
    }),
    (stop) => Effect.sync(stop),
  )),
)

/** One plan: whether its agent is signed in, and the steps while someone signs in. */
const planCard = (provider: Provider) =>
  Page.component(
    {
      uses: { status: RouterStatus },
      follows: ({ status }) => ({ started: status.form(connect), finished: status.form(finish) }),
      state: () => ({
        // The answer to a code from an earlier sign-in, which the next one must not show.
        past: undefined as unknown,
      }),
    },
    (
      { account, intents }: { readonly account: Account; readonly intents: { readonly connect: Intent<"connect">; readonly finish: Intent<"finish">; readonly cancel: Intent<"cancel"> } },
      _services,
      ui,
      { started, finished: answered },
    ) => {
      const { past } = ui.state.value
      const finished: typeof answered = answered === past ? { _tag: "Idle" } : answered
      const { name, tool, install } = planNames[provider]
      const pending = started._tag === "Pending" && started.input.provider === provider
      const refusal = started._tag === "Refused" && started.input.provider === provider ? started.error : ""
      const issues = Form.field(finished, { name: "code", id: provider + "-code" })
      // Both cards follow the code's form, and only the one that asks for the code shows its errors.
      const unsent = !account.paste ? "" : finished._tag === "Refused" ? finished.error : issues.issues.map(({ message }) => message).join(" ")
      const named = ui.el("input", { type: "hidden", name: "provider", value: provider })
      const start = (label: string) =>
        ui.el("form", { method: "post", on: { submit: () => ui.state.update((s) => ({ ...s, past: answered })) } }, named, Button(ui, { id: provider + "-connect", submit: true, look: "main", text: pending ? "Opening…" : label, busy: pending, attrs: intents.connect }))
      const steps = Match.value(account.state).pipe(
        Match.when("missing", () => [ui.el("p", {}, `${tool} runs ${name} and isn't installed on this computer. `, ui.el("a", { href: install, target: "_blank", rel: "noreferrer" }, "Install " + tool), ", then restart this app.")]),
        Match.when("connected", () => [ui.el("p", {}, `${name} models run on your plan.`)]),
        Match.when("disconnected", () => [ui.el("p", {}, `Sign in with the account that has your ${name} plan.`), start("Connect " + name)]),
        Match.when("unanswered", () => [ui.el("p", {}, `${tool} didn't say whether it is signed in. This computer may be busy. Reload the page to ask again.`), start("Connect " + name)]),
        Match.when("connecting", () => [
          ...(account.url === undefined ? [ui.el("p", {}, "Getting the sign-in link… ", ui.el("a", { class: "no-js-only", href: "/connect" }, "Show it"))] : [
            ui.el("p", {}, ui.el("a", { href: account.url, target: "_blank", rel: "noreferrer" }, `Open the ${name} sign-in page`),
              account.code ? " and enter this code:" : ". If it shows a code, paste it here."),
            ...(account.code ? [ui.el("p", { class: "device-code" }, account.code)] : []),
            ...(account.paste ? [ui.el("form", { method: "post", class: "paste" },
              TextInput(ui, { id: provider + "-code", label: "Code from the sign-in page", look: "boxed", attrs: { required: true, autocomplete: "off", placeholder: "Paste the code", ...issues.control } }),
              Button(ui, { id: provider + "-finish", submit: true, look: "main", text: "Finish", busy: finished._tag === "Pending", attrs: intents.finish }))] : []),
          ]),
          // Without JavaScript nothing tells the page that the sign-in went through.
          ...(account.url === undefined ? [] : [ui.el("a", { class: "no-js-only", href: "/connect" }, "I've signed in")]),
          ui.el("form", { method: "post" }, named, Button(ui, { id: provider + "-cancel", submit: true, text: "Cancel", attrs: intents.cancel })),
        ]),
        Match.exhaustive,
      )
      return ui.el("section", { class: "plan", ref: keepFocus(), "data-state": account.state, "aria-labelledby": provider + "-plan" },
        ui.el("h2", { id: provider + "-plan", tabindex: "-1" }, name, ui.el("span", { class: "plan-state", role: "status" },
          { missing: "Not installed", disconnected: "Not connected", unanswered: "No answer", connecting: "Waiting for you", connected: "Connected" }[account.state])),
        ...steps,
        notice(ui, refusal || unsent || account.error || ""),
      )
    },
  )
const ClaudePlan = planCard("claude")
const CodexPlan = planCard("codex")

/** Signs the agents in to the user's own plans, through each agent's official login. */
export const connectPage = Page.define({
  path: "/connect",
  query: () => Route.query(Plans, {}),
  actions: { connect, finish, cancel },
  head: () => ({ title: "Connect your plans · Adeptus Code" }),
  view: (page, ui) => {
    const intents = { connect: page.intent("connect"), finish: page.intent("finish"), cancel: page.intent("cancel") }
    return ui.el("div", { class: "thread fresh" },
      ui.el("div", { class: "welcome plans" },
        ui.el("h1", focusHere, "Connect your plans"),
        ui.el("p", {}, "Agents run on your own Claude and ChatGPT plans, never on API billing. You sign in on their pages, and this app never sees your password."),
        ClaudePlan(ui, { account: page.data.claude, intents }),
        CodexPlan(ui, { account: page.data.codex, intents })))
  },
})

/** Tells the guard where the inbox's answers stand. */
const inboxStands = Page.ref<HTMLElement>()((scroller, _, signal) => Effect.sync(() => { standsIn(scroller.querySelector(".inbox")!, scroller, signal) }))

/** One thread that waits for the user, with the answers its agent offers. */
const InboxItem = Page.component(
  {
    uses: { status: RouterStatus },
    follows: ({ status }) => ({ run: status.form(answer) }),
  },
  ({ thread, href, intent, held, hold }: {
    readonly thread: ThreadSummary; readonly href: string; readonly intent: Intent<"answer">
    /** What the item asked that held back a press last. */
    readonly held: string
    readonly hold: (asks: string) => Effect.Effect<void>
  }, _services, ui, { run }) => {
    const { question, recommended, others, command } = thread.ask ?? { question: "", recommended: "Try again from where you stopped.", others: [], command: undefined }
    const mine = run._tag !== "Idle" && run.input.thread === thread.id
    const said = !mine ? "" : run._tag === "Refused" ? run.error : run._tag === "Failed" ? run.message
      : run._tag === "Invalid" ? run.issues.map(({ message }) => message).join(" ") : ""
    // An answer starts a turn, and a thread runs one at a time.
    const busy = thread.state === "running" || (mine && run._tag === "Pending")
    const asks = `${thread.id} ${thread.turns} ${thread.askedAt} ${JSON.stringify(thread.ask)}`
    const early = !said && !busy && held === asks
    const form = (key: string, ...controls: ReadonlyArray<Page.TemplateNode>) =>
      ui.el("form", { key, method: "post", class: "answer" }, threadField(ui, thread.id), ui.el("input", { type: "hidden", name: "question", value: question }),
        ...(command === undefined ? [] : [ui.el("input", { type: "hidden", name: "command", value: command })]), ...controls)
    const button = (key: string, look: "main" | "plain", text: string, attrs = {}) => Button(ui, { id: `answer-${thread.id}-${key}`, submit: true, look, text, disabled: busy, attrs: { ...intent, ...attrs } })
    const offer = (key: string, look: "main" | "plain", text: string) =>
      form(key, ui.el("input", { type: "hidden", name: "prompt", value: text }), button(key, look, text, answering(`${thread.turns} ${thread.askedAt}`)))
    return ui.el("section", { class: "plan ask", "aria-labelledby": "ask-" + thread.id, on: { click: (event: Event) => isHeld(event) ? hold(asks) : undefined } },
      ui.el("h2", { id: "ask-" + thread.id }, ui.el("a", { href }, titleOf(thread.title)), ui.el("span", { class: "plan-state" }, command !== undefined ? "Approval" : thread.ask ? "Question" : "Turn failed")),
      ui.el("p", { class: "ask-text" }, question || thread.preview || "The agent stopped with an error. Open the thread to see it."),
      ...(command === undefined ? [] : [codeBlock(ui, command)]),
      ...(thread.state === "running" ? [ui.el("p", { role: "status" }, "Still working. You can answer when this turn ends.")] : []),
      // The server can't know whether to recommend a command it held back.
      ...(command === undefined ? [ui.el("p", { class: "ask-label" }, "Recommended")] : []),
      offer("recommended", command === undefined ? "main" : "plain", recommended),
      ...others.map((text, index) => offer("other-" + index, "plain", text)),
      form("own",
        TextInput(ui, { id: "answer-" + thread.id, look: "boxed", label: (command === undefined ? "Your answer to " : "What to do instead, for ") + titleOf(thread.title), attrs: {
          name: "prompt", required: true, autocomplete: "off",
          // Nothing but the button's own words approves a command.
          placeholder: command === undefined ? "Or write your own" : "Or say what to do",
        } }),
        button("send", "plain", "Send")),
      notice(ui, early ? heldPress : said, early ? { tone: "note" } : {}),
    )
  },
)

/** The inbox. It says of one item at most that it held back a press, until an answer is sent. */
const InboxList = Page.component({ state: () => "" }, ({ items, intent }: { readonly items: ReadonlyArray<ThreadSummary>; readonly intent: Intent<"answer"> }, _services, ui) =>
  ui.el("div", { class: "welcome plans inbox", ref: keepFocus(), on: { submit: () => ui.state.set("") } },
    ui.el("h1", focusHere, "Inbox"),
    ui.el("p", { role: "status" }, items.length ? `${items.length} ${items.length === 1 ? "thread needs" : "threads need"} you.` : "Nothing needs you right now."),
    ...items.map((thread) => InboxItem(ui, { key: thread.id, thread, href: threadHref(thread.id), intent, held: ui.state.value, hold: ui.state.set }))))

/** Everything that waits for the user, in one list. */
export const inboxPage = Page.define({
  path: "/inbox",
  query: () => Route.query(Workspace, {}),
  actions: { answer },
  head: () => ({ title: "Inbox · Adeptus Code" }),
  view: (page, ui) =>
    ui.el("div", { class: "thread fresh", ref: inboxStands() }, InboxList(ui, { items: needsYou(page.data.threads), intent: page.intent("answer") })),
})

/** Moves the focus to the page's heading when the link that had it is hidden, as when a phone goes
 * from the threads to the form. The router doesn't, since both are one page. */
const followShown = Page.ref<HTMLElement, { readonly form: boolean }>()((heading) => Effect.sync(() => {
  const active = heading.ownerDocument.activeElement
  if (active instanceof HTMLElement && active !== heading.ownerDocument.body && !active.checkVisibility()) heading.focus()
}))

/** Asks for the plans that aren't connected, or for none. A plan whose agent hasn't answered yet isn't asked for. */
export const connectWords = (plans: Partial<Record<Provider, Account["state"]>>) => {
  const without = Provider.literals.filter((provider) => plans[provider] !== undefined && plans[provider] !== "connected").map((provider) => planNames[provider].name)
  return without.length === 0 ? [] : [`Connect your ${without.join(" and ")} ${without.length === 1 ? "plan" : "plans"}`]
}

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
      ui.el(
        "form",
        { method: "post", class: "composer-area" },
        ...(sides ? [ui.el("p", { class: "crew-ready" }, "Say what you want and start. The crew is ready as it is, and you can change it while they work."), NewCrewField(ui, { key: "crew", usual })] : []),
        ui.el("div", { class: "dock" }, Composer(ui, { at: "", providers, limits, intent: page.intent("start"), placeholder: sides ? "What should they build?" : agentDoes, choice: { mode: "build", ...runs } })),
      ),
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

// ---------------------------------------------------------------- The view of main

/** A little larger than beside a line of History. */
const mainMark = (ui: Page.TemplateUI, mark: Mark) => markBeside(ui, mark, 0.93)
/** From a row that goes to another group, to the headline that counts them. In a row that stays, what was pressed
 * gives way to the button that says how it goes, and that to the row's title. */
const keepHeadline = followFocus((view, last) => {
  const thread = last.closest("form")?.querySelector<HTMLInputElement>('[name="thread"]')?.value
  const title = thread === undefined ? null : view.querySelector<HTMLElement>("#on-" + CSS.escape(thread))
  return title?.closest("li")?.querySelector<HTMLElement>("form.merge button") ?? title ?? view.querySelector("h1")
})
const lineCounts = (ui: Page.TemplateUI, { added, removed }: { readonly added: number; readonly removed: number }) => ui.el("span", { class: "counts" }, ...counted(ui, added, removed))

/** Puts a conversation away, or takes it back. */
const awayForm = (ui: Page.TemplateUI, id: string, thread: string, to: "away" | "back", intent: Intent<"putAway">, button: Page.TemplateNode) =>
  ui.el("form", { method: "post", key: id },
    ui.el("input", { type: "hidden", name: "thread", value: thread }), ui.el("input", { type: "hidden", name: "to", value: to }), button)

/** A conversation that isn't on the main branch. */
const AboveRow = Page.component(
  { uses: { status: RouterStatus }, follows: ({ status }) => ({ run: status.form(merge) }), state: () => undefined as Conversation | undefined },
  ({ row: { thread, mark, about, state, why, fault, lines, action, again, asks, awayable }, merge: intent, putAway }: { readonly row: Above; readonly merge: Intent<"merge">; readonly putAway: Intent<"putAway"> }, _services, ui, { run }) => {
    const { id, conversation } = thread
    const title = titleOf(thread.title)
    const { said, busy } = conversation ? mergeRun(run, id, conversation, ui.state.value) : { said: "", busy: false }
    const href = action === "answer" && asks !== undefined ? threadHref(asks) : threadHref(id)
    return ui.el("li", { class: "main-row" },
      ui.el("span", { class: "mark" }, mark === "question" || mark === "approval" ? stateTile(ui, mark) : mainMark(ui, mark === "ready" ? "waits" : mark)),
      ui.el("div", { class: "words" }, ui.el("a", { class: "title", href, id: "on-" + id }, title), ui.el("small", {}, about)),
      ui.el("div", { class: "words" }, ui.el("span", { class: "state", ...(fault && { "data-tone": "fault" }), title: state }, state),
        ui.el("small", { role: "status", ...(said && { "data-tone": "fault" }), title: said || why }, said || why)),
      lineCounts(ui, lines),
      ui.el("div", { class: "does" },
        ...(!awayable || busy ? [] : [actions(ui, { label: "More for " + title, icon: "kebab" },
          ...(again && conversation?.head !== undefined ? [ui.el("form", { method: "post", key: "again-" + id, on: { submit: () => ui.state.set(conversation) } },
            ui.el("input", { type: "hidden", name: "thread", value: id }), ui.el("input", { type: "hidden", name: "head", value: conversation.head }),
            Press(ui, { id: "again-" + id, submit: true, content: [againText(conversation)], attrs: { ...intent } }))] : []),
          awayForm(ui, "away-" + id, id, "away", putAway, Press(ui, { id: "put-away-" + id, submit: true, content: ["Put away"], attrs: { ...putAway } })))]),
        // With a key, since the menu before it goes meanwhile: made anew, it would forget that it was pressed.
        // At once, so that the press is seen and what had the focus has a place to give it to.
        Match.value(busy ? "merge" : action).pipe(
          Match.when("merge", () => conversation ? MergeForm(ui, { key: "merge", id: "merge-" + id, thread: id, conversation, pressed: ui.state.value === conversation ? conversation : undefined, intent, text: "Merge", label: "Merge " + title }) : ""),
          Match.when("answer", () => buttonLink(ui, { href, text: "Answer", attrs: { "aria-label": "Answer " + title } })),
          Match.when("pick", () => buttonLink(ui, { href: threadHref(id, { write: "1" }), text: "Pick up", attrs: { "aria-label": "Pick up " + title } })),
          Match.orElse(() => ""))))
  },
)

const landedRow = (ui: Page.TemplateUI, { thread, words, commit, at, ...lines }: Arrival) =>
  ui.el("li", { class: "main-row landed", key: thread.id + commit },
    ui.el("span", { class: "mark" }, mainMark(ui, "done")),
    ui.el("a", { class: "title", href: threadHref(thread.id) }, titleOf(thread.title)),
    ui.el("span", { class: "pieces" }, words),
    lineCounts(ui, lines),
    ui.el("span", { class: "does" }, ui.el("code", {}, commit), ui.el("time", {}, at ? clock(at) : "")))

/** What the person changed in the main folder, which belongs to no conversation. Its form opens below it. */
const OwnRow = Page.component(
  { uses: { status: RouterStatus }, follows: ({ status }) => ({ run: status.form(commit) }) },
  ({ files, checkout, intent }: { readonly files: ReadonlyArray<FileChange>; readonly checkout: Place; readonly intent: Intent<"commit"> }, _services, ui, { run }) =>
    ui.el("section", { class: "main-own", ref: keepSaid() },
      files.length ? disclosure(ui, { key: "files", class: "own-files", head: "main-row", open: run._tag !== "Idle" && run._tag !== "Succeeded", words: [
          ui.el("span", { class: "words" }, ui.el("span", { class: "title" }, "Your changes in the main folder"), ui.el("small", {}, plural(files.length, "file"))),
          ui.el("span", { class: "words" }, ui.el("span", { class: "state" }, "Not committed"), ui.el("small", {}, checkout.branch === undefined ? "On no branch" : "On " + checkout.branch)),
          ui.el("span", { class: "counts" }, ...changeCount(ui, files)),
          ui.el("span", { class: "does" }, ui.el("span", { class: "button" }, ui.el("span", { class: "tx" }, "Commit")))] },
        fileList(ui, "main", files), MainCommit(ui, { intent, checkout, files: files.length }))
      : run._tag === "Succeeded" ? ui.el("p", { key: "said", class: "notice", role: "status", "data-tone": "ok", tabindex: "-1" }, committed(run.result, checkout)) : ""),
)

const MainScreen = Page.component(
  { uses: { feed: LiveFeed, status: RouterStatus }, follows: ({ feed, status }) => ({ live: feed.pulses, run: status.form(putAway) }), state: () => undefined as Places | undefined },
  ({ data, threads, commit, merge, away }: { readonly data: Effect.Success<ReturnType<typeof Workspace.get>>; readonly threads: ReadonlyArray<ThreadSummary>; readonly commit: Intent<"commit">; readonly merge: Intent<"merge">; readonly away: Intent<"putAway"> }, _services, ui, { live, run }) => {
    const main = data.main?.name ?? "main"
    if (!data.main?.read) return ui.el("div", { class: "main-view" }, ui.el("h1", focusHere, `Reading what is on ${main}…`))
    const view = mainView({ threads, builders: data.builders, main, now: Date.now(), own: data.files.length > 0, healthOf: (thread) => newest(thread, live)?.health.word })
    const { waiting, going } = placed(view, ui.state.value, threads, main)
    const group = (title: string, count: number, rows: ReadonlyArray<Above>, name: string) => rows.length === 0 ? [] : [ui.el("section", { key: name, class: "main-group", "data-group": name, "aria-labelledby": "main-" + name },
      ui.el("h2", { id: "main-" + name }, title, " ", ui.el("small", {}, String(count))),
      ui.el("ul", {}, ...rows.map((row) => AboveRow(ui, { key: row.thread.id, row, merge, putAway: away }))))]
    const landedRows = (rows: ReadonlyArray<Arrival>) => ui.el("ul", {}, ...rows.map((row) => landedRow(ui, row)))
    const unpushed = unpushedWords(data.main)
    return ui.el("div", { class: "main-view", ref: keepHeadline() },
      ui.el("div", { role: "status" }, ui.el("h1", focusHere, view.headline)),
      notice(ui, refusalOf(run)),
      ...(data.layout === "sidebar" && data.threads.length >= 50 ? [ui.el("p", { class: "main-note" }, "This layout knows only the newest 50 threads. Older ones aren't counted.")] : []),
      ...(threads.length > 0 && threads.every(({ conversation }) => conversation === undefined) ? [ui.el("p", { class: "main-note" }, "No conversation has a branch of its own. They work in the main folder, so this lists only what their helpers still have to merge.")] : []),
      ui.el("div", { on: {
        pointerenter: () => ui.state.update((places) => places ?? { waiting, going }),
        // A finger leaves with every tap, and comes back for the next one.
        pointerleave: ({ pointerType }) => pointerType === "touch" ? Effect.void : ui.state.set(undefined),
      } },
        ...group(`Not on ${main}, and waiting for you`, view.waiting.length, waiting, "waiting"),
        ...group("On its way", view.going.length, going, "going")),
      OwnRow(ui, { key: "own", files: data.files, checkout: data.checkout, intent: commit }),
      ui.el("div", { class: "main-line" }, ui.el("span", { class: "main-name" }, icon(ui, "gitBranch", { size: 14 }), main), ui.el("span", { class: "rule" }), ...(unpushed ? [ui.el("span", { class: "unpushed", title: "As of the last fetch or push" }, unpushed)] : [])),
      ...(view.today.length === 0 ? [] : [ui.el("section", { key: "today", class: "main-group", "aria-labelledby": "main-today" },
        ui.el("h2", { id: "main-today" }, `On ${main} today `, ui.el("small", {}, String(view.today.length))), landedRows(view.today))]),
      ui.el("div", { class: "main-folds" },
        ...view.days.map(({ name, words, rows }) => disclosure(ui, { key: name, words: [name, ui.el("small", {}, words)] }, landedRows(rows))),
        ...(view.none.length === 0 ? [] : [disclosure(ui, { key: "none", words: ["Finished without changes", ui.el("small", {}, firstOf(view.none))] },
          ui.el("ul", {}, ...view.none.map(({ id, title }) => ui.el("li", { key: id, class: "main-row landed" }, ui.el("span", { class: "mark" }, mainMark(ui, "done")), ui.el("a", { class: "title", href: threadHref(id) }, titleOf(title))))))]),
        ...(view.away.length === 0 ? [] : [disclosure(ui, { key: "away", words: [`${view.away.length} put away`] },
          ui.el("ul", {}, ...view.away.map(({ thread: { id, title, conversation }, lines }) => ui.el("li", { key: id, class: "main-row landed" }, ui.el("span", { class: "mark" }, mainMark(ui, "point")),
            ui.el("a", { class: "title", href: threadHref(id) }, titleOf(title)), ui.el("span", { class: "pieces" }, conversation?.branch ?? ""), lineCounts(ui, lines),
            ui.el("span", { class: "does" }, awayForm(ui, "back-" + id, id, "back", away, Button(ui, { id: "take-back-" + id, submit: true, look: "flat", text: "Take back", attrs: { ...away, "aria-label": "Take back " + titleOf(title) } })))))))])))
  },
)

/** Which conversations are on the main branch, and which aren't. */
export const mainPage = Page.define({
  path: "/main",
  query: () => Route.query(Workspace, {}),
  head: () => ({ title: "What is on main · Adeptus Code" }),
  view: (page, ui) => ui.el("div", { class: "thread main-page" },
    MainScreen(ui, { data: page.data, threads: everyThread(page.data), commit: { name: "intent", value: "commit" }, merge: { name: "intent", value: "merge" }, away: { name: "intent", value: "putAway" } })),
})

/** Each of the side pane's forms names its thread, since the page's own is the other one. */
const threadField = (ui: Page.TemplateUI, id: string) => ui.el("input", { type: "hidden", name: "thread", value: id })

/** Copies the address of the page, or of `href` in a thread's card or its sheet of details. */
const CopyLink = Page.component(
  { state: () => "Copy link" },
  ({ id, href = "", place = "menu" }: { readonly id: string; readonly href?: string; readonly place?: "menu" | "card" | "sheet" }, _services, ui) => {
    const label = ui.state.value
    const copy = () => Effect.tryPromise(() => navigator.clipboard.writeText(new URL(href, location.href).href)).pipe(
      Effect.match({ onSuccess: () => "Copied", onFailure: () => "Copy failed" }),
      Effect.flatMap(ui.state.set),
      Effect.andThen(Effect.sleep("2 seconds")),
      Effect.andThen(ui.state.set("Copy link")),
    )
    // A card stays open while focus is in it, so a mouse press doesn't take the focus there.
    const attrs = { "aria-live": "polite", on: { click: copy, mousedown: (event: Event) => Effect.sync(() => { if (place !== "menu") event.preventDefault() }) } }
    return place === "card" ? Button(ui, { id, look: "flat", icon: "link", text: label, attrs })
      : place === "sheet" ? Press(ui, { id, content: [icon(ui, "link"), label], attrs })
      : Press(ui, { id, content: [label], attrs: { ...attrs, class: "js-only" } })
  },
)

/** Opens the search to pick a second thread. */
const OpenBeside = Page.component(
  { uses: { pick: PickBeside } },
  // `words` for a menu.
  ({ words = false }: { readonly words?: boolean }, { pick }, ui) => {
    const on = { click: () => SubscriptionRef.set(pick, true) }
    return words ? Press(ui, { id: "open-beside", content: ["Open a thread beside"], attrs: { class: "js-only", on } })
      : IconButton(ui, { id: "open-beside", class: "js-only", icon: "columns", label: "Open a thread beside", attrs: { title: "Open a thread beside", on } })
  },
)

/** What a strip of tabs hides past one of its edges: whether anything, how many of those tabs need the
 * person, and the nearest of them. */
interface Edge { readonly more: boolean; readonly needs: number; readonly nearest?: string | undefined }
interface Edges { readonly left: Edge; readonly right: Edge }
/** How far from an edge its button hides a sign. Past that the fade leaves enough of it to read, and the styles scroll a tab clear of both. */
const covered = 50
/** `before` and `after` are how far the strip scrolls each way. `signs` are the signs of the tabs that need
 * the person, in order: a tab whose sign can be seen isn't hidden. */
export const edgesOf = ({ left, right, before, after }: { readonly left: number; readonly right: number; readonly before: number; readonly after: number },
  signs: ReadonlyArray<{ readonly id: string; readonly left: number; readonly right: number }>): Edges => {
  // Less than a pixel is only rounding. From there on an open tab no longer lines up with the page.
  const [back, on] = [before > 1, after > 1]
  const past = back ? signs.filter((sign) => sign.left < left + covered) : []
  const ahead = on ? signs.filter((sign) => sign.right > right - covered) : []
  return { left: { more: back, needs: past.length, nearest: past.at(-1)?.id }, right: { more: on, needs: ahead.length, nearest: ahead[0]?.id } }
}

/** The width of each tab by its thread, and the room of New thread's closed one, which holds a strip that has scrolled. */
interface Kept { readonly widths: Readonly<Record<string, number>>; readonly room: number }

/** What the tabs of the layout without a sidebar show beside the threads themselves. */
class Tabs extends Context.Service<Tabs, {
  /** What commanders last reported, by thread, for the cards of their tabs. */
  readonly reports: SubscriptionRef.SubscriptionRef<Readonly<Record<string, string>>>
  readonly readReport: (id: string) => Effect.Effect<void>
  /** What of the strip is out of sight, once it was measured. */
  readonly edges: SubscriptionRef.SubscriptionRef<Edges | undefined>
  readonly measure: (strip: HTMLElement) => Effect.Effect<void>
  /** The tab that has the focus, which is the strip's one stop for the Tab key meanwhile. */
  readonly held: SubscriptionRef.SubscriptionRef<string | undefined>
  /** The widths of the tabs since one was closed with the pointer, until it leaves the bar. */
  readonly kept: SubscriptionRef.SubscriptionRef<Kept | undefined>
  /** The tabs that were closed here, until the server has said so too. */
  readonly shut: SubscriptionRef.SubscriptionRef<ReadonlyArray<string>>
  /** Takes the tabs of `threads` away without telling the server, for a moment before `close` does. */
  readonly hide: (threads: ReadonlyArray<string>) => Effect.Effect<void>
  /** Closes the tabs of `threads` at once, and tells the server after. One that it doesn't close is back then. */
  readonly close: (threads: ReadonlyArray<string>, to: "closed" | "over") => Effect.Effect<void>
  /** The person opened a conversation, so its tab is no longer closed. */
  readonly opened: (thread: string, closed: boolean) => Effect.Effect<void>
  /** No navigation, for a bar that has no use for the real one: following that draws every tab three more times on each. */
  readonly still: SubscriptionRef.SubscriptionRef<NavigationStatus>
}>()("harness/Tabs") {
  static readonly layer = Layer.effect(Tabs, Effect.gen(function* () {
    const reports = yield* SubscriptionRef.make<Readonly<Record<string, string>>>({})
    const edges = yield* SubscriptionRef.make<Edges | undefined>(undefined)
    const read = (id: string) => Thread.get({ id })
    // Until the threads are read again, the page draws the old ones, with a tab that was just closed.
    const readAll = Effect.ignore(Effect.andThen(Workspace.invalidate({}), Workspace.get({})))
    const reads = yield* Effect.context<Effect.Services<ReturnType<typeof read>> | Effect.Services<typeof readAll>>()
    const scope = yield* Effect.scope
    const shut = yield* SubscriptionRef.make<ReadonlyArray<string>>([])
    // One after the other, so that the last word is the person's.
    const line = yield* Semaphore.make(1)
    // ADEPTUS-WORKAROUND: Only a form in the page can run a FormAction. Its run belongs to the page and its contract, so a
    // navigation at the same moment or a second tab closed would take its place. This posts the same fields by itself.
    const tell = (threads: ReadonlyArray<string>, to: "closed" | "over" | "back") => Effect.tryPromise(() =>
      fetch("/", { method: "POST", body: new URLSearchParams({ intent: "closeTabs", threads: threads.join(" "), to }), redirect: "manual", keepalive: true })).pipe(
      Effect.andThen(readAll), Effect.ignore, line.withPermits(1), Effect.provideContext(reads))
    const without = (threads: ReadonlyArray<string>) => SubscriptionRef.update(shut, (all) => all.filter((id) => !threads.includes(id)))
    const hide = (threads: ReadonlyArray<string>) => SubscriptionRef.update(shut, (all) => [...new Set([...all, ...threads])])
    return {
      shut,
      hide,
      close: (threads, to) => threads.length === 0 ? Effect.void : Effect.andThen(
        hide(threads),
        Effect.asVoid(Effect.forkIn(Effect.ensuring(tell(threads, to), without(threads)), scope))),
      opened: (thread, closed) => Effect.flatMap(SubscriptionRef.get(shut), (all) => !closed && !all.includes(thread) ? Effect.void
        : Effect.andThen(without([thread]), Effect.asVoid(Effect.forkIn(tell([thread], "back"), scope)))),
      held: yield* SubscriptionRef.make<string | undefined>(undefined),
      kept: yield* SubscriptionRef.make<Kept | undefined>(undefined),
      still: yield* SubscriptionRef.make<NavigationStatus>({ _tag: "Idle" }),
      reports,
      edges,
      measure: (strip) => Effect.flatMap(SubscriptionRef.get(edges), (was) => {
        const now = edgesIn(strip)
        return JSON.stringify(now) === JSON.stringify(was) ? Effect.void : SubscriptionRef.set(edges, now)
      }),
      // A card shows without the report if it can't be read.
      readReport: (id) => read(id).pipe(
        Effect.flatMap(({ crew }) => SubscriptionRef.update(reports, (all) => ({ ...all, [id]: crew?.report?.text ?? "" }))), Effect.ignore, Effect.provideContext(reads)),
    }
  }))
}
/** Brings back the closed tab of the conversation that opens. Only when another one opens: closed in a second browser, it
 * stays closed there while it is open here. */
const reopen = Page.ref<HTMLElement, { readonly open: string }>()((bar, { open }) => Effect.flatMap(Tabs, ({ opened }) => Effect.suspend(() =>
  open === "" ? Effect.void : opened(open, bar.querySelector(".tab[data-open]")?.hasAttribute("data-closed") === true))))
/** What `strip` hides now. */
const edgesIn = (strip: HTMLElement): Edges => {
  const { left, right } = strip.getBoundingClientRect()
  return edgesOf({ left, right, before: strip.scrollLeft, after: strip.scrollWidth - strip.clientWidth - strip.scrollLeft },
    Array.from(strip.querySelectorAll<HTMLElement>('[data-state="need"]'), (tab) => {
      const { left, right } = tab.querySelector(".tile")!.getBoundingClientRect()
      return { id: tab.dataset.thread!, left, right }
    }))
}
/** How far a tab is from each edge of the strip. */
interface EdgeRoom { readonly before: number; readonly after: number }
/** Scrolls `strip` until all of `tab` is in sight, clear of the edges, and no further. With `room` it only gets
 * that far from each edge. Browsers differ in how far `scrollIntoView` and the focus go. */
const bring = (strip: HTMLElement, tab: Element | null | undefined, behavior: ScrollBehavior = "auto", room?: EdgeRoom) => {
  if (!tab) return
  const [{ scrollPaddingInlineEnd }, at, { left: from, right: to }] = [getComputedStyle(strip), tab.getBoundingClientRect(), strip.getBoundingClientRect()]
  // The styles may still hold it at the edge. Its own place is after the one before.
  const held = getComputedStyle(tab).position === "sticky" ? tab.previousElementSibling : null
  const left = held ? held.getBoundingClientRect().right : at.left
  const clear = parseFloat(scrollPaddingInlineEnd)
  const { before, after } = room ?? { before: clear, after: clear }
  const by = left < from + before ? left - from - before : Math.max(0, left + at.width - to + after)
  // Safari drops the fraction of a pixel, which would show.
  if (by !== 0) strip.scrollBy({ left: Math.round(by), behavior })
}
/** Brings the open tab in sight, where the styles put it in the first page, and keeps it there while tabs come,
 * go and change their width: it stays as far from each edge as it was, up to where it is clear of it. Once the
 * person has scrolled it out of sight, the strip stays where they left it, until another tab opens. */
const showTab = Page.ref<HTMLElement, { readonly open: string }>()((strip, _, __, signal) => Effect.sync(() => {
  const tab = () => strip.querySelector('[aria-current="page"]')?.closest("li")
  let room: EdgeRoom | "new" | "away" = "new"
  let placed = 0
  const look = () => {
    placed = strip.scrollLeft
    const [box, at, clear] = [strip.getBoundingClientRect(), tab()?.getBoundingClientRect(), parseFloat(getComputedStyle(strip).scrollPaddingInlineEnd)]
    // Less than a pixel is only rounding.
    room = at === undefined || at.left < box.left - 1 || at.right > box.right + 1 ? "away" : { before: Math.min(clear, at.left - box.left), after: Math.min(clear, box.right - at.right) }
  }
  const keep = () => {
    // A phone hides it.
    if (strip.clientWidth === 0) room = "new"
    else if (room === "new") {
      bring(strip, tab())
      look()
    } else if (room !== "away") {
      bring(strip, tab(), "auto", room)
      placed = strip.scrollLeft
    }
  }
  // It also tells the first size.
  const sized = new ResizeObserver(keep)
  for (const part of [strip, ...strip.children]) sized.observe(part)
  const changed = new MutationObserver((changes) => {
    for (const { addedNodes } of changes) for (const node of addedNodes) if (node instanceof Element) sized.observe(node)
    // It can have been the last one, which has nothing to be clear of.
    if (room !== "away") room = "new"
    keep()
  })
  changed.observe(strip, { childList: true })
  // Its own scrolling is no choice of the person's, and tabs may have grown again since.
  strip.addEventListener("scroll", () => { if (strip.scrollLeft !== placed) look() }, { signal, passive: true })
  signal.addEventListener("abort", () => { sized.disconnect(); changed.disconnect() })
}))
/** Looks again at what the strip hides when a tab comes, goes, needs the person or changes its width.
 * The strip itself hears when it scrolls. */
const watchEdges = Page.ref<HTMLElement, { readonly tabs: string; readonly needs: string }>()((nav) => Effect.flatMap(Tabs, ({ measure }) => {
  const strip = nav.querySelector<HTMLElement>(".tab-strip")!
  return Stream.callback<void>((queue) => Effect.acquireRelease(
    Effect.sync(() => {
      const sized = new ResizeObserver(() => Queue.offerUnsafe(queue, undefined))
      for (const part of [strip, ...strip.children]) sized.observe(part)
      return sized
    }),
    (sized) => Effect.sync(() => sized.disconnect()),
  )).pipe(Stream.runForEach(() => measure(strip)))
}))
/** At an edge of the strip: how many tabs past it need the person. It scrolls to the nearest one. */
const edgeButton = (ui: Page.TemplateUI, side: "left" | "right", { needs }: Edge) => {
  const label = `${plural(needs, "tab")} on the ${side} ${needs === 1 ? "needs" : "need"} you. Show the nearest`
  const arrow = icon(ui, side === "left" ? "chevronLeft" : "chevronRight", { size: 12 })
  return Press(ui, { id: "tabs-" + side, content: side === "left" ? [arrow, String(needs)] : [String(needs), arrow], attrs: {
    class: "tab-edge", "data-side": side, "aria-label": label, title: label,
    on: { click: (event: MouseEvent) => Effect.sync(() => {
      const strip = (event.currentTarget as HTMLElement).parentElement!.querySelector<HTMLElement>(".tab-strip")!
      // What it hides now: the strip can still be on its way from the last press.
      const { nearest } = edgesIn(strip)[side]
      const tab = nearest === undefined ? undefined : strip.querySelector(`.tab[data-thread="${CSS.escape(nearest)}"]`)
      const keyed = event.detail === 0
      bring(strip, tab, keyed || matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth")
      // Without another one to go to, the button goes away with the focus.
      if (keyed && edgesIn(strip)[side].needs === 0) tab?.querySelector<HTMLElement>(".tab-link")?.focus({ preventScroll: true })
    }) },
  } })
}

type TabCrew = Crew<ThreadsProps["threads"][number]>
/** What the thread of a tab asks, with the whole command, or what it last said, and its commander's report. */
const tabCard = (ui: Page.TemplateUI, { lead: { thread }, from, need }: TabCrew, report: string, stands: Stands | undefined) => {
  const helper = from.id === thread.id ? undefined : titleOf(from.title)
  const [head, line = "", code] = Match.value(need).pipe(
    Match.withReturnType<readonly [string, string?, string?]>(),
    Match.when("approval", () => [helper ? `Run a command for ${helper}?` : "Run this command?", from.ask?.question, from.ask?.command]),
    Match.when("question", () => {
      const [title, about] = parted(from.ask?.question ?? "")
      return [title, [helper && helper + " asks this.", about].filter(Boolean).join(" ")]
    }),
    Match.when("failed", () => ["Turn failed", failureOf(thread)]),
    Match.when("held", () => {
      const { why, line } = heldReason(thread.worktree?.detail)
      return ["Not merged", why, line]
    }),
    // A report says the same as the last message, for the whole crew.
    Match.orElse(() => [titleOf(thread.title), report ? "" : thread.preview]),
  )
  return [
    // A tab that is short of room cuts its name.
    ...(need ? [ui.el("small", { class: "tab-name" }, titleOf(thread.title))] : []),
    ui.el("div", {}, ui.el("strong", {}, head), ...(stands && !need ? [ui.el("small", { class: "stands" }, stands.words)] : []), ...(line ? [ui.el("p", { ...(!need && { class: "preview" }) }, line)] : [])),
    ...(code ? [codeBlock(ui, need === "approval" ? unbroken(ui, code) : code)] : []),
    ...(report ? [ui.el("small", {}, report)] : []),
  ]
}

/** The tab that the pointer moved on. A tab that scrolls under a resting pointer isn't pointed at. */
let pointed: string | undefined
/** One conversation's tab: its name and state, and a card about it unless it is open. `stop` is whether the
 * Tab key stops at it. Where `stands` is known, its mark takes the icon's place. The strip hears the press on Close, since a
 * component for each of these buttons would make every switch slower. A tab that needs the person has none. */
const ThreadTab = Page.component(
  { uses: { tabs: Tabs, room: Room }, follows: ({ tabs, room }) => ({ reports: tabs.reports, room }), state: (): "closed" | "waits" | "open" => "closed" },
  ({ crew, words, stands, current, stop, width }: { readonly crew: TabCrew; readonly words: string; readonly stands: Stands | undefined; readonly current: boolean; readonly stop: boolean; readonly width: number | undefined }, { tabs }, ui, { reports, room }) => {
    const { lead: { thread, href }, need, group, helpers } = crew
    const title = titleOf(thread.title)
    const works = group === "working" || [thread, ...helpers.map(({ thread }) => thread)].some(({ state }) => state === "running")
    // Already when the pointer comes, so that the card doesn't grow.
    const read = () => current || helpers.length === 0 ? Effect.void : tabs.readReport(thread.id)
    return ui.el("li", { class: "tab", "data-thread": thread.id, ...(thread.closed && { "data-closed": "" }), ...(!need && { "data-closes": "" }), ...(current ? { "data-open": "" } : need && { "data-state": "need" }), ...(width !== undefined && { style: `flex: none; width: ${width}px; min-width: 0` }), ...(!works && !need && { "data-resting": "" }) },
      HoverCard(ui, {
        id: "tab-card-" + thread.id, class: "tab-card", side: "bottom", open: ui.state.value === "open" && !current, disabled: current || room === "phone",
        onOpenChange: (next, details) => Effect.suspend(() => {
          const meant = pointed === thread.id || document.activeElement?.closest<HTMLElement>(".tab")?.dataset.thread === thread.id
          if (next && !meant) details.cancel()
          return Effect.andThen(ui.state.set(!next ? "closed" : meant ? "open" : "waits"), next ? read() : Effect.void)
        }),
        host: { class: "tab-host" },
        link: { class: "tab-link", href, ...(!stop && { tabindex: "-1" }), ...(current && { "aria-current": "page" as const }), on: {
          pointerenter: () => Effect.suspend(() => { pointed = undefined; return read() }), focus: read,
          // Safari sends one after a scroll too, from a pointer that didn't move.
          pointermove: ({ movementX, movementY }: PointerEvent) => Effect.suspend(() => { if (movementX === 0 && movementY === 0) return Effect.void; pointed = thread.id; return ui.state.value === "waits" ? ui.state.set("open") : Effect.void }),
        } },
        words: [
          stands ? markBeside(ui, stands.mark, 0.94, 16) : glyph(ui, { model: thread.model, state: works ? "running" : "done" }),
          ui.el("span", { class: "title" }, title), ...(stands ? [unseen(ui, ", " + stands.words)] : []),
          // The page of the open one says the state already.
          ...(current ? [] : need ? [stateTile(ui, need, true)] : words ? [ui.el("small", {}, words)] : [])],
        content: tabCard(ui, crew, reports[thread.id] ?? "", stands),
      }),
      ...(need ? [] : [ui.el("button", { type: "button", class: "icon-button tab-close", "aria-label": "Close the tab of " + title, title: "Close tab", ...(!stop && { tabindex: "-1" }) }, icon(ui, "x", { size: 12, alone: true }))]))
  },
)

/** The arrow keys, Home and End go from tab to tab, so that the Tab key needs one press to pass them all. */
const stepTabs = (event: KeyboardEvent) => Effect.sync(() => {
  const tab = event.target as HTMLElement
  if ((event.key === "Delete" || event.key === "Backspace") && tab.matches(".tab-link")) {
    event.preventDefault()
    tab.closest(".tab")?.querySelector<HTMLElement>(".tab-close")?.click()
    return
  }
  const links = Array.from((event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>(".tab-link"))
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
const mainTab = (ui: Page.TemplateUI, { href, name, count, read, current }: MainTab, stop: boolean, width: number | undefined) =>
  ui.el("li", { key: "main", class: "tab tab-main", "data-thread": "main", ...(current && { "data-open": "" }), ...(width !== undefined && { style: `width: ${width}px` }) },
    ui.el("a", { class: "tab-link", href, ...(!stop && { tabindex: "-1" }), ...(current && { "aria-current": "page" as const }) }, icon(ui, "gitBranch"), ui.el("span", { class: "title" }, name),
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
const TopBar = Page.component(
  { uses: { feed: LiveFeed, tabs: Tabs, nav: Navigator, router: RouterStatus }, follows: ({ feed, tabs, router }, { fresh }: { readonly fresh: boolean }) => ({ live: feed.pulses, edges: tabs.edges, held: tabs.held, kept: tabs.kept, shut: tabs.shut, started: router.form(start), going: fresh ? router.navigation : tabs.still }) },
  ({ threads, newHref, plans, parts, shown, main, ...props }: Pick<ThreadsProps, "threads" | "newHref"> & {
    /** The page that connects the plans, and whether it is open. */
    readonly plans: { readonly href: string; readonly current: boolean }
    /** Only once a conversation has a branch of its own. */
    readonly main: MainTab | undefined
    readonly open: string | undefined
    readonly fresh: boolean
    readonly parts: { readonly left: string; readonly right: string; readonly crew: boolean } | undefined
    readonly shown: "left" | "right"
  }, { tabs: { measure, held: hold, kept: keep, hide, close }, nav }, ui, { live, edges, held, kept, shut, started, going }) => {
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
      return Effect.andThen(keepWidths(event, strip, strip.scrollLeft > 0 ? strip.lastElementChild!.getBoundingClientRect().width : 0),
        Effect.andThen(nav.go(last!.href), !keyed ? Effect.void : Effect.andThen(Effect.sleep(0), focusTab(last!.thread.id))))
    })
    /** Under a mouse no tab moves until it leaves the bar: each keeps its width, and a closed one its place. */
    const keepWidths = (event: MouseEvent, strip: HTMLElement, room = 0) =>
      event.detail === 0 || !matchMedia("(hover: hover)").matches || ("pointerType" in event && event.pointerType === "touch") ? Effect.void
        : SubscriptionRef.update(keep, (was) => ({
          widths: { ...was?.widths, ...Object.fromEntries(Array.from(strip.querySelectorAll<HTMLElement>("[data-thread]"), (tab) => [tab.dataset.thread!, tab.getBoundingClientRect().width])) },
          room: room || (was?.room ?? 0),
        }))
    const focusTab = (id: string) => Effect.sync(() => document.querySelector<HTMLElement>(id === "new" ? ".tab-fresh .tab-link" : `.tab[data-thread="${CSS.escape(id)}"] .tab-link`)?.focus({ preventScroll: true }))
    /** Closes the tabs of `closing`. If the open one is among them, the next one opens, or else the one before. With the
     * keyboard, the focus goes there too. */
    const shutTabs = (event: MouseEvent, closing: ReadonlyArray<string>, to: "closed" | "over") => Effect.suspend(() => {
      if (closing.length === 0) return Effect.void
      const strip = (event.currentTarget as HTMLElement).closest("nav, .bar-top")!.querySelector<HTMLElement>(".tab-strip") ?? event.currentTarget as HTMLElement
      const from = crews.findIndex(({ lead }) => lead.thread.id === (at !== undefined && closing.includes(at) ? at : closing[0]))
      const stays = ({ lead }: TabCrew) => !closing.includes(lead.thread.id)
      const next = (crews.slice(from).find(stays) ?? crews.slice(0, from).findLast(stays))?.lead
      const goes = next ? { id: next.thread.id, href: next.href } : main ? { id: "main", href: main.href } : { id: "new", href: newHref }
      const leaves = at !== undefined && closing.includes(at)
      const focus = event.detail === 0 && to === "closed" ? focusTab(goes.id) : Effect.void
      // First the focus, which would be lost with the tab.
      return Effect.andThen(keepWidths(event, strip), Effect.andThen(focus, leaves
        // The tab doesn't wait for the next page to load. The server hears of it only after that: a tab that it has closed
        // while its page still shows would come back.
        ? Effect.andThen(hide(closing), Effect.andThen(Effect.ensuring(nav.go(goes.href), close(closing, to)), Effect.andThen(Effect.sleep(0), focus)))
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
        ...(edges?.left.needs ? [edgeButton(ui, "left", edges.left)] : []),
        ui.el("ul", { class: "tab-strip", key: "strip", ...(kept?.room && !fresh && { style: `--kept: ${kept.room}px` }), ref: showTab({ open: at ?? "" }), on: {
          click: (event: MouseEvent) => Effect.suspend(() => {
            const tab = (event.target as Element).closest(".tab-close")?.closest<HTMLElement>(".tab")
            return tab?.dataset.thread === undefined ? Effect.void : shutTabs(event, [tab.dataset.thread], "closed")
          }),
          scroll: ({ currentTarget }: Event) => measure(currentTarget as HTMLElement),
          keydown: stepTabs,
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
          ...(main ? [mainTab(ui, main, stop === "main", kept?.widths.main)] : []),
          ...every.flatMap((crew): ReadonlyArray<ReturnType<typeof tabFor> | Page.TemplateNode> => crews.includes(crew) ? [tabFor(crew)] : place(kept?.widths[crew.lead.thread.id], crew.lead.thread.id)),
          ...(fresh ? [ui.el("li", { key: "new", class: "tab tab-fresh", "data-open": "" },
            ui.el("a", { class: "tab-link", href: newHref, "aria-current": "page", ...(stop !== "new" && { tabindex: "-1" }) }, icon(ui, "pencil"), ui.el("span", { class: "title" }, "New conversation")),
            ...(last ? [IconButton(ui, { id: "tab-close-new", class: "tab-close", icon: "x", size: 12, label: "Close the tab of New conversation", attrs: { title: "Close tab", on: { click: leave } } })] : []))] : [])),
        ...(edges?.right.needs ? [edgeButton(ui, "right", edges.right)] : [])),
      iconLink(ui, { class: "tab-new", href: newHref, icon: "plus", label: "New conversation", attrs: { title: "New conversation" } }),
      ...(main ? [actions(ui, { class: "tab-menu", label: "More for the tabs", icon: "chevronDown", size: 12 },
        Press(ui, { id: "close-over", content: ["Close the ones that are over"], disabled: over.length === 0, attrs: { on: { click: (event: MouseEvent) => shutTabs(event, over, "over") } } }))] : []),
      spacer(ui),
      ...(parts ? [tabs(ui, { label: "Shown part", class: "part-switch", items: [
        { href: parts.left, text: parts.crew ? "Commander" : "Thread", current: shown === "left", end: asks && shown === "right" ? [stateTile(ui, own!.need!, true)] : [] },
        { href: parts.right, text: parts.crew ? "Crew" : "Changes", current: shown === "right" },
      ] })] : []),
      buttonLink(ui, { look: "flat", class: "plans-link", href: plans.href, text: "Plans", attrs: { "aria-label": "Connect your plans", title: "Connect your plans", ...(plans.current && { "aria-current": "page" as const }) } }))
  },
)

/** How the thread stands, under its title on a phone. */
const HeadLine = Page.component(
  { uses: { turn: Turn }, follows: ({ turn }, { thread }: { readonly thread: ReadThread; readonly crew: CrewView | null }) => {
    const { prompt, status, elapsed } = turn.of(thread.log)
    return { prompt, status, elapsed }
  } },
  ({ thread, crew }: { readonly thread: ReadThread; readonly crew: CrewView | null }, _services, ui, { prompt, status, elapsed }) => {
    const leads = crew?.lead.id === thread.id
    const state = prompt === "" || thread.worktree?.state === "merging" ? thread.state : stateOf(status)
    const { words } = standing({ ...thread, state })
    // As the message box counts them: those that still work or wait. Once nobody does, all that there were.
    const counted = thread.helpers || (state === "running" ? 0 : crew?.helpers.length ?? 0)
    return ui.el("p", { class: "head-line" },
      crew && !leads ? "Helping " + titleOf(crew.lead.title)
        : (words === "Finished" && prompt && status._tag === "Done" ? `Finished in ${took(elapsed)}` : words) + (crew && counted ? ", " + plural(counted, "helper") : ""))
  },
)

/** Where a thread works: the branch, and whose checkout that is. */
const placeLine = (ui: Page.TemplateUI, { place, shares }: { readonly place: Place; readonly shares?: string | undefined }) =>
  ui.el("p", { class: "place", title: place.path }, icon(ui, "gitBranch", { size: 12, label: "Branch" }), ui.el("span", { class: "branch" }, branchIn(place)), ui.el("span", {}, !place.own ? "Main checkout" : shares === undefined ? "Own worktree" : "The conversation's worktree"))

/** Beside the title of a conversation: that it can be merged, or that nothing of it is left to merge. */
const titleMark = (ui: Page.TemplateUI, thread: OpenThread, crew: CrewView | null) => {
  if (thread.conversation === undefined) return []
  const [own] = tabsOf([thread, ...(crew?.helpers ?? [])].map((thread) => ({ thread })))
  const stands = own && standsOf(own, thread.conversation.target ?? "main")
  return stands?.mark === "done" || stands?.mark === "waits" ? [ui.el("span", { class: "title-mark" }, markBeside(ui, stands.mark, 0.94, 16), ui.el("span", { title: stands.words }, stands.words))] : []
}

/** What can be done with the thread of a pane. */
const paneActions = <R, C>(ui: Page.TemplateUI, pane: Pane, ...items: ReadonlyArray<Page.TemplateNode<R, C>>) =>
  actions(ui, { label: pane === "main" ? "Thread actions" : "Beside actions", icon: "kebab" }, ...items)

/** The commander of a helper, before the helper's title. */
const leadLink = (ui: Page.TemplateUI, lead: ThreadSummary, href: string) => [
  buttonLink(ui, { look: "flat", class: "lead-link", href, icon: glyph(ui, lead), text: titleOf(lead.title), attrs: { "aria-label": "Commander: " + titleOf(lead.title) } }),
  icon(ui, "chevronRight", { size: 12 }),
]

const sideHead = (
  ui: Page.TemplateUI,
  props: { readonly title: string; readonly shares?: string | undefined; readonly place?: Place; readonly lead?: ReadonlyArray<Page.TemplateNode>; readonly close: string; readonly open?: string; readonly swap?: string },
) =>
  toolbar(ui, {},
    ui.el("div", { class: "thread-title" },
      ...(props.lead ?? []),
      ui.el("h2", { tabindex: "-1" }, props.title),
      paneActions(ui, "side",
        ...(props.swap === undefined ? [] : [ui.el("a", { href: props.swap }, "Swap sides")]),
        ...(props.open === undefined ? [] : [ui.el("a", { href: props.open }, "Open full")]),
        ui.el("a", { href: props.close, "aria-label": "Close the thread beside" }, "Close"),
      )),
    ...(props.place ? [placeLine(ui, { place: props.place, shares: props.shares })] : []),
  )

/** A helper's title opens a list of the others that its commander started. */
const HelperSwitch = (ui: Page.TemplateUI, { helpers }: CrewView, shown: string) =>
  actions(ui, { class: "helper-switch", label: "Switch to another helper", icon: "chevronDown", size: 12 }, ...helpers.map((helper) =>
    ui.el("a", { key: helper.id, href: threadHref(helper.id), ...(helper.id === shown && { "aria-current": "page" as const }) }, glyph(ui, helper, true), ui.el("span", { class: "title" }, titleOf(helper.title)))))

/** Whether anyone in the crew does something that the panel shows as it changes. */
const isBusy = ({ lead, helpers }: CrewView) => [lead, ...helpers].some(({ state }) => state === "running")

/** Reads a crew again while `element` shows it. The feed tells when a turn starts or ends, not what
 * an agent does in between. */
const readAgain = (element: HTMLElement) => Effect.flatMap(LiveFeed, ({ readThreads }) =>
  Effect.suspend(() => element.ownerDocument.hidden || !element.checkVisibility() ? Effect.void : readThreads).pipe(Effect.delay("3 seconds"), Effect.forever))

/** One line about what a thread of the crew does, or how it stands. */
const crewLine = (thread: ThreadSummary, doing: string | undefined) =>
  Match.value(troubleOf(thread)).pipe(
    Match.when("held", () => {
      const { why, line } = heldReason(thread.worktree?.detail)
      const file = /^[\w@./-]+\.\w+(?=[(:])/.exec(line ?? "")?.[0]
      return why + (file ? " in " + file : "")
    }),
    Match.when(Match.defined, (need) => whyOf(thread, need)),
    Match.orElse(() => Match.value(thread).pipe(
      Match.when({ state: "running", worktree: { state: "merging" } }, () => "Running the checks"),
      Match.when(({ inLine }) => inLine !== undefined, () => lineWords(thread)),
      Match.when({ state: "running", waiting: true }, () => "Waiting for background commands"),
      Match.when(({ aside }) => aside !== undefined, () => "Its work was set aside"),
      Match.when({ state: "running" }, () => doing ?? thread.preview ?? "Starting"),
      Match.orElse(() => waitingFor(thread) || (thread.preview ?? "")),
    )),
  )

/** Where a thread of the crew stands, in a word or two. */
const standing = (thread: ThreadSummary): { readonly words: string; readonly mark?: IconName; readonly tone: "plain" | "fault" | "accent" | "merged" } =>
  Match.value(troubleOf(thread)).pipe(
    Match.when("held", () => ({ words: heldWords(thread.worktree), tone: "fault" as const })),
    Match.when("failed", () => ({ words: "Didn't finish", mark: "alert" as const, tone: "fault" as const })),
    Match.when("approval", () => ({ words: "Needs approval", mark: "terminal" as const, tone: "accent" as const })),
    Match.when("question", () => ({ words: "Asks", mark: "question" as const, tone: "accent" as const })),
    Match.orElse(() => Match.value(thread).pipe(
      Match.when({ state: "running", worktree: { state: "merging" } }, () => ({ words: "Checking", mark: "gitMergeQueue" as const, tone: "plain" as const })),
      Match.when(({ inLine }) => inLine !== undefined, () => ({ words: lineWords(thread), mark: "hourglass" as const, tone: "plain" as const })),
      Match.when({ state: "running", waiting: true }, () => ({ words: "Waiting", mark: "hourglass" as const, tone: "plain" as const })),
      Match.when({ state: "running" }, () => ({ words: "Working", tone: "plain" as const })),
      Match.when(({ helpers = 0 }) => helpers > 0, () => ({ words: "Waiting", mark: "hourglass" as const, tone: "plain" as const })),
      Match.when(({ aside }) => aside !== undefined, () => ({ words: "Set aside", tone: "plain" as const })),
      Match.when({ state: "stopped" }, () => ({ words: "Stopped", tone: "plain" as const })),
      Match.when(({ pulse }) => pulse?.health.word === "Built", ({ pulse }) => ({ words: pulse!.health.reason, mark: "hourglass" as const, tone: "plain" as const })),
      Match.when({ worktree: { state: "merged", helps: true } }, () => ({ words: "Finished", tone: "merged" as const })),
      Match.when({ worktree: { state: "merged" } }, () => ({ words: "Merged", mark: "gitMerge" as const, tone: "merged" as const })),
      Match.orElse(() => ({ words: "Finished", tone: "plain" as const })),
    )),
  )

/** A helper's health and its reason. */
const healthWords = (ui: Page.TemplateUI, pulse: Pulse) =>
  ui.el("span", { class: "health", "data-health": pulse.health.word }, ui.el("b", {}, pulse.health.word), ui.el("small", {}, healthReason(pulse)))

/** Whether nothing happens in the thread now. */
const isResting = ({ state, waiting, inLine }: ThreadSummary) => state !== "running" || waiting === true || inLine !== undefined

/** What the commander last told the person about its crew. */
const reportOf = (ui: Page.TemplateUI, { lead, report }: CrewView, level: "h2" | "p") => report === undefined ? [] : [
  ui.el("p", { class: "report-head" }, glyph(ui, lead, level === "p"), "Commander's report, " + sentAt(report.at)),
  ui.el(level, { class: "report" }, report.text)]

/** A row per helper: how it is doing and what it did. `panel` keeps the crew open behind a link. In a
 * drawer, which covers the page, a link closes it. */
const CrewPanel = Page.component(
  { uses: { feed: LiveFeed }, follows: ({ feed }) => ({ live: feed.pulses }), state: () => ({ held: undefined as string | undefined }) },
  ({ crew, shown, panel }: { readonly crew: CrewView; readonly shown: string; readonly panel?: "crew" }, _services, ui, { live }) => {
    const { listed, done } = foldedOf(crew.helpers, (helper) => newest(helper, live)?.health.word, ({ id }) => id === ui.state.value.held)
    const row = (helper: ThreadSummary) => {
      const pulse = newest(helper, live)
      const facts = [...goalsLine(ui, helper), ...spentLine(ui, [[helper, pulse]], { read: crew.now })]
      return ui.el("li", { key: helper.id, "data-helper": helper.id }, ui.el("div", { class: "crew-row" }, ui.el("a", { class: "crew-top", href: threadHref(helper.id, { panel }), ...(isResting(helper) && { "data-resting": "" }), ...(helper.id === shown && { "aria-current": "page" as const }) },
        glyph(ui, helper), ui.el("span", { class: "title" }, titleOf(helper.title)), ...(pulse ? [healthWords(ui, pulse)] : [])),
        ...(pulse && stripOf(pulse, "panel").slots ? [PulseBars(ui, { key: "pulse", id: helper.id, title: titleOf(helper.title), pulse, size: "panel" })] : []), ...(facts.length ? [ui.el("div", { class: "progress" }, ...facts)] : [])))
    }
    const total = spentLine(ui, crew.helpers.map((helper) => [helper, newest(helper, live)] as const), { read: crew.now, look: "crew" })
    return ui.el("div", { class: "panel-body", ref: keepPlace({ at: "crew " + crew.lead.id, busy: false }), on: holding((held) => ui.state.update((s) => ({ ...s, held }))) },
      ...(crew.report || total.length ? [ui.el("div", { class: "crew-report" }, ...reportOf(ui, crew, "p"), ...total)] : []),
      lineStill(ui, crew),
      ui.el("ul", { class: "crew-list", "aria-label": "Helpers" }, ...byHealth(listed, (helper) => newest(helper, live)?.health.word).map(row)),
      ...(done.length ? [disclosure(ui, { key: "done", look: "row", words: [`${done.length} done`], open: done.some(({ id }) => id === shown) },
        ui.el("ul", { class: "crew-list", "aria-label": "Helpers that are done" }, ...done.map(row)))] : []))
  },
)

let tabbed = false
const tabClicked = { click: () => Effect.sync(() => { tabbed = true }) }
/** Gives the tab that was opened the focus of the one that was clicked, which went with its view. */
const takeTabFocus = Page.ref<HTMLElement>()((tab) => Effect.sync(() => {
  // A phone's page also draws the view that its sheet shows, out of sight.
  if (!tab.checkVisibility()) return
  if (tabbed) tab.focus()
  tabbed = false
}))
/** The tabs of what is beside a commander, with `all` also those that have nothing yet, which are off, and the first two in the crew view of the other layout. One without helpers has
 * neither of those. Each view on the page brings its own. */
type CrewTabs = Readonly<Record<"now" | "history", string>>
type PartTabs = { readonly [name in "now" | "history" | "changes" | "crew"]?: string | undefined }
const tabNames = { now: "Now", history: "History", changes: "Changes", crew: "Crew" } as const
const crewTabs = (ui: Page.TemplateUI, shown: keyof PartTabs, hrefs: PartTabs, all = false) =>
  tabs(ui, { label: "Crew view", items: (["now", "history", "changes", "crew"] as const).filter((name) => all || hrefs[name] !== undefined).map((name) => ({
    href: hrefs[name], text: tabNames[name], current: name === shown,
    // The one that shows doesn't go when it is clicked.
    attrs: { key: name, ...(hrefs[name] !== undefined && { "data-router-history": "replace" }), ...(name === shown ? { ref: takeTabFocus() } : { on: tabClicked }) },
  })) })

/** How many steps the crew view lists before it folds the ones that are done or haven't started. */
const unfoldedSteps = 7

/** Whether the page on its way was asked for with Back or Forward. */
let returning = false
const noticeReturn = (signal: AbortSignal) => Effect.sync(() => {
  window.addEventListener("popstate", () => { returning = true }, { signal })
  document.addEventListener("click", () => { returning = false }, { signal, capture: true })
})
const places = new Map<string, number>()
/** Back and Forward show the crew view where the reader left it. A link to it starts at the top. While
 * the crew is `busy`, it reads it again. */
const keepPlace = Page.ref<HTMLElement, { readonly at: string; readonly busy: boolean }>()((element, { at, busy }, _, signal) => Effect.suspend(() => {
  // On a low screen the whole thread scrolls, not the view in it.
  const thread = element.closest<HTMLElement>(".thread")
  const scroller = () => thread && getComputedStyle(element).overflowY === "visible" ? thread : element
  // The page of a phone also has the view that its sheet shows, out of sight.
  if (element.checkVisibility()) {
    if (returning) scroller().scrollTop = places.get(at) ?? 0
    returning = false
  }
  for (const each of thread ? [element, thread] : [element])
    each.addEventListener("scroll", () => { if (element.isConnected && each === scroller()) places.set(at, each.scrollTop) }, { signal, passive: true })
  return busy ? readAgain(element) : Effect.void
}))

/** The goals around the one a helper works on, under its step. The rest are in its thread. */
const goalsBox = (ui: Page.TemplateUI, id: string, { id: thread, title, goals = [], state }: ThreadSummary, waits: boolean) => {
  const { now, next, just } = goalsNow(goals)
  // Nothing is under way in a helper that rests.
  const works = state === "running" || waits
  const ahead = works || now === undefined ? next : [now, ...next].slice(0, 3)
  const part = (name: string, items: ReadonlyArray<Page.TemplateNode>, ...end: ReadonlyArray<Page.TemplateNode>) =>
    items.length === 0 ? end : [ui.el("div", {}, ui.el("h3", {}, name), ui.el("ul", {}, ...items), ...end)]
  return ui.el("section", { class: "goals-box", id, "aria-label": "Goals of " + titleOf(title) },
    ...(works && now ? part("Now, goal " + now.number, [goalItem(ui, now.text, "now")]) : []),
    ...part(works ? "Next" : "Not done", ahead.map(({ text }) => goalItem(ui, text, "next"))),
    ...part("Just done", just.map(({ text }) => goalItem(ui, text, "done")),
      ui.el("a", { href: threadHref(thread) + "#goals" }, goals.length === 1 ? "See the goal in its thread" : `See all ${goals.length} goals`)))
}

/** Its Stop goes away, so the step in the same row takes the focus. */
const keepRowFocus = ({ target }: Event) => Effect.sync(() => {
  if (target instanceof Element && target.contains(document.activeElement)) target.closest("li")?.querySelector<HTMLElement>(".step-of")?.focus()
})

/** The steps of the commander's plan: who does each, what they did and how they are doing. A crew
 * without a plan has its helpers in the order they were started. It takes the conversation's place. */
const CrewNow = Page.component(
  { uses: { feed: LiveFeed, router: RouterStatus }, follows: ({ feed, router }) => ({ live: feed.pulses, stopped: router.form(stopBeside) }), state: () => ({ held: undefined as string | undefined, goals: undefined as string | undefined }) },
  ({ crew, shown, tabs, stop }: { readonly crew: CrewView; readonly shown: string; /** Beside the commander the tabs are above it. */ readonly tabs?: CrewTabs; readonly stop: Intent<"stopBeside"> }, _services, ui, { live, stopped }) => {
    const pulses = new Map(crew.helpers.map((helper) => [helper.id, newest(helper, live)]))
    const wordOf = ({ id }: ThreadSummary) => pulses.get(id)?.health.word ?? "Finished"
    const words = Map.groupBy(crew.helpers, wordOf)
    const isDone = (helper: ThreadSummary) => ["Done", "Finished"].includes(wordOf(helper))
    const steps = stepsOf(crew.plan, crew.helpers, isDone)
    const notStopped = "input" in stopped && crew.helpers.some(({ id }) => id === stopped.input.thread) ? refusalOf(stopped) : ""
    const planned = crew.plan.length > 0
    const total = spentLine(ui, crew.helpers.map((helper) => [helper, pulses.get(helper.id)] as const), { read: crew.now, look: "crew" })
    const columns = planned || total.length > 0 || crew.helpers.some(({ goals }) => goals?.length)
    const long = steps.length > unfoldedSteps
    const { held, goals: opened } = ui.state.value
    const inState = (state: PlannedStep["state"]) => long ? steps.filter((step) => step.state === state && !step.helpers.some(({ id }) => id === held)) : []
    // A helper that still needs someone stays in view, also when the commander calls its step done.
    const settled = ({ helpers }: PlannedStep) => helpers.every(isDone)
    const [done, ahead] = [inState("done").filter(settled), inState("ahead")]
    const overs = new Set(steps.flatMap(({ number, state }) => state === "done" && number !== undefined ? [number] : []))
    const size = tabs ? "now" as const : "part" as const
    const row = ({ number, title, based, state }: PlannedStep, thread: ThreadSummary | undefined, first: boolean) => {
      const pulse = thread && pulses.get(thread.id)
      const strip = pulse && stripOf(pulse, size).slots ? [PulseBars(ui, { key: "pulse", id: thread.id, title: titleOf(thread.title), pulse, size })] : []
      // The line under the bars that go in circles, as a part of the strip, which shrinks on a narrow page.
      const { step: apart, wide, most } = strips[size]
      const across = (bars: number) => bars * apart - (apart - wide)
      const bars = Math.min(pulse?.bars.length ?? 0, most)
      const circled = strip.length && pulse?.circles ? across(Math.min(pulse.circles, bars)) / across(bars) * 100 : 0
      const basis = number === undefined ? "" : based.length ? "Based on " + stepNames(based) : "Based on your request"
      const name = thread ? titleOf(thread.title) : "Commander"
      const who = [
        ui.el("b", {}, title ?? (firstSentence(jobOf(thread!)) || name)),
        ui.el("span", {}, glyph(ui, thread ?? { ...crew.lead, state: "done" }), ...(!tabs && thread?.job ? [ui.el("span", { class: "named" }, ui.el("span", { class: "title" }, name), ...jobName(ui, thread),
          ui.el("span", { class: "basis" }, basis && ", " + (based.length ? "based on " + stepNames(based) : "from your request")))] : [ui.el("span", { class: "title" }, name + (!tabs && basis ? ", " + (based.length ? "based on " + stepNames(based) : "from your request") : long && based.length ? ", based on " + stepNames(based) : ""))])),
        ...(tabs && !long && basis ? [ui.el("small", {}, basis)] : []),
      ]
      const waitsFor = based.filter((step) => !overs.has(step))
      const standing = pulse ? healthWords(ui, pulse)
        : ui.el("span", { class: "health", "data-health": state }, ui.el("b", {}, state === "done" ? "Done" : waitsFor.length ? "Not started" : "Next"),
          ...(state !== "done" && waitsFor.length ? [ui.el("small", {}, "After " + stepNames(waitsFor))] : []))
      const goals = thread?.goals ?? []
      const stops = thread !== undefined && (thread.state === "running" || wordOf(thread) === "Waiting")
      const open = thread !== undefined && goals.length > 0 && opened === thread.id
      const box = "goals-of-" + thread?.id
      return ui.el("li", { key: thread?.id ?? "step-" + number, ...(thread && { "data-helper": thread.id }), ...((!thread || isResting(thread)) && { "data-resting": "" }), ...(thread && thread.id === shown && { "data-shown": "" }) },
        ...(planned ? [ui.el("span", { class: "step-number" }, first && number !== undefined ? String(number) : "")] : []),
        thread ? ui.el("a", { class: "step-of", href: threadHref(thread.id) }, ...who) : ui.el("div", { class: "step-of" }, ...who),
        ui.el("div", { class: "step-pulse" }, ...strip, ...(circled ? [ui.el("small", { "aria-hidden": "true", style: `width: ${circled}%`, ...(bars <= 12 && { "data-short": "" }) }, pulse!.health.reason)] : [])),
        ...(columns ? [ui.el("div", { class: "progress" }, ...(goals.length ? [Press(ui, { id: "show-" + box, content: goalCount(ui, goals), attrs: {
          class: "goals", "aria-expanded": String(open), ...(open && { "aria-controls": box }), "aria-label": `${goals.filter(({ done }) => done !== undefined).length} of ${plural(goals.length, "goal")}, ${name}`,
          on: { click: () => ui.state.update((s) => ({ ...s, goals: open ? undefined : thread!.id })) } } })]
          : []), ...(thread ? spentLine(ui, [[thread, pulse]], { read: crew.now }) : []))] : []),
        standing,
        // What the commander did about it. Once the work is in, it no longer matters.
        ...(pulse?.told && !isDone(thread!) ? [ui.el("p", { class: "step-told" }, glyph(ui, crew.lead, true), ui.el("span", {}, pulse.told.text), ui.el("time", {}, sentAt(pulse.told.at)))] : []),
        ...(open ? [goalsBox(ui, box, thread!, wordOf(thread!) === "Waiting")] : []),
        // The last stop of its row for the keyboard.
        ...(stops ? [ui.el("form", { method: "post", class: "step-stop", key: "stop", on: { submit: keepRowFocus } },
          ui.el("input", { type: "hidden", name: "thread", value: thread.id }), ui.el("input", { type: "hidden", name: "turns", value: String(thread.turns) }),
          Button(ui, { id: "stop-" + thread.id, submit: true, text: "Stop", attrs: { ...stop, "aria-label": "Stop " + name } }))] : []))
    }
    const rows = (steps: ReadonlyArray<PlannedStep>) => steps.flatMap((step) => step.helpers.length ? step.helpers.map((helper, index) => row(step, helper, index === 0)) : [row(step, undefined, true)])
    const foldSteps = (key: string, steps: ReadonlyArray<PlannedStep>, words: string) => {
      const numbers = steps.flatMap(({ number }) => number ?? [])
      const named = numbers.length === steps.length && isRun(numbers) ? stepNames(numbers) : ""
      return steps.length === 0 ? [] : [disclosure(ui, { key, look: "row", class: "steps-done", words: [words, ...(named ? [ui.el("small", {}, named[0]!.toUpperCase() + named.slice(1))] : [])] },
        ui.el("ol", { class: "steps-now" }, ...rows(steps)))]
    }
    const key = (kind: string, words: string) => ui.el("span", {}, ui.svg("svg", { class: "pulse", width: kind === "wait" ? "15" : "3", height: "14", viewBox: `0 0 ${kind === "wait" ? 15 : 3} 14`, "aria-hidden": "true" },
      ...(kind === "wait" ? [1.5, 7.5, 13.5].map((cx) => ui.svg("circle", { cx: String(cx), cy: "7", r: "1.3" }))
        : [ui.svg("rect", { "data-bar": kind, y: String(7 - barHeights[kind]! * 7), width: "3", height: String(barHeights[kind]! * 14), rx: "1.5" })])), words)
    return ui.el("section", { class: "crew-now", "aria-label": "Crew", ...(columns && { "data-goals": "" }), ...(planned && { "data-plan": "" }), ...(long && { "data-long": "" }), ...(!tabs && { "data-part": "" }), ref: keepPlace({ at: "now " + shown, busy: false }), on: holding((held) => ui.state.update((s) => ({ ...s, held }))) },
      ui.el("header", {},
        ui.el("div", {}, ...(crew.report ? reportOf(ui, crew, "h2") : [ui.el("p", { class: "report-head" }, glyph(ui, crew.lead), `Crew, ${plural(crew.helpers.length, "helper")}`),
          ui.el("h2", {}, [...words].map(([word, { length }]) => `${length} ${word.toLowerCase()}`).join(", "))]), ...total),
        ...(tabs ? [crewTabs(ui, "now", tabs)] : [])),
      notice(ui, notStopped && "Not stopped: " + notStopped),
      lineStill(ui, crew),
      ...foldSteps("done", done, planned ? `${plural(done.length, "step")} done` : `${plural(done.length, "helper")} done`),
      ui.el("ol", { class: "steps-now", "aria-label": planned ? "Steps" : "Helpers" }, ...rows(steps.filter((step) => !done.includes(step) && !ahead.includes(step)))),
      ...foldSteps("ahead", ahead, `${plural(ahead.length, "step")} not started`),
      ui.el("p", { class: "legend" }, ui.el("span", {}, "One bar per action, newest on the right. Point at one to see what it was"), spacer(ui),
        key("r", "Read"), key("c", "Changed"), ...([...pulses.values()].some((pulse) => pulse?.bars.includes("o")) ? [key("o", "Changed outside its brief")] : []), key("p", "Check passed"), key("f", "Check failed"), key("wait", "Waiting")))
  },
)

/** Moves focus to the crew's button, which stays when the link that was clicked goes away. */
const toCrewButton = { click: () => Effect.sync(() => document.querySelector<HTMLElement>(".crew-button")?.focus()) }
const viewLink = (ui: Page.TemplateUI, href: string) =>
  iconLink(ui, { href, icon: "screenFull", label: "Open the crew view", attrs: { title: "Open the crew view", on: toCrewButton } })

/** How a stretch of work ended, or that it goes on, drawn around a point. `cut` keeps the line under it apart. */
const markAt = (ui: Page.TemplateUI, mark: Mark, x: number, y: number, scale: number, cut = true) => {
  const circle = (part: string, r: number) => ui.svg("circle", { class: part, cx: String(x), cy: String(y), r: String(r * scale) })
  const sign = (d: string) => ui.svg("path", { class: "sign", d, transform: `translate(${x} ${y}) scale(${scale})` })
  return ui.svg("g", { "data-mark": mark }, ...(cut ? [circle("cut", mark === "point" ? 5.5 : 9.5)] : []), ...Match.value(mark).pipe(
    Match.when("point", () => [circle("disc", 3.5)]),
    Match.when("works", () => [circle("glow", 8.5), circle("disc live", 4.75)]),
    Match.when("waits", () => [circle("disc", 6.5)]),
    Match.when("fault", () => [circle("disc", 7.5), sign("M-2.4 -2.4L2.4 2.4M2.4 -2.4L-2.4 2.4")]),
    Match.when("done", () => [circle("disc", 7.5), sign("M-3.1 .2L-.9 2.5L3.3 -2.4")]),
    Match.when("stopped", () => [circle("disc", 7.5), ui.svg("rect", { class: "hole", x: "-2.6", y: "-2.6", width: "5.2", height: "5.2", rx: "1", transform: `translate(${x} ${y}) scale(${scale})` })]),
    Match.exhaustive,
  ))
}
/** The same mark beside words. */
const markBeside = (ui: Page.TemplateUI, mark: Mark, scale = 0.86, size = 18) =>
  ui.svg("svg", { class: "state-mark", "aria-hidden": "true", width: String(size), height: String(size), viewBox: "0 0 18 18" }, markAt(ui, mark, 9, 9, scale, false))

/** What the crew does now, then what happened in it, newest first. Beside it, each helper has a line
 * that leaves the commander's where it was started. With `tabs` it takes the conversation's place. A
 * phone's sheet has its own. */
const CrewHistory = Page.component({ uses: { feed: LiveFeed } }, ({ crew, tabs, part, leadHref }: { readonly crew: CrewView; readonly tabs?: CrewTabs; /** Beside the commander, whose turns then open where it is. */ readonly part?: boolean; readonly leadHref?: string }, _services, ui) => {
  const { lead, helpers, events, now } = crew
  const threads = new Map([lead, ...helpers].map((thread) => [thread.id, thread]))
  const nameOf = (id: string | undefined) => id === undefined ? "You" : id === lead.id ? "Commander" : titleOf(threads.get(id)?.title ?? "A deleted thread")
  // Whoever works now is above the rest. The commander's own work shows in the dock.
  const standing = [lead, ...helpers].flatMap(({ id, state, began, waiting, inLine, worktree, ask, pulse }) => {
    const waits = waiting === true || inLine !== undefined || worktree?.state === "merging" || ask !== undefined || pulse?.health.word === "Waiting"
    return waits || state === "running" ? [{ id, waits, began }] : []
  }).sort((a, b) => (b.began ?? 0) - (a.began ?? 0))
  const { rows, columns, live } = railOf(events, lead.id, standing)
  const tally = tallyOf(events, lead.id, standing)
  // Many helpers side by side stand closer together, but leave room for an arrow from the commander.
  // A phone has less room for them.
  const [apart, end] = tabs || part ? [22, 26] : [18, 22]
  const pitch = Math.max(7, Math.min(apart, apart * 4 / Math.max(1, columns - 2)))
  const x = (column: number) => column === 0 ? 10 : 10 + apart + (column - 1) * pitch
  // Close together, a mark leaves the next line in view.
  const size = Math.min(tabs || part ? 1 : 0.94, (pitch - 1) / 8.5)
  const stretch = (kind: Line, ...drawn: ReadonlyArray<Page.TemplateNode>) => ui.svg("g", { "data-line": kind }, ...drawn)
  // Rows are as high as their words, so what goes to a row's end is a line with its end in percent.
  const upright = (at: number, y1: string, y2: string) => ui.svg("line", { x1: String(at), x2: String(at), y1, y2 })
  const drawing = (...drawn: ReadonlyArray<Page.TemplateNode>) => ui.svg("svg", { class: "rail", "aria-hidden": "true", width: String(x(columns - 1) + 12), height: "100%" }, ...drawn)
  // What is over lies under the rest, and the commander's line under that.
  const depth = (kind: Line | undefined) => kind === "lead" ? 0 : kind === "ended" ? 1 : 2
  const rail = ({ cells, arrow }: Row) => drawing(
    ...cells.flatMap(({ column, up, down, leaves, returns }) => {
      const at = x(column)
      return [
        // From the middle up, so that the dots of a line that waits go on evenly from row to row.
        ...(up ? [{ kind: up, drawn: [...(leaves ? [ui.svg("path", { d: `M10 18H${at - 7}Q${at} 18 ${at} 11` })] : []), upright(at, leaves ? "11" : "18", "0")] }] : []),
        ...(down ? [{ kind: down, drawn: [upright(at, "18", "100%")] }] : []),
        ...(returns ? [{ kind: "ended" as const, drawn: [ui.svg("path", { d: `M10 18H${at}` })] }] : []),
      ]
    }).sort((a, b) => depth(a.kind) - depth(b.kind)).map(({ kind, drawn }) => stretch(kind, ...drawn)),
    ...(arrow === undefined ? [] : [ui.svg("path", { class: "arrow", d: `M10 18H${x(arrow) - 7}M${x(arrow) - 11} 14L${x(arrow) - 6} 18L${x(arrow) - 11} 22` })]),
    ...cells.flatMap(({ column, mark }) => mark === undefined ? [] : [markAt(ui, mark, x(column), 18, column === 0 ? 1 : size)]))
  /** The name of the rows below it, beside the lines that go on from `below`, the row under it. */
  const group = (name: string, below: Row, top: string) => ui.el("li", { key: name, role: "presentation", class: "group-name" },
    drawing(...below.cells.flatMap(({ column, up }) => up ? [stretch(up, upright(x(column), "100%", top))] : [])), name)
  const crowded = columns > 7
  const row = (key: string, by: string | undefined, href: string, name: string, before: ReadonlyArray<Page.TemplateNode>, said: ReadonlyArray<Page.TemplateNode | string>, { took = "", when = "", quote, fault }: { readonly took?: string; /** Missing for what goes on now. */ readonly when?: string; readonly quote?: string | undefined; readonly fault?: boolean }, drawn: Row) => {
    const mark = drawn.cells.find(({ thread }) => thread === by)?.mark
    return ui.el("li", { key, ...(by && { "data-by": by }), ...(by === lead.id && { "data-lead": "" }), ...(when === "" && { "data-now": "" }) }, rail(drawn), ui.el("a", { href },
      ui.el("b", { class: "title" }, name),
      // Without the lines, their mark stands here.
      ui.el("span", { class: "said", ...(fault && { "data-tone": "fault" }) }, ...(crowded && mark && mark !== "point" ? [markBeside(ui, mark)] : []), ...before, ui.el("span", {}, ...said)),
      ui.el("small", { class: "took" }, took), ui.el("small", { class: "when" }, when),
      ...(quote ? [ui.el("q", {}, quote)] : [])))
  }
  const told = ({ kind, by, to, at, open, text, took, more, commit, times = 1 }: CrewEvent, drawn: Row) => {
    const names = to.map(nameOf)
    const other = names[0] === "Commander" ? "the commander" : names[0] ?? ""
    const all = names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
    const lower = (text: string) => text[0]!.toLowerCase() + text.slice(1)
    const mark = (name: IconName) => [icon(ui, name, { size: 14 })]
    // How the work ended, or that it waits, is a mark on its line.
    const [before, said, quote] = Match.value(kind).pipe(
      Match.withReturnType<readonly [ReadonlyArray<Page.TemplateNode>, ReadonlyArray<Page.TemplateNode | string>, string?]>(),
      Match.when("asked", () => [[], [to[0] === lead.id ? "Asked the commander" : "Wrote about " + other], text]),
      Match.when("approved", () => [mark("check"), [`Approved a command of ${other}`], text]),
      Match.when("refused", () => [mark("x"), [`Didn't approve a command of ${other}`], text]),
      Match.when("started", () => [mark("gitBranch"), ["Started " + all]]),
      Match.when("question", () => [mark("question"), ["Asked " + other], text]),
      Match.whenOr("answered", "reply", () => [mark("comment"), ["Answered " + other], text]),
      Match.when("missed", () => [mark("x"), ["Didn't answer " + other], text]),
      Match.when("wrote", () => [mark("comment"), ["Wrote to " + other], text]),
      Match.when("back", () => [mark("reply"), [`Sent ${other} back`], text]),
      Match.when("aside", () => [mark("reply"), [`Set the work of ${other} aside`, ...(commit ? [" ", ui.el("code", {}, commit)] : [])]]),
      Match.when("passed", () => [mark("reply"), ["Passed on your message to " + other], text]),
      Match.when("asks", () => [[], ["Waiting for your answer"], text]),
      Match.when("wants", () => [[], ["Waiting for your approval"], text]),
      Match.when("held", () => [[], [(lead.conversation ? "Not finished, " : "Not merged, ") + lower(text ?? "") + (times > 1 ? `, ${times} times in a row` : "")]]),
      Match.when("merged", () => [[], [by === lead.id && lead.conversation ? `Merged into ${lead.conversation.target ?? "main"} ` : "Merged ", ui.el("code", {}, commit ?? "")]]),
      Match.when("finished", () => [[], ["Finished"], text]),
      Match.when("failed", () => [[], ["Didn't finish"], text]),
      Match.when("stopped", () => [[], ["Stopped" + (text ? " " + text : "")]]),
      Match.exhaustive,
    )
    return row(`${at} ${kind} ${by} ${to}`, by, leadHref !== undefined && open.thread === lead.id ? `${leadHref}#turn-${open.turn}` : threadHref(open.thread, { turn: open.turn }), nameOf(by), before,
      // The ring says this to the eye. The same words stay once the wait is over.
      drawn.cells.some(({ thread, mark }) => thread === by && mark === "waits") ? [...said, unseen(ui, kind === "question" ? ", still waiting for the answer" : ", still open")] : said,
      { took: took === undefined ? "" : more ? `after ${ageOf(took).replace(" ", " more ")}` : "after " + ageOf(took), when: sentAt(at), quote, fault: kind === "failed" || kind === "held" }, drawn)
  }
  /** What a helper does now, or what it waits for when no event says so. */
  const going = live.map(({ id, waits }, index) => {
    const thread = threads.get(id)!
    const { word, reason = "" } = thread.pulse?.health ?? {}
    const says = waits && word === "Waiting" && reason && thread.worktree?.state !== "merging" ? "Waiting " + reason[0]!.toLowerCase() + reason.slice(1) : crewLine(thread, crew.doing[id])
    return row("now " + id, id, threadHref(id), titleOf(thread.title), [], [says],
      { took: thread.began === undefined ? "" : ageOf(now - thread.began) + " so far", ...(waits && { when: "Now" }) }, rows[events.length + index]!)
  })
  const past = [...events.map((event, index) => told(event, rows[index]!)), ...going.slice(0, live.length - tally.works)]
  const working = going.slice(live.length - tally.works)
  const key = (mark: Mark, count: number, word: string, more = "") => count === 0 ? [] : [ui.el("li", {}, markBeside(ui, mark), ui.el("span", {}, `${count} ${word}`, ...(more ? [ui.el("span", { class: "more" }, " " + more)] : [])))]
  return ui.el("section", { class: tabs || part ? "crew-history" : "crew-history panel-body", "aria-label": "Crew history", ref: keepPlace({ at: "history " + lead.id, busy: isBusy(crew) }) },
    ...(tabs ? [ui.el("header", {}, ui.el("h2", {}, "History"), crewTabs(ui, "history", tabs))] : []),
    ...(rows.length === 0 ? [ui.el("p", {}, "This crew worked before the app kept times, so it has no history.")] : []),
    ui.el("ul", { class: "state-key", "aria-label": "How the helpers stand" },
      ...key("works", tally.works, "working"), ...key("waits", tally.waits, "waiting"), ...key("done", tally.done, "done"),
      ...key("fault", tally.fault, "failed", tally.checks ? tally.fault === 1 ? "check" : "checks" : ""), ...key("stopped", tally.stopped, "stopped")),
    ui.el("ol", { "aria-label": "What happened, newest first", ref: keepRow(), ...(crowded && { "data-crowded": "" }), style: `--rail: ${x(columns - 1) + end}px` },
      ...(working.length ? [group("Working", rows.at(-1)!, "8"), ...working.reverse()] : []),
      ...(working.length && past.length ? [group("Earlier", rows[past.length - 1]!, "0")] : []),
      ...past.reverse()))
})

/** A model and an effort to pick for a job or for the commander, below the button that names them. */
const runsMenu = (ui: Page.TemplateUI, { id, whose, name, runs, decides, away, back, also, onModel, onEffort, onToggle }: {
  readonly id: string
  /** Whose they are, such as "the builder". */
  readonly whose: string
  /** What the radio buttons post their value as, after which comes "model" or "effort". */
  readonly name: string
  /** Without them the commander decides, which only some may have. */
  readonly runs: { readonly model: Model; readonly effort: Effort } | undefined
  readonly decides: boolean
  readonly away: (model: Model) => boolean
  /** What stands beside one whose plan ran out. */
  readonly back: (model: Model) => string | undefined
  readonly also: (model: Model) => string
  readonly onModel: (model: Model | "commander") => Effect.Effect<void>
  readonly onEffort: (effort: Effort) => Effect.Effect<void>
  readonly onToggle: (menu: HTMLDetailsElement) => Effect.Effect<void>
}) => {
  const gone = runs !== undefined && away(runs.model)
  // One that can't be used is listed only while it is the chosen one.
  const models = modelOptions.filter(({ value }) => value === runs?.model || !away(value))
  return choices(ui, {
    look: "flat", onToggle,
    text: [unseen(ui, `Model of ${whose}: `), ui.el("span", { class: "name", ...(runs === undefined && { "data-open": "" }) }, runs ? modelLabel(runs.model) : "Commander decides"),
      ...(runs ? [ui.el("small", { ...(gone && { "data-tone": "fault" }) }, ...(gone ? ["Not available"] : [unseen(ui, "Effort: "), effortLabel(runs.effort)]))] : [])],
  },
  ...(decides ? [ui.el("div", {}, choice(ui, { id: id + "-model", name: name + "model", value: "commander", label: "Commander decides", note: "for each task", icon: "sparkle", chosen: runs === undefined, onChoose: onModel }))] : []),
  ui.el("div", { role: "group", "aria-label": "Model" }, ...models.map(({ value, label }) => choice(ui, {
    id: id + "-model", name: name + "model", value, label, icon: glyph(ui, { model: value, state: "done" }), chosen: value === runs?.model, onChoose: onModel,
    ...(away(value) ? { note: "Not available", fault: true } : { note: back(value) ?? (value === runs?.model ? undefined : also(value)) }),
  }))),
  ...(runs ? [ui.el("div", { class: "efforts", key: "efforts", role: "group", "aria-label": "Effort" }, ui.el("span", { "aria-hidden": "true" }, "Effort"),
    ui.el("div", {}, ...effortOptions.filter(({ value }) => providerOf(runs.model) === "claude" || value !== "max").map(({ value, label }) =>
      radio(ui, { id: id + "-effort", name: name + "effort", value, chosen: value === runs.effort, onChoose: onEffort }, label))))] : []))
}
/** The menu opens over what is below it, which can end sooner than it does. */
const showMenu = (menu: HTMLDetailsElement) => Effect.sync(() => { if (menu.open) menu.querySelector(".menu")?.scrollIntoView({ block: "nearest" }) })

/** What sets a job: the form of a conversation, or before there is one this page itself. */
type SetJob = Intent<"setJob"> | ((job: string, change: JobChange) => Effect.Effect<void>)
/** Nothing is sent, but its radio buttons are still a group of their own. */
const heldForm = { on: { submit: (event: Event) => Effect.sync(() => event.preventDefault()) } }

/** One job: who does it, what it runs on and whether it is on, then the helpers that were started for it. */
const JobRow = Page.component(
  { state: () => undefined as { readonly model: Model | "commander"; readonly effort: Effort } | undefined },
  ({ job, lead, jobs, away, back, leads, helpers, set, href, unsaved }: {
    readonly job: Job; readonly lead: string; readonly jobs: Jobs; readonly away: (model: Model) => boolean; readonly back: (model: Model) => string | undefined; /** What the commander runs on. */ readonly leads: Model
    readonly helpers: ReadonlyArray<ThreadSummary>; readonly set: SetJob
    /** Its form, for a job of the person's own, and whether that has text that isn't saved. */
    readonly href: string; readonly unsaved: boolean
  }, _services, ui) => {
    const { id, name, on } = job
    const now = job.runs && { model: pinnedModel(job.runs.model), effort: effortOn(job.runs.model, job.runs.effort) }
    // The arrow keys go through the choices, so what they are on is sent once the menu closes.
    const picked = ui.state.value ?? { model: now?.model ?? "commander" as const, effort: now?.effort ?? defaultEffort }
    const runs = picked.model === "commander" ? undefined : { model: picked.model, effort: effortOn(picked.model, picked.effort) }
    const [here, intent] = typeof set === "function" ? [(change: JobChange) => set(id, change), undefined] : [undefined, set]
    const form = here ? heldForm : { method: "post" as const }
    const fields = () => here ? [] : [threadField(ui, lead), ui.el("input", { type: "hidden", name: "job", value: id })]
    const send = (menu: HTMLDetailsElement) => Effect.suspend(() => {
      if (menu.open) return showMenu(menu)
      const form = menu.closest("form")!
      // From the form, as a choice made with the pointer closes the menu before it is drawn.
      const posted = new FormData(form)
      const [model, effort] = [posted.get("model"), posted.get("effort")] as [Model | "commander", Effort | null]
      const differs = model !== (now?.model ?? "commander") || (now && effort !== null && effort !== now.effort)
      if (differs && here) return Effect.andThen(here({ model, effort: effort ?? undefined }), ui.state.set(undefined))
      if (differs) form.requestSubmit(form.querySelector<HTMLButtonElement>("button[name]"))
      return ui.state.set(undefined)
    })
    return ui.el("li", { class: "job", "data-job": id, ...(!on && { "data-off": "" }) },
      ui.el("span", { class: "job-mark", ...((!on || runs === undefined) && { "data-resting": "" }) }, glyph(ui, { model: runs?.model ?? leads, state: "done", parent: lead })),
      ui.el("div", { class: "job-words" },
        ui.el("h3", {}, isOwn(id) ? ui.el("a", { href, title: "Change this job", "data-opens": id }, name) : name, ...(unsaved ? [ui.el("small", {}, "Not saved yet")] : [])),
        ui.el("p", { ...(isOwn(id) && { class: "job-own" }) }, aboutJob(job)),
        ...(on && now && away(now.model) ? [ui.el("p", { class: "job-note" }, mayDecide(id) ? "Until its plan is connected, the commander decides." : "It isn't started until you pick another model or connect its plan.")] : [])),
      ui.el("form", { ...form, class: "job-runs", key: "runs" }, ...fields(),
        runsMenu(ui, {
          id: "job-" + id, whose: "the " + name.toLowerCase(), name: "", runs, decides: mayDecide(id), away, back, also: (model) => alsoOf(model, id, jobs, leads),
          onModel: (model) => ui.state.set({ ...picked, model }), onEffort: (effort) => ui.state.set({ ...picked, effort }), onToggle: send,
        }),
        ...(here ? [] : [Button(ui, { id: `job-${id}-set`, submit: true, text: "Set", class: "no-js-only", attrs: { ...intent, "aria-label": `Set the model of the ${name.toLowerCase()}` } })])),
      ui.el("form", { ...form, class: "job-on", key: "on" }, ...fields(), ...(here ? [] : [ui.el("input", { type: "hidden", name: "on", value: on ? "off" : "on" })]),
        Switch(ui, { id: `job-${id}-on`, on, label: name + " in this crew", submit: here === undefined, attrs: here ? { on: { click: () => here({ on: !on }) } } : intent })),
      ...(helpers.length === 0 ? [] : [ui.el("ul", { class: "job-helpers", key: "helpers", "aria-label": `Helpers with the job ${name}` }, ...helpers.map((helper) => {
        const { inLine, stuck, aside, state, model, title, limit } = helper
        const said = [limit && (inLine || state === "failed") ? "waiting for its plan" : inLine ? "waiting" : stuck ? "not finished" : aside ? "set aside" : "",
          state === "running" && job.runs && pinnedModel(model) !== pinnedModel(job.runs.model) ? "still on " + modelLabel(model) : ""].filter(Boolean)
        return ui.el("li", { key: helper.id }, ui.el("a", { href: threadHref(helper.id, { panel: "crew" }), ...(isResting(helper) && { "data-resting": "" }) },
          glyph(ui, helper), ui.el("span", { class: "title" }, titleOf(title)), ...(said.length ? [ui.el("small", {}, ", " + said.join(", "))] : [])))
      }))]))
  },
)

/** "Keep for new conversations" goes away once pressed, and the heading beside it takes its focus. */
const keepHeading = followFocus((head) => head.querySelector<HTMLElement>("h2"))

/** The actions that a job's form sends, in a conversation that has started. Before that, `set` does the same. */
interface EditJob { readonly save: Intent<"saveJob">; readonly drop: Intent<"dropJob"> }
const mayWords: Readonly<Record<Job["may"], string>> = { read: "Read and run", change: "Change code" }
const startWords: Readonly<Record<Job["starts"], string>> = { commander: "When the commander decides", builders: "After the builders", merge: "Before the merge" }
const draftOf = ({ name, does, may, starts, runs }: Job): JobDraft => ({ name, does, may, starts, model: runs ? pinnedModel(runs.model) : "commander", effort: runs?.effort ?? defaultEffort })
const sameDraft = (a: JobDraft, b: JobDraft) => a.name === b.name && a.does === b.does && a.may === b.may && a.starts === b.starts && a.model === b.model && (a.model === "commander" || a.effort === b.effort)
/** Once a form was saved, nothing of it is left to send. What was typed since stays. */
const forgetSaved = Page.ref<HTMLElement, { readonly crew: string; readonly input: unknown }>()((_, { crew, input }) => Effect.gen(function* () {
  const { all, keep, recall } = yield* Drafts
  yield* recall(crew)
  const { job = newJob, ...sent } = input as Partial<JobDraft> & { readonly job?: string }
  const { [crew]: { [job]: draft } = {} as JobDrafts } = yield* SubscriptionRef.get(all)
  if (draft && sameDraft({ ...draft, ...sent, does: (sent.does ?? "").replace(/\r\n?/g, "\n") }, draft)) yield* keep(crew, job, undefined)
}))
/** From a form that closes to what opened it. */
const keepOpener = followFocus((list, last) => {
  const job = last.closest<HTMLElement>("[data-form]")?.dataset.form
  return job === undefined ? null : list.querySelector<HTMLElement>(`[data-opens="${CSS.escape(job)}"]`) ?? list.querySelector<HTMLElement>("[data-opens]")
})
const startJob = Page.ref<HTMLElement>()((form) => Effect.sync(() => {
  form.querySelector<HTMLElement>("input[name='name']")?.focus({ preventScroll: true })
  form.scrollIntoView({ block: "nearest" })
}))

/** A few choices beside each other, of which one is taken. */
const oneOf = <A extends string>(ui: Page.TemplateUI, { id, name, title, words, chosen, onChoose }: { readonly id: string; readonly name: string; readonly title: string; readonly words: Readonly<Record<A, string>>; readonly chosen: A; readonly onChoose: (value: A) => Effect.Effect<void> }) =>
  ui.el("div", {}, ui.el("span", { class: "field-title", "aria-hidden": "true" }, title),
    ui.el("div", { class: "one-of", role: "radiogroup", "aria-label": title }, ...(Object.keys(words) as Array<A>).map((value) => radio(ui, { id, name, value, chosen: value === chosen, onChoose }, words[value]))))

/** The form of a job of the person's own, in its place in the list. Without `job` it adds one. */
const JobEditor = Page.component(
  { uses: { nav: Navigator, status: RouterStatus, drafts: Drafts }, follows: ({ status }) => ({ saved: status.form(saveJob), dropped: status.form(dropJob) }), state: () => ({ tried: false, deleting: false }) },
  ({ job, crew, jobs, away, back, leads, set, edit, closed, draft, working }: {
    readonly job: Job | undefined; readonly crew: string; readonly jobs: Jobs; readonly away: (model: Model) => boolean; readonly back: (model: Model) => string | undefined; readonly leads: Model
    readonly set: SetJob; readonly edit: EditJob | undefined; readonly closed: string; readonly draft: JobDraft | undefined; /** Whether a helper of it is at work, or waits. */ readonly working: boolean
  }, { nav, drafts }, ui, { saved, dropped }) => {
    const { tried, deleting } = ui.state.value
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
      const form = event.currentTarget as HTMLFormElement
      const wrong = issuesOf(jobs, job?.id, now)
      if (wrong.name || wrong.does) {
        event.preventDefault()
        form.querySelector<HTMLElement>(wrong.name ? "input[name='name']" : "textarea[name='does']")?.focus()
        return ui.state.set({ tried: true, deleting: false })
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
    return ui.el("li", { class: "job job-form", "data-form": id, ref: startJob() },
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
          TextField(ui, { id: "job-name", name: "name", label: "Job", titled: true, look: "boxed", error: issues.name ?? "", attrs: { value: now.name, autocomplete: "off", "aria-required": "true", placeholder: "Design check", on: typed("name") } }),
          ui.el("div", {}, ui.el("span", { class: "field-title", "aria-hidden": "true" }, "Model"), runsMenu(ui, {
            id: "job-form", whose: "this job", name: "", runs, decides: true, away, back, also: (model) => alsoOf(model, id, jobs, leads),
            onModel: (model) => change({ model }), onEffort: (effort) => change({ effort }), onToggle: showMenu,
          }))),
        TextField(ui, { id: "job-does", name: "does", label: "What it does", titled: true, look: "boxed", error: issues.does ?? "", area: { rows: 2, value: now.does, "aria-required": "true", placeholder: "Its helper gets this word for word.", on: typed("does") } }),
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
          ...(job ? [spacer(ui), Button(ui, { id: "job-delete", submit: edit !== undefined, class: "job-delete", text: "Delete", busy: dropping, attrs: { ...edit?.drop, on: { click: (event: Event) => Effect.suspend(() => {
            event.preventDefault()
            return ui.state.set({ tried, deleting: true })
          }) } } })] : []))),
      ...(job ? [ConfirmDialog(ui, {
        id: "delete-job", key: "delete", title: `Delete ${job.name}?`, open: deleting, onOpenChange: (deleting) => ui.state.set({ tried, deleting }), finalFocus: () => document.querySelector<HTMLElement>(".job-delete"),
        about: local ? "It is taken out of the crew of this new conversation." : "It is taken out of this conversation's crew. A helper that is at work or waits goes on as it began, and nothing waits for its pass any more.",
        content: [dialogForm(ui, { on: { submit: remove } }, fields,
          Button(ui, { id: "job-keep", text: "Cancel", attrs: { on: { click: () => ui.state.set({ tried, deleting: false }) } } }),
          Button(ui, { id: "job-drop", submit: true, look: "danger", text: "Delete", busy: dropping, attrs: edit?.drop }))],
      })] : []))
  },
)

/** Who may work on a conversation, and on which model: its jobs, as the person set them. With `fresh` the conversation
 * hasn't started, and `lead` only says what its first message runs on. */
const CrewJobs = Page.component(
  { uses: { status: RouterStatus, picks: Picks, drafts: Drafts }, follows: ({ status, picks, drafts }) => ({ changed: status.form(setJob), dropped: status.form(dropJob), saved: status.form(saveJob), keptCrew: status.form(keepCrew), keptJobs: status.form(keepJobs), picked: picks.all, typed: drafts.all }) },
  ({ lead, helpers, jobs: { list, usual }, providers, plans, limits, set, keep, edit, open, href, fresh = false }: {
    readonly lead: Pick<ThreadSummary, "id" | "model" | "effort" | "conversation" | "ask">; readonly helpers: ReadonlyArray<ThreadSummary>; readonly jobs: NonNullable<OpenThread["jobs"]>
    readonly providers: Providers; readonly plans: PlanStates | undefined; readonly limits: Limits | undefined; readonly set: SetJob; readonly keep: Intent<"keepCrew" | "keepJobs">; readonly fresh?: boolean
    readonly edit?: EditJob; /** The job whose form is open, and the address with that of another or without any. */ readonly open: string | undefined; readonly href: (job?: string) => string
  }, { picks }, ui, { changed, dropped, saved, keptCrew, keptJobs, picked, typed }) => {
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
      ui.el("header", { ref: keepHeading() },
        ui.el("div", {}, ui.el("h2", { tabindex: "-1" }, "Who works on this"),
          ui.el("p", {}, fresh ? `The commander starts them when it needs them, up to ${crewLimit} at once.` : helpers.length ? "A change counts for the helpers it starts from now on. Those at work keep their model."
            : "The commander works alone until it starts somebody. A change counts from then on.")),
        ...(usual ? fresh ? [ui.el("small", { key: "usual" }, "Your usual crew")] : [] : [ui.el("form", { method: "post", key: "keep" },
          fresh ? ui.el("input", { type: "hidden", name: "crew", value: JSON.stringify(list) }) : threadField(ui, lead.id),
          Button(ui, { id: "keep-crew", submit: true, text: "Keep for new conversations", busy: kept._tag === "Pending", attrs: keep }))])),
      unseen(ui, usual && kept._tag === "Succeeded" ? "New conversations start with this crew." : "", true),
      notice(ui, [refusalOf(own(changed)), refusalOf(own(dropped)), refusalOf(kept)].filter(Boolean).join(" ")),
      ...(fresh ? [] : [lineStill(ui, { lead, helpers })]),
      ui.el("span", { hidden: true, key: "recall", ref: recallJobs({ crew: lead.id }) }),
      ui.el("div", { class: "job-list", key: "list", ref: keepOpener() }, ui.el("ol", {},
        ui.el("li", { class: "job", key: "commander", "data-job": "commander" },
          ui.el("span", { class: "job-mark" }, glyph(ui, { model: runs.model, state: "done" })),
          ui.el("div", { class: "job-words" }, ui.el("h3", {}, "Commander"), ui.el("p", {}, "Plans the work, starts the others and talks to you.")),
          // It goes with the next message, which needs JavaScript to know of this one.
          ui.el("div", { class: "job-runs js-only" }, runsMenu(ui, {
            id: "job-commander", whose: "the commander", name: "commander-", runs, decides: false, away, back, also: (model) => alsoOf(model, "commander", list, runs.model),
            onModel: (model) => model === "commander" ? Effect.void : picks.pick(lead.id, { model }, lead), onEffort: (effort) => picks.pick(lead.id, { effort }, lead), onToggle: showMenu,
          })),
          ui.el("p", { class: "job-runs no-js-only" }, `${modelLabel(runs.model)}, ${effortLabel(runs.effort)}`)),
        ...list.map((job) => open === job.id && isOwn(job.id) ? form(job)
          : JobRow(ui, { key: job.id, job, lead: lead.id, jobs: list, away, back, leads: runs.model, helpers: helpersOf(job.id), set, href: href(job.id), unsaved: unsaved[job.id] !== undefined })),
        ...(adding ? [form()] : [])),
      ...(adding ? [] : [ui.el("p", { class: "job-add", key: "add" },
        buttonLink(ui, { look: "flat", href: href(newJob), icon: "plus", text: "Add a job", attrs: { "data-opens": newJob } }),
        ...(waiting ? [ui.el("small", {}, waiting.name.trim() ? `“${waiting.name.trim()}” isn't added yet` : "What you typed isn't added yet")] : []))])),
      // Last, so that nothing else changes its place.
      ...(own(saved)._tag === "Succeeded" ? [ui.el("span", { hidden: true, key: "saved " + JSON.stringify((saved as { readonly input?: unknown }).input), ref: forgetSaved({ crew: lead.id, input: (saved as { readonly input?: unknown }).input }) })] : []))
  },
)

/** The crew of a conversation that hasn't started: the usual one, with what the person changed here. */
const NewCrewJobs = Page.component(
  { uses: { crew: NewCrew }, follows: ({ crew }) => ({ changes: crew.changes }) },
  ({ usual, runs, ...props }: { readonly usual: Jobs; readonly runs: { readonly model: Model; readonly effort: Effort }; readonly providers: Providers; readonly plans: PlanStates | undefined; readonly limits: Limits | undefined; readonly keep: Intent<"keepJobs">; readonly open: string | undefined; readonly href: (job?: string) => string }, { crew }, ui, { changes }) => {
    const list = withChanges(usual, changes)
    return CrewJobs(ui, { key: "jobs", ...props, lead: { id: newDraft, ...runs }, helpers: [], jobs: { list, usual: sameJobs(list, usual) }, set: crew.change, fresh: true })
  },
)
/** That crew, sent with the first message once something in it was changed. Without it, the usual one counts, as on a
 * phone, which doesn't show the crew. */
const NewCrewField = Page.component(
  { uses: { crew: NewCrew, room: Room }, follows: ({ crew, room }) => ({ changes: crew.changes, room }) },
  ({ usual }: { readonly usual: Jobs }, _services, ui, { changes, room }) => room === "phone" || Object.keys(changes).length === 0 ? ui.el("span", { hidden: true })
    : ui.el("input", { type: "hidden", name: "crew", value: JSON.stringify(withChanges(usual, changes)) }),
)
/** Brings back what was set here before, and starts the focus in the message box, unless the person already put it
 * somewhere. A phone has neither the crew nor room for its keyboard. */
const startFresh = Page.ref<HTMLElement, { readonly runs: RunsOn }>()((_, { runs }) => Effect.gen(function* () {
  if (matchMedia("(max-width: 760px)").matches) return
  yield* Effect.flatMap(NewCrew, ({ recall }) => recall)
  yield* Effect.flatMap(Picks, ({ recall }) => recall(newDraft, runs))
  const { activeElement, body } = document
  if (new URLSearchParams(location.search).has("job")) return
  // What was pressed to come here doesn't keep it.
  if (activeElement === null || activeElement === body || activeElement.closest(".tab-new, .tab-link")) writeIn("main")
}))

/** Now for a commander that hasn't started anybody. */
const nowAlone = (ui: Page.TemplateUI, thread: ThreadSummary) => ui.el("section", { class: "crew-now", key: "alone", "aria-label": "Crew", "data-part": "" },
  ui.el("header", {}, ui.el("div", {},
    ui.el("p", { class: "report-head" }, glyph(ui, thread), "Commander"),
    ui.el("h2", {}, thread.state === "running" ? "The commander is at work" : "No helpers so far"))),
  ui.el("p", { class: "alone" }, "When the commander starts a helper, it shows here with what it does and how it is doing. What the commander changes itself is in Changes."))

/** The crew where its panel has no room beside the page. */
const CrewDrawer = Page.component(
  {
    uses: { nav: Navigator, room: Room },
    follows: ({ room }) => ({ room }),
  },
  (props: { readonly crew: CrewView; readonly thread: string; readonly split: boolean; readonly shown: boolean; readonly open: string; readonly closed: string; readonly view: keyof CrewTabs | undefined; readonly tabs: CrewTabs; readonly sides: boolean }, { nav }, ui, { room }) => {
    const phone = room === "phone"
    // A phone has no page for the crew view: both of its tabs are in the sheet.
    const open = phone ? props.shown || props.view !== undefined : !props.sides && props.shown && room !== undefined && (room !== "wide" || props.split)
    const tab = props.view ?? "now"
    return Drawer(ui, {
      id: "crew-drawer", title: "Crew", look: phone ? "tall" : "side", open, initialFocus: phone ? ".sheet .tabs [aria-current]" : undefined, finalFocus: ".crew-button",
      onOpenChange: (next) => (next ? Effect.void : closeTo(nav, props.closed)),
      content: ({ close }) => [
        sidePanelHead(ui, { shown: "crew", ...(phone ? { beside: crewTabs(ui, tab, props.tabs) } : { crew: props.open, changes: panelHref(props.closed, "changes") }) },
          // The title opens this sheet, so the way to the thread's own details is here.
          ...(phone ? [iconLink(ui, { href: withField(props.closed, "details", props.thread), icon: "kebab", label: "Details of this thread", attrs: { "data-router-history": "replace" } })] : [viewLink(ui, props.tabs.now)]),
          close("Close the crew")),
        phone && tab === "history" ? CrewHistory(ui, { key: "history", crew: props.crew }) : CrewPanel(ui, { key: "now", crew: props.crew, shown: props.thread }),
      ],
    })
  },
)

/** A helper's commander, unless it was deleted. */
const leadOf = ({ parent, others }: OpenThread) => others.find(({ id }) => id === parent)

const sideAttrs = { class: "thread", "data-pane": "side", "aria-label": "Thread beside" } as const

/** The thread opened beside the page's own, read live by its own `SideTurn`. */
const SidePane = (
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
      ui.el("div", { class: "agent-message" }, Trace(ui, { ...props.links, log: thread.log, crewed: lead !== undefined }), Reply(ui, { pane: "side", log: thread.log }), NewestEnd(ui, { pane: "side", log: thread.log })),
      NewestPassed(ui, { pane: "side", thread }),
      ...(thread.conversation?.merges.length ? [NewestMerges(ui, { key: "merges", pane: "side", thread })] : []),
      ...(lead ? [HelperEnd(ui, { pane: "side", thread })] : crewStill(ui, thread)),
      ...drawQueued(ui, thread),
      ...(props.main === null || props.mainHelps ? [] : [SendBack(ui, { from: thread.id, to: props.main, intent: props.sendBack, log: thread.log, otherLog: props.mainLog })]),
    ),
    ...(helps ? [] : [Dock(ui, { ...props.dock, key: thread.id, pane: "side", thread, providers: props.providers, limits: props.limits, lead: lead && props.leadAt(lead) })]),
  )
}

/** What opens in the right part takes the focus that was in what it replaces. The router leaves it, since
 * the page stays the same. The first one on a page that loads doesn't. */
let partShown = false
const takeFocus = Page.ref<HTMLElement>()((part) => Effect.gen(function* () {
  const first = !partShown
  partShown = true
  if (first) return
  yield* Effect.sleep(0)
  if (document.activeElement === document.body) part.querySelector<HTMLElement>("h2, [aria-current]")?.focus()
}))
/** A phone shows a helper on its own page. The server can't tell a phone when it opens the first one. */
const aloneOnPhone = Page.ref<HTMLElement, { readonly id: string }>()((_, { id }) => Effect.flatMap(Navigator, (nav) =>
  matchMedia("(max-width: 760px)").matches ? nav.go(threadHref(id) + location.hash, { history: "replace" }) : Effect.void))

/** A helper's name takes the focus of the Stop beside it, which goes when the helper ends by itself. */
const takeStop = Page.ref<HTMLElement>()((name, _, signal) => Effect.gen(function* () {
  const turn = yield* turnIn("side")
  whenChanged(name.closest("header")!, () => {
    if (droppedIn(turn, name.ownerDocument)?.closest(".side-stop")) name.focus()
  }, signal)
}))

/** The top of what is open beside a thread in the layout without a sidebar. For a helper it also has its
 * Stop, what it did, its goals and its health. */
const SideTop = Page.component(
  { uses: { feed: LiveFeed, router: RouterStatus }, follows: ({ feed, router }) => ({ live: feed.pulses, stopped: router.form(stopBeside) }) },
  ({ thread, helps, crew, back, open, swap, stop }: {
    readonly thread: OpenThread; readonly helps: boolean; readonly crew: CrewView | null; readonly back: { readonly href: string; readonly words: string }
    readonly open?: string; readonly swap?: string; readonly stop: "stopBeside"
  }, _services, ui, { live, stopped }) => {
    const title = titleOf(thread.title)
    const pulse = newest(thread, live)
    const stops = helps && (thread.state === "running" || pulse?.health.word === "Waiting")
    const notStopped = helps && "input" in stopped && stopped.input.thread === thread.id ? refusalOf(stopped) : ""
    // Its Stop goes away once pressed, so its name takes the focus. `takeStop` sees one that wasn't pressed.
    const keepFocus = ({ target }: Event) => Effect.sync(() => {
      if (target instanceof Element && target.contains(document.activeElement)) target.closest("header")?.querySelector("h2")?.focus()
    })
    return ui.el("div", { class: "side-top", ...(helps && { ref: aloneOnPhone({ id: thread.id }) }) },
      toolbar(ui, { key: thread.id, ref: takeFocus() },
        ui.el("div", { class: "thread-title" },
          buttonLink(ui, { look: "flat", class: "side-back", href: back.href, icon: "chevronLeft", text: back.words }),
          glyph(ui, thread, true),
          ui.el("h2", { ...focusHere, ...(helps && { ref: takeStop() }) }, title),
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
const PaneTabs = Page.component({ state: ({ first = "main" }: { readonly first?: Pane }): Pane => first }, (_: { readonly first?: Pane }, _services, ui) =>
  ui.el(
    "div",
    { class: "pane-tabs", "data-shown": ui.state.value, role: "group", "aria-label": "Shown thread" },
    ...(["main", "side"] as const).map((pane) =>
      Press(ui, {
        id: "tab-" + pane, content: [pane === "main" ? "This thread" : "Beside"],
        attrs: { "data-tab": pane, "aria-pressed": String(ui.state.value === pane), on: { click: () => ui.state.set(pane) } },
      }),
    ),
  ),
)

interface Notice {
  readonly deleted: boolean
  readonly draft?: string
}

export const noticeFor = (turn: TurnReader, id: string, node: HTMLElement) =>
  Effect.gen(function* () {
    const deleted = yield* turn.missing(id)
    const doc = node.ownerDocument
    if (deleted && droppedIn(turn, doc)) {
      node.closest("section")?.querySelector<HTMLElement>("h1, h2")?.focus()
    }
    focused.delete(turn)
    const saved = Option.getOrUndefined(Option.flatMap(readStored("adeptus-code:draft:" + id), decodeDraft))
    return { deleted, draft: unsavedDrafts.get(id) ?? saved?.text }
  })

const readNotice = Page.ref<HTMLElement, { pane: Pane; id: string; show: (notice: Notice) => Effect.Effect<void> }>()(
  (node, { pane, id, show }) => Effect.gen(function* () {
    const turn = yield* turnIn(pane)
    yield* show(yield* noticeFor(turn, id, node))
  }),
)

export const missingContent = (ui: Page.TemplateUI, { deleted, draft }: Notice) =>
  ui.el("div", { class: "conversation" },
    ui.el("p", { role: "status" },
      (deleted ? "This thread was deleted." : "This thread was deleted or the link is incorrect.") +
      (draft ? " Your unsent draft is below." : "")),
    ...(draft ? [ui.el("div", { class: "user-message" }, "Unsent draft\n\n" + draft)] : []),
  )

const MissingNotice = Page.component(
  { state: (): Notice | undefined => undefined },
  ({ pane, id }: { pane: Pane; id: string }, _, ui) =>
    ui.state.value ? missingContent(ui, ui.state.value) :
      ui.el("div", { class: "conversation", ref: readNotice({ pane, id, show: ui.state.set }) },
        ui.el("p", { role: "status" }, ""),
        ui.el("p", {}, "This thread was deleted or the link is incorrect.")),
)

const missingPane = (ui: Page.TemplateUI, id: string, close?: string) =>
  ui.el(
    "section",
    close === undefined ? { class: "thread", "data-pane": "main", "aria-label": "Thread" } : sideAttrs,
    close === undefined
      ? toolbar(ui, {}, ui.el("h1", focusHere, "Thread not found"))
      : sideHead(ui, { title: "Thread not found", close }),
    MissingNotice(ui, { key: id, pane: close === undefined ? "main" : "side", id }),
  )

/** Whether the server answers a posted form. The browser never says so. */
export const Posted = Context.Reference<boolean>("harness/Posted", { defaultValue: () => false })

/** The threads of the list, and those that only have a tab. */
const everyThread = ({ threads, older = [] }: { readonly threads: ReadonlyArray<ThreadSummary>; readonly older?: ReadonlyArray<ThreadSummary> | undefined }) => [...threads, ...older]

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
  return yield* Route.redirect(`/t/${encodeURIComponent(lead)}?${next}${url.hash}`)
})

/** The page of a thread that couldn't be loaded, at its own address. A link that leads to one stays where it is. */
const NotLoaded = Page.component({ uses: { router: RouterStatus }, follows: ({ router }) => ({ page: router.page }) }, (_: {}, _services, ui, { page }) =>
  ui.el("section", { class: "thread", "aria-label": "Thread" },
    toolbar(ui, {}, ui.el("h1", focusHere, "Could not load this thread")),
    ui.el("div", { class: "not-loaded" }, buttonLink(ui, { look: "main", href: page.href, text: "Try again" }))))

export const threadPage = Page.define({
  path: threadPath,
  guard: besideLead,
  params: threadParams,
  search: threadSearch,
  query: ({ params, search }: QueryContext<{ readonly id: string }, { readonly with?: string }>) =>
    Route.query(Opened, { id: params.id, with: search.with }),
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
          attrs: { "aria-label": "Crew, " + plural(crew.helpers.length, "helper"), ...((crewShown || view) && { "aria-current": "true" }) },
        })]
          // On a phone, the title opens the crew, or else the details.
          : [ui.el("a", { class: "details-button", href: withField(closed, "details", page.data.id), "aria-label": "Details of this thread" })]),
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
        ui.el(
          "div",
          { class: "agent-message" },
          Trace(ui, { ...links("main"), log: page.data.log, crewed: lead !== undefined }),
          Reply(ui, { pane: "main", log: page.data.log }),
          NewestEnd(ui, { pane: "main", log: page.data.log }),
        ),
        NewestPassed(ui, { pane: "main", thread: page.data }),
        ...(page.data.conversation?.merges.length ? [NewestMerges(ui, { key: "merges", pane: "main", thread: page.data })] : []),
        ...(lead ? [HelperEnd(ui, { pane: "main", thread: page.data })] : crewStill(ui, page.data)),
        ...drawQueued(ui, page.data),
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
            toolbar(ui, { ref: takeFocus() }, crewTabs(ui, part, crew ? tabs : { ...tabs, history: undefined }, true)),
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
            iconLink(ui, { href: unpanelled, icon: "x", label: "Close the crew", attrs: { on: toCrewButton } })),
          CrewPanel(ui, { crew, shown: page.params.id, panel: "crew" })),
      ] : []),
      ...(crew ? [CrewDrawer(ui, { crew, thread: page.params.id, split: side !== undefined, shown: crewShown, open: crewHref, closed: unpanelled, view, sides, tabs: { now: tabs.now, history: tabs.history } })] : []),
      StepInspector(ui, { open: page.search.step, closed, main: page.params.id, side, log: page.data.id === null ? null : page.data.log, sideLog: page.data.beside?.log ?? null }),
      ...[page.data, page.data.beside].flatMap((thread) => thread === null || thread.id === null ? [] : [ui.el("span", { key: "picks " + thread.id, hidden: true, ref: recallPicks({ id: thread.id, runs: { model: thread.model, effort: thread.effort } }) })]),
    )
  },
})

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
  // The tabs' width follows their names, so another font would move them after the first paint.
  head: (page) => page._tag === "Ready" && page.data.layout === "sides"
    ? { links: ["Regular", "Medium"].map((weight) => ({ rel: "preload", as: "font", type: "font/woff2", crossorigin: "anonymous", href: `/fonts/allo/Allo-${weight}.woff2` })) } : {},
  provides: Layer.mergeAll(LiveFeed.layer, Crews.layer, PickBeside.layer, Room.layer, Tabs.layer, Dictation.layer),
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
          attrs: { "aria-label": changesLabel(files), ...(shown && { "aria-current": "true" }) },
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
          iconLink(ui, { href: closed, icon: "x", label: "Close changes", attrs: { on: { click: () => Effect.sync(() => document.querySelector<HTMLElement>(".changes-button")?.focus()) } } })),
        // The diff scrolls. What stands below it stays.
        ...changesPanel(ui, "panel", changes),
      )] : []),
    )
  },
})

export const app = App.define({ pages: [shell] })
