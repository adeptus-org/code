import { Match, Option, Schema } from "effect"
import { checkCommands, lowContext, quietAfter, sameErrors } from "./health.settings"
import { shellCommand } from "./step"
import type { Pulse, ThreadSummary } from "./threads"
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
  /** The checks it ran. */
  readonly check?: string
  /** The first error of a check that failed, without what changes from one run to the next. */
  readonly error?: string | undefined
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

/** An error without its colors, place and time, so that the same one reads the same twice. */
export const comparable = (line: string) =>
  line.replace(/\u001b\[[\d;]*m/g, "").replace(/\(\d+,\d+\)|:\d+(?::\d+)?/g, "").replace(/\b[\d.]+ ?m?s\b/g, "").replace(/\s+/g, " ").trim()

const kindOf = (tool: string): Action["kind"] => Match.value(tool.replace(/^mcp__.+?__/, "")).pipe(
  Match.whenOr("Read", "Grep", "Glob", "WebFetch", "WebSearch", "ToolSearch", () => "read" as const),
  Match.whenOr("Edit", "Write", "MultiEdit", "NotebookEdit", () => "change" as const),
  Match.orElse(() => "other" as const),
)

/** Everything a thread did, oldest first. The checks that kept its work from being merged count too,
 * though the server ran them. */
export const actionsOf = (entries: ReadonlyArray<Entry>): ReadonlyArray<Action> => {
  const actions: Array<Action> = []
  const open = new Map<string, number>()
  let began: number | undefined
  for (const { at, began: start, event } of entries) {
    const time = began === undefined ? undefined : began + at * 1000
    Match.value(event).pipe(
      Match.tag("prompt", () => {
        began = start
        open.clear()
      }),
      Match.tag("tool", ({ id, name, detail, input }) => {
        const check = name !== "Bash" ? undefined : checkIn(Option.match(inputOf(input), { onNone: () => detail, onSome: ({ command }) => command }))
        open.set(id, actions.length)
        actions.push({ kind: check === undefined ? kindOf(name) : "check", at: time, ok: undefined, ...(check !== undefined && { check }) })
      }),
      Match.tag("tool-done", ({ id, ok, output }) => {
        const index = open.get(id)
        if (index === undefined) return
        const action = actions[index]!
        const error = action.kind === "check" && !ok ? output.split("\n").find(namesError) : undefined
        actions[index] = { ...action, ok, ...(error !== undefined && { error: comparable(error) }) }
        open.delete(id)
      }),
      // A tool that still ran when its turn ended was cut short.
      Match.tag("done", "failed", () => {
        for (const index of open.values()) actions[index] = { ...actions[index]!, kind: "other", ok: false }
        open.clear()
      }),
      Match.tag("landed", ({ checks = [] }) => {
        for (const { command, ok, error } of checks) actions.push({ kind: "check", at: time, ok, check: command, error: error === undefined ? undefined : comparable(error) })
      }),
      Match.orElse(() => undefined),
    )
  }
  return actions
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
  return [...runs.values()].find(({ count }) => count >= sameErrors)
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

/** The health of a thread at `now`. The first that applies wins. */
export const healthOf = (
  { state, waiting, worktree, failure, ask }: Pick<ThreadSummary, "state" | "waiting" | "worktree" | "failure" | "ask">,
  entries: ReadonlyArray<Entry>, now: number, limits: ReadonlyMap<string, number> = new Map(), actions = actionsOf(entries),
): Pulse["health"] => {
  const circles = circlesIn(actions)
  const last = entries.findLast(({ event }) => event._tag !== "title")
  const began = entries.findLast(({ event }) => event._tag === "prompt")?.began
  const at = began === undefined || last === undefined ? undefined : began + last.at * 1000
  const running = state === "running" && worktree?.state !== "merging"
  // A command that takes long is still an action.
  const idle = running && !waiting && last?.event._tag !== "prompt" && actions.at(-1)?.ok !== undefined && at !== undefined && now - at >= quietAfter
  const used = running ? contextOf(entries, limits) ?? 0 : 0
  return Match.value({ state, merge: worktree?.state }).pipe(
    Match.withReturnType<Pulse["health"]>(),
    // Its work can be in while a command still waits. The person has to see that one.
    Match.when(() => state === "done" && ask !== undefined, () => ({ word: "Waiting", reason: ask!.command === undefined ? "For an answer" : "For an approval", at })),
    Match.when({ merge: "merged" }, () => ({ word: "Done", reason: "Merged", at })),
    // What stopped it is what someone has to see to, also when it went in circles before.
    Match.when({ state: "failed" }, () => ({ word: "Failed", reason: failure ?? "", at })),
    Match.when(() => circles !== undefined, () => ({ word: "In circles", reason: `Same error ${circles!.count} times` })),
    Match.when(() => idle, () => ({ word: "Quiet", reason: "No action", at })),
    Match.when({ merge: "merging" }, () => ({ word: "Waiting", reason: "For the checks", at })),
    Match.when(() => running && waiting === true, () => ({ word: "Waiting", reason: "For background commands", at })),
    Match.when(() => running && last?.event._tag === "prompt", () => ({ word: "Waiting", reason: "To start", at })),
    Match.when(() => used >= lowContext, () => ({ word: "Running low", reason: `${Math.round(used * 100)}% of memory used` })),
    Match.when({ state: "running" }, () => ({ word: "Steady", reason: "Last action", at: actions.at(-1)?.at ?? at })),
    Match.when({ state: "stopped" }, () => ({ word: "Stopped", reason: "", at })),
    Match.when({ merge: "held" }, () => ({ word: "Not merged", reason: worktree?.detail ?? "", at })),
    Match.orElse(() => ({ word: "Finished", reason: "", at })),
  )
}

/** How many of its newest actions a pulse has at most. */
const longest = 40
const barOf = ({ kind, ok }: Action) => kind === "change" ? "c" : kind === "check" && ok !== undefined ? (ok ? "p" : "f") : "r"

/** The pulse of a helper at `now`. */
export const pulseOf = (thread: Parameters<typeof healthOf>[0], entries: ReadonlyArray<Entry>, now: number, limits: ReadonlyMap<string, number>, told: Pulse["told"]): Pulse => {
  const actions = actionsOf(entries)
  const health = healthOf(thread, entries, now, limits, actions)
  return {
    now, bars: actions.slice(-longest).map(barOf).join(""), count: actions.length, health,
    ...(health.word === "In circles" && { circles: actions.length - circlesIn(actions)!.from }), ...(told && { told }),
  }
}
