import { Option, Schema } from "effect"
import type { Step } from "./turn"

const fields = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)))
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

export const describeStep = (step: Step) => {
  const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(step.name) ?? []
  const name = tool ? readable(tool) : step.name === "ToolSearch" ? "Load tools" : step.name
  const input = Option.getOrElse(fields(step.input), (): Record<string, unknown> => ({}))
  const raw = /^\s*[[{]/.test(step.detail) ? "" : step.detail
  const subject = raw || [input.description, input.text, input.query, input.path, input.command, input.url, input.pattern, input.file_path]
    .find((s): s is string => typeof s === "string") || ""
  const offset = typeof input.offset === "number" ? Math.max(1, input.offset) : 1
  const range = name !== "Read" ? "" : typeof input.limit === "number"
    ? ` · lines ${offset}–${offset + input.limit - 1}` : offset > 1 ? ` · from line ${offset}` : ""
  const selected = step.name === "ToolSearch" && subject.startsWith("select:")
    ? subject.slice(7).split(",").map(s => readable(s.trim().split("__").at(-1)!)).filter(Boolean) : []
  const command = name === "Bash" ? subject.replace(/^\/(?:usr\/)?bin\/(?:ba|z)?sh -lc (['"])(.*)\1$/s, "$2") : subject
  const detail = selected.length ? selected.join(", ") : friendly(command).replace(/\s+/g, " ").slice(0, 120) + range
  const target = tool === "send_message" && typeof input.thread === "string" ? `to ${input.thread.slice(0, 8)}` : detail
  const title = name === "Read" || name === "Bash" ? `${name === "Bash" ? "Run" : name} ${detail}`.trim()
    : target ? `${name} · ${target}` : name
  const output = step.output?.replaceAll("[non-text content]", "Attachment · details not recorded")
  const legacy = step.state === "done" && selected.length && step.output?.trim().split("\n").every(line => line === "[non-text content]")
  return { name, server, detail, title, output: legacy ? `Loaded ${selected.length} tool${selected.length === 1 ? "" : "s"} · ${detail}`
    : output?.startsWith("Loaded ") ? friendly(output) : output }
}
