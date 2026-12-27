import { Match, Option, Schema } from "effect"

/** The lines that an edit changed, by file. */
const Edits = Schema.optional(Schema.Array(Schema.Struct({ path: Schema.String, added: Schema.Number, removed: Schema.Number })))
/** What a list of steps shows of a call. */
export const Called = Schema.Struct({ kind: Schema.String, server: Schema.optional(Schema.String), label: Schema.String,
  /** The file it reads or changes. */
  file: Schema.optional(Schema.String),
  /** What the agent says that a command is for. */
  note: Schema.optional(Schema.String),
  edits: Edits,
})
/** What it shows of the tool's answer: how many numbered lines it has, whether more were cut off, whether the server
 * refused the call, and what an edit changed, when only the answer tells. */
export const Answered = Schema.Struct({ lines: Schema.optional(Schema.Number), more: Schema.optional(Schema.Boolean), refused: Schema.optional(Schema.Boolean), edits: Edits })

const stepFields = {
  id: Schema.String,
  name: Schema.String,
  /** Seconds since the turn started when the tool was called. */
  at: Schema.Number,
  /** Seconds since the turn started when the tool reported back, or the turn ended. */
  ended: Schema.optional(Schema.Number),
  /** `cut` when it was ended for a message that the person wanted read at once. */
  state: Schema.Literals(["running", "done", "failed", "cut"]),
}
/** A tool call as the page lists it. */
export const Step = Schema.Struct({
  ...stepFields,
  ...Called.fields,
  caption: Schema.optional(Schema.String),
  /** Missing until the tool has answered, which one that its turn's end cut short never does. */
  answered: Schema.optional(Answered),
})
export type Step = typeof Step.Type
/** A tool call with its texts. */
const Call = Schema.Struct({
  ...stepFields,
  detail: Schema.String,
  /** The call's input, as JSON. */
  input: Schema.String,
  /** What the tool answered, once it has. */
  output: Schema.optional(Schema.String),
})
export type Call = typeof Call.Type

const Fields = Schema.Record(Schema.String, Schema.Unknown)
const isFields = Schema.is(Fields)
const fields = Schema.decodeUnknownOption(Schema.fromJsonString(Fields))
const patches = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.Struct({ path: Schema.String, diff: Schema.String }))))

/** Only show edits recorded in this turn. The current working tree may already have changed. */
export const editPreviews = (step: Pick<Call, "name" | "state" | "detail" | "input" | "output">) => {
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

export const describeStep = (step: Pick<Call, "name" | "state" | "detail" | "input" | "output">) => {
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
  const line = friendly(command).replace(/\s+/g, " ")
  const detail = selected.length ? selected.join(", ") : (line.length > 120 ? line.slice(0, 119) + "…" : line) + range
  const target = tool === "send_message" && typeof input.thread === "string" ? `to ${input.thread.slice(0, 8)}` : detail
  const title = name === "Read" || name === "Bash" ? `${name === "Bash" ? "Run" : name} ${detail}`.trim()
    : target ? `${name} · ${target}` : name
  const output = step.output?.replaceAll("[non-text content]", "Attachment · details not recorded")
  const legacy = step.state === "done" && selected.length && step.output?.trim().split("\n").every(line => line === "[non-text content]")
  return { name, server, detail, title, output: legacy ? `Loaded ${selected.length} tool${selected.length === 1 ? "" : "s"} · ${detail}`
    : output?.startsWith("Loaded ") ? friendly(output) : output }
}

/** Whether the server kept the agent from doing this, rather than that it went wrong. The result says why. */
export const isRefused = ({ state, answered }: Pick<Step, "state" | "answered">) => state === "failed" && answered?.refused === true
const refusal = /Adeptus Code did not (?:change|run) this\./

const counted = (edits: ReturnType<typeof editPreviews>) => edits.map(({ path, lines }) => {
  const removed = lines.filter((line) => line.startsWith("-")).length
  return { path, added: lines.length - removed, removed }
})
const files = ["Read", "Edit", "Write", "MultiEdit", "NotebookEdit"]
export const calledOf = (call: Pick<Call, "name" | "detail" | "input">): typeof Called.Type => {
  const { name: kind, server, detail: label } = describeStep({ ...call, state: "running" })
  const edits = counted(editPreviews({ ...call, state: "done" }))
  const note = call.name === "Bash" ? Option.getOrUndefined(fields(call.input))?.description : undefined
  return { kind, ...(server !== undefined && { server }), label, ...(files.includes(call.name) && call.detail && !/^\s*[[{]/.test(call.detail) && { file: call.detail }), ...(typeof note === "string" && note && { note }), ...(edits.length > 0 && { edits }) }
}
export const answeredOf = (output: string): typeof Answered.Type => {
  const lines = output.match(/^\s*\d+\t/gm)?.length
  return {
    ...(lines && { lines, ...(output.endsWith("… cut short") && { more: true }) }), ...(refusal.test(output) && { refused: true }),
    // Also when it lists none: then the edit changed nothing, whatever its input says.
    ...(output.startsWith("[") && Option.isSome(patches(output)) && { edits: counted(editPreviews({ name: "Edit", state: "done", detail: "", input: "", output })) }),
  }
}
/** The files that a step edited. */
export const editsOf = ({ name, state, edits, answered }: Step) => name === "Edit" && state === "done" ? answered?.edits ?? edits ?? [] : []

/** What a call to a tool does, while it runs. */
export const doing = (tool: string) => Match.value(tool.replace(/^mcp__.+?__/, "")).pipe(
  Match.when("Read", () => "Reading"),
  Match.whenOr("Edit", "Write", "MultiEdit", "NotebookEdit", () => "Editing"),
  Match.when("Bash", () => "Running a command"),
  Match.whenOr("Grep", "Glob", "WebSearch", "ToolSearch", () => "Searching"),
  Match.orElse(() => "Working"),
)

/** The same in one line, with what it works on, or a command in the agent's own words. */
export const doingNow = ({ name, label, file, note }: Pick<Step, "name" | "label" | "file" | "note">) => {
  const verb = doing(name)
  return verb === "Running a command" ? note ?? `Running ${label}`
    // Codex names the files of an edit only in its input.
    : file ? `${verb} ${file.split("/").at(-1)}` : verb
}

/** A turn's steps in one sentence, in the order they first happened: "Read 2 files, ran 1 command". */
export const stepsSentence = (steps: ReadonlyArray<Step>) => {
  const kinds = new Map<string, Set<string>>()
  // What the server refused didn't happen, so it isn't among what was done.
  const refused = steps.filter(isRefused)
  for (const step of steps) {
    // What was cut short has a line of its own.
    if (refused.includes(step) || step.state === "cut") continue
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
    const files = kind === "edited" ? editsOf(step).map(({ path }) => path) : []
    const things = files.length ? files : [kind === "read" || kind === "edited" ? step.file ?? step.id : step.id]
    const seen = kinds.get(kind) ?? new Set()
    for (const thing of things) seen.add(thing)
    kinds.set(kind, seen)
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
  const failed = steps.filter(({ state, answered }) => state === "failed" && answered !== undefined).length - refused.length
  const sentence = steps.length > 0 && kinds.size + refused.length === 0 ? count(steps.length, "step") + " cut short" : [...words, ...(failed ? [`${failed} failed`] : []),
    ...(refused.length ? [count(refused.length, refused.every(({ name }) => doing(name) === "Editing") ? "edit" : "step") + " refused"] : [])].join(", ")
  return sentence.slice(0, 1).toUpperCase() + sentence.slice(1)
}
