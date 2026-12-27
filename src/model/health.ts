import { Match, Option, Schema } from "effect"
import { checkCommands, lowContext, quietAfter, sameErrors } from "./health.settings"
import { type Call, describeStep, editPreviews, shellCommand } from "./step"
import type { Notice } from "./prompt"
import type { Act, Goal, Pulse, ThreadSummary } from "./threads"
import { planNames } from "./limits"
import type { Entry } from "./turn"

// What a helper did, as one action per tool call, and how it is doing. Both come from its log alone:
// no agent says how healthy it is.

// npm repeats the script it runs after a ">", which can hold the word too.
export const namesError = (line: string) => !line.startsWith(">") && /\berror\b|\bFAIL\b/i.test(line)

export interface Action {
  readonly kind: "read" | "change" | "check" | "other"
  /** When it began. Turns from before logs kept the time have none. */
  readonly at: number | undefined
  /** Whether it worked. Missing while it runs. */
  readonly ok: boolean | undefined
  /** The files it changed that its brief doesn't name. */
  readonly outside?: ReadonlyArray<string>
  /** The checks it ran. */
  readonly check?: string
  /** The first error of a check that failed, without what changes from one run to the next. */
  readonly error?: string | undefined
  /** The same error as it was written. */
  readonly line?: string | undefined
  /** The turn it was in, from 1. */
  readonly turn: number
  /** The tool call. The checks before a merge are the server's own. */
  readonly step?: Call
}

const inputOf = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ command: Schema.String })))

/** The checks that a command runs, if its result says how they went. A pipe, or a command after them
 * that runs either way, hides that: `npm test | tail` succeeds when the tests fail. */
const checkIn = (command: string) => {
  const bare = shellCommand(command).replace(/'[^']*'|"[^"]*"/g, "''").replace(/\d?>&\d|&>/g, "")
  const parts = bare.split("&&").map((part) => part.trim())
  const checks = parts.flatMap((part) => checkCommands.exec(part.replace(/^(?:\w+=\S* +)+/, ""))?.[0] ?? [])
  return checks.length > 0 && !/[|;&\n]/.test(parts.join(" ")) ? checks.join(" && ") : undefined
}

/** What a terminal shows as a color. */
const colors = new RegExp("\u001b" + "\\[[\\d;]*m", "g")
const plain = (line: string) => line.replace(colors, "").trim()
/** An error without its colors, place and time, so that the same one reads the same twice. */
export const comparable = (line: string) =>
  plain(line).replace(/\(\d+,\d+\)|:\d+(?::\d+)?/g, "").replace(/\b[\d.]+ ?m?s\b/g, "").replace(/\s+/g, " ").trim()

const kindOf = (tool: string): Action["kind"] => Match.value(tool.replace(/^mcp__.+?__/, "")).pipe(
  Match.whenOr("Read", "Grep", "Glob", "WebFetch", "WebSearch", "ToolSearch", () => "read" as const),
  Match.whenOr("Edit", "Write", "MultiEdit", "NotebookEdit", () => "change" as const),
  Match.orElse(() => "other" as const),
)

const inWorktree = /^.*\/\.adeptus-code\/worktrees\/[^/]+\//
/** The files of the project that an edit changes. Codex names them only in its input, which can be cut short. */
const filesIn = (detail: string, input: string) =>
  (/^\s*[[{]/.test(detail) ? [...input.matchAll(/"path": "((?:[^"\\]|\\.)+)"/g)].map((found) => found[1]!) : [detail])
    .map((path) => path.replace(inWorktree, "")).filter((path) => path !== "" && !path.startsWith("/"))

/** Whether `named`, a file, a folder or a pattern such as `src/*.ts`, includes `path`. */
const includes = (named: string, path: string) => {
  const bare = named.trim().replace(inWorktree, "").replace(/^\.?\//, "").replace(/\/(?:\*\*)?$/, "")
  if (bare === "" || bare === "." || bare === "**") return true
  const pattern = bare.split(/(\*\*\/?|\*)/).map((part) => part === "*" ? "[^/]*" : part.startsWith("**") ? ".*" : part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("")
  return new RegExp(`^${pattern}(?:/|$)`).test(path)
}

/** What a helper was started with. One from before that was kept has none. */
export const briefOf = (entries: ReadonlyArray<Entry>) => {
  const first = entries.find(({ event }) => event._tag === "prompt")?.event
  return first?._tag === "prompt" ? first.from?.[0] : undefined
}

/** A helper's goals, and when it reached them, as it says itself. */
export const goalsOf = (entries: ReadonlyArray<Entry>): ReadonlyArray<Goal> | undefined => {
  const goals = briefOf(entries)?.goals?.map((text): Goal => ({ text }))
  if (goals === undefined) return undefined
  let began = 0
  for (const { at, began: start, event } of entries) {
    if (event._tag === "prompt") began = start ?? began
    if (event._tag === "goal" && goals[event.goal - 1]) goals[event.goal - 1] = { text: goals[event.goal - 1]!.text, ...(event.done && { done: began + at * 1000 }) }
  }
  return goals
}

/** Everything a thread did, oldest first. The checks that kept its work from being merged count too,
 * though the server ran them. */
export const actionsOf = (entries: ReadonlyArray<Entry>, files = briefOf(entries)?.files ?? []): ReadonlyArray<Action> => {
  const actions: Array<Action> = []
  const open = new Map<string, number>()
  let began: number | undefined
  let turn = 0
  for (const { at, began: start, event } of entries) {
    const time = began === undefined ? undefined : began + at * 1000
    Match.value(event).pipe(
      Match.tag("prompt", () => {
        began = start
        turn++
        open.clear()
      }),
      Match.tag("tool", ({ id, name, detail, input }) => {
        const check = name !== "Bash" ? undefined : checkIn(Option.match(inputOf(input), { onNone: () => detail, onSome: ({ command }) => command }))
        const kind = check === undefined ? kindOf(name) : "check"
        const outside = kind === "change" && files.length ? filesIn(detail, input).filter((path) => !files.some((named) => includes(named, path))) : []
        open.set(id, actions.length)
        actions.push({ kind, at: time, ok: undefined, turn, step: { id, name, detail, input, at, state: "running" }, ...(outside.length && { outside }), ...(check !== undefined && { check }) })
      }),
      Match.tag("tool-done", ({ id, ok, output }) => {
        const index = open.get(id)
        if (index === undefined) return
        const action = actions[index]!
        const error = action.kind === "check" && !ok ? output.split("\n").find(namesError) : undefined
        actions[index] = { ...action, ok, step: { ...action.step!, state: ok ? "done" : "failed", ended: at, output }, ...(error !== undefined && { error: comparable(error), line: plain(error) }) }
        open.delete(id)
      }),
      // It says nothing of how a check would have gone.
      Match.tag("cut", ({ steps }) => {
        for (const id of steps) {
          const index = open.get(id)
          if (index === undefined) continue
          const { check: _, ...action } = actions[index]!
          actions[index] = { ...action, kind: "other", ok: false, step: { ...action.step!, state: "cut" } }
          open.delete(id)
        }
      }),
      // A tool that still ran when its turn ended was cut short.
      Match.tag("done", "failed", () => {
        for (const index of open.values()) actions[index] = { ...actions[index]!, kind: "other", ok: false }
        open.clear()
      }),
      Match.tag("landed", ({ checks = [] }) => {
        for (const { command, ok, error } of checks) actions.push({ kind: "check", at: time, ok, turn, check: command, ...(error !== undefined && { error: comparable(error), line: plain(error) }) })
      }),
      Match.orElse(() => undefined),
    )
  }
  return actions
}

/** The files outside its brief that a helper changed since its commander last wrote to it. By then the
 * commander knows of those before. */
export const strayedIn = (entries: ReadonlyArray<Entry>): ReadonlyArray<string> => {
  const brief = briefOf(entries)
  if (!brief?.files?.length) return []
  const heard = entries.findLastIndex(({ event }) => (event._tag === "prompt" && event.from?.some(({ thread }) => thread === brief.thread)) || (event._tag === "heard" && event.from.thread === brief.thread))
  return [...new Set(actionsOf(entries.slice(heard), brief.files).flatMap(({ ok, outside = [] }) => ok === false ? [] : outside))]
}

/** The same check failing with the same error, again and again until now: how often, and the first of
 * those actions. A pass, or another error, is progress. */
export const circlesIn = (actions: ReadonlyArray<Action>) => {
  const runs = new Map<string, { readonly error: string; readonly count: number; readonly from: number }>()
  actions.forEach(({ check, ok, error }, index) => {
    if (check === undefined || ok === undefined) return
    const run = runs.get(check)
    if (ok || error === undefined) runs.delete(check)
    else runs.set(check, run?.error === error ? { ...run, count: run.count + 1 } : { error, count: 1, from: index })
  })
  const found = [...runs].find(([, { count }]) => count >= sameErrors)
  return found && { check: found[0], ...found[1] }
}

/** The newest that a thread's log says of what its model's context can hold. A later turn can run on
 * another model, so the model is the one of the turn that said it. */
export const limitIn = (entries: ReadonlyArray<Entry>) => {
  const index = entries.findLastIndex(({ event }) => event._tag === "done" && event.limit !== undefined)
  const done = entries[index]?.event
  const start = entries.slice(0, Math.max(0, index)).findLast(({ event }) => event._tag === "start")?.event
  return done?._tag === "done" && done.limit !== undefined && start?._tag === "start" ? { model: start.model, limit: done.limit } : undefined
}

/** How much of its context a thread has used, if its agent says. `limits` has what each model can hold,
 * since Claude Code tells that only when a turn ends. */
export const contextOf = (entries: ReadonlyArray<Entry>, limits: ReadonlyMap<string, number>) => {
  const event = entries.findLast(({ event }) => event._tag === "tool" && event.used !== undefined)?.event
  const start = entries.findLast(({ event }) => event._tag === "start")?.event
  if (event?._tag !== "tool" || event.used === undefined || start?._tag !== "start") return undefined
  const limit = event.limit ?? limits.get(start.model)
  return limit === undefined ? undefined : event.used / limit
}

const newestOf = (entries: ReadonlyArray<Entry>) => {
  const last = entries.findLast(({ event }) => event._tag !== "title" && event._tag !== "goal")
  const began = entries.findLast(({ event }) => event._tag === "prompt")?.began
  return { last, at: began === undefined || last === undefined ? undefined : began + last.at * 1000 }
}

/** Everything that a commander has to know of its helper at `now`, the worst first. The helper's health
 * names only one of these. */
export const troublesIn = (
  { state, waiting, worktree }: Pick<ThreadSummary, "state" | "waiting" | "worktree">,
  entries: ReadonlyArray<Entry>, now: number, limits: ReadonlyMap<string, number> = new Map(), actions = actionsOf(entries),
): ReadonlyArray<Pulse["health"] & Pick<Notice, "word">> => {
  const circles = circlesIn(actions)
  const strayed = strayedIn(entries)
  const { last, at } = newestOf(entries)
  const running = state === "running" && worktree?.state !== "merging"
  // A command that takes long is still an action.
  const idle = running && !waiting && last?.event._tag !== "prompt" && last?.event._tag !== "begun" && actions.at(-1)?.ok !== undefined && at !== undefined && now - at >= quietAfter
  const used = running ? contextOf(entries, limits) ?? 0 : 0
  return [
    ...(circles ? [{ word: "In circles" as const, reason: `Same error ${circles.count} times` }] : []),
    ...(strayed.length ? [{ word: "Off its brief" as const, reason: "Changed " + (strayed.length === 1 ? strayed[0]! : `${strayed.length} files outside it`) }] : []),
    ...(idle ? [{ word: "Quiet" as const, reason: "No action", at }] : []),
    ...(used >= lowContext ? [{ word: "Running low" as const, reason: `${Math.round(used * 100)}% of memory used` }] : []),
  ]
}

/** The health of a thread at `now`. The first that applies wins. */
export const healthOf = (
  thread: Pick<ThreadSummary, "state" | "waiting" | "worktree" | "failure" | "ask" | "stopped"> & {
    /** The name of the thread that it asked something and that hasn't answered. */
    readonly waitsFor?: string | undefined
    /** The name of the one before it, or "" when that isn't known yet, while its turn waits in the line. */
    readonly behind?: string | undefined
    readonly aside?: ThreadSummary["aside"]
    /** Whether its work still has to pass a test. */
    readonly untested?: boolean | undefined
    /** What it said last of the work that it tested or reviewed. */
    readonly verdict?: boolean | undefined
    /** The plan that ran out, while it waits for that. */
    readonly limit?: ThreadSummary["limit"]
  },
  entries: ReadonlyArray<Entry>, now: number, limits: ReadonlyMap<string, number> = new Map(), actions = actionsOf(entries),
): Pulse["health"] => {
  const { state, waiting, worktree, failure, ask, waitsFor, stopped, behind, aside, untested, verdict, limit } = thread
  const { last, at } = newestOf(entries)
  const running = state === "running" && worktree?.state !== "merging"
  const troubles = troublesIn(thread, entries, now, limits, actions)
  const low = troubles.find(({ word }) => word === "Running low")
  const wrong = troubles.find((trouble) => trouble !== low)
  return Match.value({ state, merge: worktree?.state }).pipe(
    Match.withReturnType<Pulse["health"]>(),
    Match.when(() => aside !== undefined, () => ({ word: "Stopped", reason: "Its work was set aside", at: aside!.at })),
    Match.when(() => limit !== undefined, () => ({ word: "Waiting", reason: `For the ${planNames[limit!.provider]} plan`, limit, at })),
    Match.when(() => behind !== undefined, () => ({ word: "Waiting", reason: behind === "" ? "To start" : "For " + behind, at })),
    // Someone chose this, so it says more than how the helper was doing.
    Match.when(() => stopped !== undefined, () => ({ word: "Stopped", reason: stopped!.by === "commander" ? "By the commander" : "By you", at: stopped!.at })),
    // Its work can be in while a command still waits. The person has to see that one.
    Match.when(() => state === "done" && ask !== undefined, () => ({ word: "Waiting", reason: ask!.command === undefined ? "For an answer" : "For an approval", at })),
    Match.when({ merge: "merged" }, () => untested ? { word: "Built", reason: "Waits for the test", at } : ({ word: "Done", reason: "Merged", at })),
    // What stopped it is what someone has to see to, also when it went in circles before.
    Match.when({ state: "failed" }, () => ({ word: "Failed", reason: failure ?? "", at })),
    Match.when(() => wrong !== undefined, () => wrong!),
    Match.when({ merge: "merging" }, () => ({ word: "Waiting", reason: "For the checks", at })),
    Match.when(() => running && waiting === true, () => ({ word: "Waiting", reason: "For background commands", at })),
    Match.when(() => running && (last?.event._tag === "prompt" || last?.event._tag === "begun"), () => ({ word: "Waiting", reason: "To start", at })),
    Match.when(() => state === "done" && waitsFor !== undefined, () => ({ word: "Waiting", reason: "For " + waitsFor, at })),
    Match.when(() => low !== undefined, () => low!),
    Match.when({ state: "running" }, () => ({ word: "Steady", reason: "Last action", at: actions.at(-1)?.at ?? at })),
    Match.when({ state: "stopped" }, () => ({ word: "Stopped", reason: last?.event._tag === "failed" && last.event.reason.includes("server restarted") ? "By a server restart" : "", at })),
    Match.when({ merge: "held" }, () => ({ word: worktree?.shared ? "Not finished" : "Not merged", reason: worktree?.detail ?? "", at })),
    Match.orElse(() => ({ word: "Finished", reason: verdict === undefined ? "" : verdict ? "It passes" : "It doesn't pass", at })),
  )
}

/** How many of its newest actions a pulse has at most. */
const longest = 40
/** A pulse on screen can be two seconds old, and its oldest bars still need their words. */
const spare = 20
const barOf = ({ kind, ok, outside }: Action) => kind === "change" ? (outside ? "o" : "c") : kind === "check" && ok !== undefined ? (ok ? "p" : "f") : "r"

const changes = ["Edit", "Write", "MultiEdit", "NotebookEdit"]
/** What a tool did, or does while it runs, and to what. */
const wordsOf = ({ check, ok, step }: Action): Pick<Act, "verb" | "code"> => {
  if (step === undefined) return { code: check ?? "" }
  const { name, detail, input } = step
  const said = (did: string, does: string, tried: string, code: string) => ({ verb: ok === undefined ? does : ok ? did : tried, code })
  return Match.value(name).pipe(
    Match.when("Read", () => said("Read", "Reading", "Tried to read", detail.replace(inWorktree, ""))),
    Match.when((name) => changes.includes(name), () => {
      const [first = "a file", ...more] = [...new Set(filesIn(detail, input))]
      return said("Changed", "Changing", "Tried to change", first + (more.length ? ` and ${more.length} more` : ""))
    }),
    Match.whenOr("Grep", "Glob", "WebSearch", () => said("Searched for", "Searching for", "Tried to search for", detail)),
    Match.when("Bash", () => ({ ...(ok === undefined && { verb: "Running" }), code: shellCommand(Option.match(inputOf(input), { onNone: () => detail, onSome: ({ command }) => command })) })),
    // Its thread names the one it went to. The log has only an ID.
    Match.when("mcp__adeptus-code__send_message", () => said("Sent a message", "Sending a message", "Tried to send a message", "")),
    Match.orElse(() => ({ verb: describeStep(step).title, code: "" })),
  )
}

/** The actions that a pulse shows a bar for, each in words, and some that just left it. */
export const actsOf = (entries: ReadonlyArray<Entry>): ReadonlyArray<Act> => {
  const actions = actionsOf(entries)
  const runs = new Map<string, { readonly error: string; readonly count: number }>()
  const again = actions.map(({ check, ok, error }) => {
    if (check === undefined || ok === undefined) return 0
    const count = ok || error === undefined ? 0 : runs.get(check)?.error === error ? runs.get(check)!.count + 1 : 1
    if (count) runs.set(check, { error: error!, count })
    else runs.delete(check)
    return count
  })
  const from = Math.max(0, actions.length - longest - spare)
  return actions.slice(from).map((action, index): Act => {
    const { kind, at, ok, outside, line, turn, step } = action
    const { verb, code } = wordsOf(action)
    const lines = step === undefined ? [] : editPreviews(step).flatMap(({ lines }) => lines)
    const added = lines.filter((line) => line.startsWith("+")).length
    return {
      number: from + index, kind, turn, verb, code: code.length > 400 ? code.slice(0, 400) + "…" : code, at, ok, step: step?.id,
      ...(step?.ended !== undefined && { took: step.ended - step.at }),
      ...(lines.length && { added, removed: lines.length - added }),
      ...(line !== undefined && { error: line.slice(0, 400), times: again[from + index] }),
      ...(outside && { outside: outside.length }),
    }
  })
}

/** The pulse of a helper at `now`. */
export const pulseOf = (thread: Parameters<typeof healthOf>[0], entries: ReadonlyArray<Entry>, now: number, limits: ReadonlyMap<string, number>, told: Pulse["told"]): Pulse => {
  const actions = actionsOf(entries)
  const health = healthOf(thread, entries, now, limits, actions)
  return {
    now, bars: actions.slice(-longest).map(barOf).join(""), count: actions.length, health,
    ...(health.word === "In circles" && { circles: actions.length - circlesIn(actions)!.from }), ...(told && { told }),
  }
}
