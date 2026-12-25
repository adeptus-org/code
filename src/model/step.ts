import { Match, Option, Schema } from "effect"
import type { Step } from "./turn"

const Fields = Schema.Record(Schema.String, Schema.Unknown)
const isFields = Schema.is(Fields)
const fields = Schema.decodeUnknownOption(Schema.fromJsonString(Fields))
const patches = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.Struct({ path: Schema.String, diff: Schema.String }))))

/** Only show edits recorded in this turn. The current working tree may already have changed. */
export const editPreviews = (step: Step) => {
  if (step.name !== "Edit" || step.state !== "done") return []
  const input = Option.getOrUndefined(fields(step.input))
  if (typeof input?.old_string === "string" && typeof input.new_string === "string" && typeof input.file_path === "string") {
    const lines = (text: string, sign: string) => text ? text.replace(/\n$/, "").split("\n").map(line => sign + line) : []
    return [{ path: step.detail || input.file_path, lines: [...lines(input.old_string, "-"), ...lines(input.new_string, "+")] }]
  }
  return Option.getOrElse(patches(step.output ?? step.input), () => []).map(({ path, diff }) => ({
    path, lines: diff.split("\n").filter(line => /^[+-]/.test(line) && !/^(---|\+\+\+) /.test(line)),
  })).filter(({ lines }) => lines.length > 0)
}

const readable = (name: string) => name.replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ").toLowerCase().replace(/^./, c => c.toUpperCase())
const friendly = (text: string) => text.replace(/mcp__([\w-]+?)__([\w-]+)/g, (_, server, name) => `${readable(name)} (${server})`)

/** A command without the shell that Codex runs it in. */
export const shellCommand = (command: string) => command.replace(/^\/(?:usr\/)?bin\/(?:ba|z)?sh -lc (['"])(.*)\1$/s, "$2")

export const describeStep = (step: Step) => {
  const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(step.name) ?? []
  const given = Option.getOrElse(fields(step.input), (): Record<string, unknown> => ({}))
  // Codex reaches all of the DevTools through one tool, so what it called there says more.
  const inner = step.name === "mcp__adeptus-code__devtools" ? typeof given.tool === "string" ? given.tool : "list_tools" : undefined
  const input = inner === undefined ? given : isFields(given.arguments) ? given.arguments : {}
  const name = tool ? readable(inner ?? tool) : step.name === "ToolSearch" ? "Load tools" : step.name
  const raw = /^\s*[[{]/.test(step.detail) ? "" : step.detail
  const subject = raw || [input.description, input.text, input.query, input.path, input.command, input.url, input.href, input.pattern, input.file_path]
    .find((s): s is string => typeof s === "string") || ""
  const offset = typeof input.offset === "number" ? Math.max(1, input.offset) : 1
  const range = name !== "Read" ? "" : typeof input.limit === "number"
    ? ` · lines ${offset}–${offset + input.limit - 1}` : offset > 1 ? ` · from line ${offset}` : ""
  const selected = step.name === "ToolSearch" && subject.startsWith("select:")
    ? subject.slice(7).split(",").map(s => readable(s.trim().split("__").at(-1)!)).filter(Boolean) : []
  const command = name === "Bash" ? shellCommand(subject) : subject
  const detail = selected.length ? selected.join(", ") : friendly(command).replace(/\s+/g, " ").slice(0, 120) + range
  const target = tool === "send_message" && typeof input.thread === "string" ? `to ${input.thread.slice(0, 8)}` : detail
  const title = name === "Read" || name === "Bash" ? `${name === "Bash" ? "Run" : name} ${detail}`.trim()
    : target ? `${name} · ${target}` : name
  const output = step.output?.replaceAll("[non-text content]", "Attachment · details not recorded")
  const legacy = step.state === "done" && selected.length && step.output?.trim().split("\n").every(line => line === "[non-text content]")
  return { name, server, detail, title, output: legacy ? `Loaded ${selected.length} tool${selected.length === 1 ? "" : "s"} · ${detail}`
    : output?.startsWith("Loaded ") ? friendly(output) : output }
}

/** Whether the server kept the agent from doing this, rather than that it went wrong. The result says why. */
export const isRefused = ({ state, output }: Pick<Step, "state" | "output">) => state === "failed" && /Adeptus Code did not (?:change|run) this\./.test(output ?? "")

/** What a call to a tool does, while it runs. */
export const doing = (tool: string) => Match.value(tool.replace(/^mcp__.+?__/, "")).pipe(
  Match.when("Read", () => "Reading"),
  Match.whenOr("Edit", "Write", "MultiEdit", "NotebookEdit", () => "Editing"),
  Match.when("Bash", () => "Running a command"),
  Match.whenOr("Grep", "Glob", "WebSearch", "ToolSearch", () => "Searching"),
  Match.orElse(() => "Working"),
)

/** The same in one line, with what it works on, or a command in the agent's own words. */
export const doingNow = ({ name, detail, input }: Pick<Step, "name" | "detail" | "input">) => {
  const description = Option.getOrUndefined(fields(input))?.description
  const verb = doing(name)
  return verb === "Running a command" ? (typeof description === "string" && description) || `Running ${detail}`
    // Codex names the files of an edit only in its input.
    : (verb === "Reading" || verb === "Editing") && detail && !/^\s*[[{]/.test(detail) ? `${verb} ${detail.split("/").at(-1)}` : verb
}

/** A turn's steps in one sentence, in the order they first happened: "Read 2 files, ran 1 command". */
export const stepsSentence = (steps: ReadonlyArray<Step>) => {
  const kinds = new Map<string, Set<string>>()
  // What the server refused didn't happen, so it isn't among what was done.
  const refused = steps.filter(isRefused)
  for (const step of steps) {
    if (refused.includes(step)) continue
    const tool = step.name.replace(/^mcp__.+?__/, "")
    const kind = Match.value(tool).pipe(
      Match.when("Read", () => "read"),
      Match.whenOr("Edit", "Write", "MultiEdit", "NotebookEdit", () => "edited"),
      Match.whenOr("Bash", "BashOutput", "KillShell", () => "ran"),
      Match.whenOr("Grep", "Glob", "WebSearch", "ToolSearch", () => "searched"),
      Match.when("send_message", () => "sent"),
      Match.when("create_thread", () => "started"),
      Match.orElse(() => "used"),
    )
    // A file read twice is one file. Every other call counts for itself.
    const files = kind === "edited" ? editPreviews(step).map(({ path }) => path) : []
    const things = files.length ? files : [kind === "read" || kind === "edited" ? step.detail || step.id : step.id]
    kinds.set(kind, new Set([...(kinds.get(kind) ?? []), ...things]))
  }
  const count = (of: number, one: string) => `${of} ${of === 1 ? one : one + "s"}`
  const readsFiles = [...kinds.keys()].indexOf("read") < [...kinds.keys()].indexOf("edited") && kinds.has("read")
  const words = [...kinds].map(([kind, { size }]) => Match.value(kind).pipe(
    Match.when("read", () => "read " + count(size, "file")),
    Match.when("edited", () => "edited " + (readsFiles ? size : count(size, "file"))),
    Match.when("ran", () => "ran " + count(size, "command")),
    Match.when("searched", () => "searched"),
    Match.when("sent", () => "sent " + count(size, "message")),
    Match.when("started", () => "started " + count(size, "helper")),
    Match.orElse(() => "used " + count(size, "other tool")),
  ))
  // One that the end of the turn cut short didn't fail itself.
  const failed = steps.filter(({ state, output }) => state === "failed" && output !== undefined).length - refused.length
  const sentence = [...words, ...(failed ? [`${failed} failed`] : []),
    ...(refused.length ? [count(refused.length, refused.every(({ name }) => doing(name) === "Editing") ? "edit" : "step") + " refused"] : [])].join(", ")
  return sentence.slice(0, 1).toUpperCase() + sentence.slice(1)
}
