import { Schema } from "effect"

// What a turn was asked, as a person reads it. A prompt that the server writes for an agent also
// holds thread IDs and instructions, which are only for that agent.

/** Starts a message from one agent to another. The sender's ID follows on its own line. */
export const agentHeader = "Message from another agent. Sender ID:\n"

/** What one thread wrote to another, and from which turn of the sender, counted from 1. */
export const Message = Schema.Struct({ thread: Schema.String, turn: Schema.Number, at: Schema.Number, text: Schema.String })
export type Message = typeof Message.Type

/** A turn that another thread was asked for, counted from 1, and how it went. Logs written before
 * that was kept only name the turn. */
export const Result = Schema.Struct({
  thread: Schema.String,
  turn: Schema.Number,
  ok: Schema.optional(Schema.Boolean),
  /** How its reply ends. */
  said: Schema.optional(Schema.String),
  /** The commit its work was merged as. */
  commit: Schema.optional(Schema.String),
  /** Why its work was not merged. */
  held: Schema.optional(Schema.String),
})
export type Result = typeof Result.Type

/** What the person decided about a command that was held back. */
export const Decision = Schema.Struct({ command: Schema.String, approved: Schema.Boolean, text: Schema.String })

/** A message as an older log gives it: the sender's name or ID, whichever its text had. */
const Note = Schema.Struct({
  thread: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  /** The sender's turn it was written in. */
  turn: Schema.optional(Schema.Number),
  at: Schema.optional(Schema.Number),
  text: Schema.String,
})
export type Note = typeof Note.Type

export const Asked = Schema.Union([
  Schema.TaggedStruct("Words", { text: Schema.String }),
  Schema.TaggedStruct("Notes", { notes: Schema.Array(Note) }),
  Schema.TaggedStruct("Results", { results: Schema.Array(Result) }),
  Schema.TaggedStruct("Decision", Decision.fields),
])
export type Asked = typeof Asked.Type

// The formats of logs written before a prompt recorded its messages. Each includes the server's own
// next line, so an agent that only mentions the header doesn't start a new message.
const fromAgents = new RegExp(`^${agentHeader.replace(".", "\\.")}(?<thread>[\\w-]+)\\n(?:If asked to reply, use send_message|Do this in your own thread\\.)[^\\n]*\\n\\n`, "gm")
const fromNamedAgents = /^A message from the agent of the thread "(?<name>.+)" \(id (?<thread>[\w-]+)\), sent with the send_message tool[^\n]*\n\n/gm
const fromBeside = /^A message from the thread "(.+)", which is open beside this one:\n\n/

const legacyNotes = (text: string): ReadonlyArray<Note> => {
  for (const header of [fromAgents, fromNamedAgents]) {
    // Messages that waited for a busy thread went out as one prompt, each with its header.
    const heads = [...text.matchAll(header)]
    if (heads[0]?.index === 0)
      return heads.map((head, i) => ({ ...head.groups, text: text.slice(head.index + head[0].length, heads[i + 1]?.index).trim() }))
  }
  const [beside, title] = fromBeside.exec(text) ?? []
  return beside === undefined ? [] : [{ name: title!, text: text.slice(beside.length) }]
}

/** Reads a prompt from a thread's log. */
export const readPrompt = ({ text, forwarded, from, results, decision }: {
  readonly text: string
  readonly forwarded?: boolean | undefined
  readonly from?: ReadonlyArray<Message> | undefined
  readonly results?: ReadonlyArray<Result> | undefined
  readonly decision?: typeof Decision.Type | undefined
}): Asked => {
  if (decision) return { _tag: "Decision", ...decision }
  if (results?.length) return { _tag: "Results", results }
  // A person can paste one of these headers. Only the server's own prompts are messages.
  const notes = from ?? (forwarded === false ? [] : legacyNotes(text))
  return notes.length ? { _tag: "Notes", notes: notes.map(({ thread, turn, at, text, name }: Note) => ({ thread, turn, at, text, name })) } : { _tag: "Words", text }
}

/** The threads a prompt names. */
export const namedIn = (asked: Asked): ReadonlyArray<string> =>
  asked._tag === "Results" ? asked.results.map(({ thread }) => thread)
    : asked._tag === "Notes" ? asked.notes.flatMap(({ thread }) => thread ?? []) : []

/** A question and its answer, as either thread shows them. `thread` and `at` name the message that
 * arrived, which is one of the two. */
export const Exchange = Schema.Struct({ thread: Schema.String, at: Schema.Number, asked: Schema.String, answered: Schema.String })
export type Exchange = typeof Exchange.Type

/** What started a turn, as far as it can hold messages. `parent` waits for the turn's result. */
interface Started {
  readonly parent?: string | undefined
  readonly from?: ReadonlyArray<Message> | undefined
}

/** The questions and answers among the messages that thread `id` got. No log says what a message
 * answers, so only a clear case is a pair: one message with a question mark, and the first one that
 * the turn it started sent back, unless that ends with a question itself. The rest stand alone. A
 * job is answered by its result, not by a message. */
export const exchangesOf = (id: string, turnsOf: (thread: string) => ReadonlyArray<Started>): ReadonlyArray<Exchange> => {
  const got = (thread: string) => turnsOf(thread).flatMap(({ from = [] }) => from)
  /** The question that `message`, which `to` got, answers. */
  const questionOf = (to: string, message: Message): Message | undefined => {
    const turn = turnsOf(message.thread)[message.turn - 1]
    const first = got(to).find((other) => other.thread === message.thread && other.turn === message.turn)
    if (turn === undefined || turn.parent === to || first?.at !== message.at || /[?？]\s*$/.test(message.text)) return undefined
    const [asked, ...more] = (turn.from ?? []).filter((asked) => asked.thread === to && asked.at < message.at && questionOf(message.thread, asked) === undefined)
    return asked !== undefined && more.length === 0 && /[?？]/.test(asked.text) ? asked : undefined
  }
  const answerTo = (message: Message, turn: number) =>
    got(message.thread).find((back) => back.thread === id && back.turn === turn && questionOf(message.thread, back)?.at === message.at)
  return turnsOf(id).flatMap(({ from = [] }, index) => from.flatMap((message) => {
    const { thread, at, text } = message
    const question = questionOf(id, message)
    const answer = question === undefined ? answerTo(message, index + 1) : undefined
    return question ? [{ thread, at, asked: question.text, answered: text }] : answer ? [{ thread, at, asked: text, answered: answer.text }] : []
  }))
}
