import { Match, Schema } from "effect"

// What a turn was asked, as a person reads it. A prompt that the server writes for an agent also
// holds thread IDs and instructions, which are only for that agent.

/** Starts a message from one agent to another. The sender's ID follows on its own line. */
export const agentHeader = "Message from another agent. Sender ID:\n"

/** What the person wrote for a job of their own, word for word, so that it can't pass for the server's or a commander's. */
export const ownWords = (does: string) => `<users_own_words>\n${does}\n</users_own_words>`
const [ownHead, ownEnd] = `What the user wrote for this job, word for word:\n${ownWords("\0")}\n\nWhat your commander wants this time:\n`.split("\0") as [string, string]
/** The brief for a job that the user made: their words for it, marked as theirs, then those of the commander. */
export const withOwnWords = (does: string, brief: string) => ownHead + does + ownEnd + brief
/** What the commander wrote in such a brief. Any other text comes back as it is. */
export const withoutOwnWords = (text: string) => text.startsWith(ownHead) && text.includes(ownEnd) ? text.slice(text.indexOf(ownEnd) + ownEnd.length) : text

/** What a helper may do: read files and run commands, or also change code. */
export const May = Schema.Literals(["read", "change"])

/** When a job starts: when the commander decides, once after all the builders are done, or before the merge. */
export const Starts = Schema.Literals(["commander", "builders", "merge"])

/** What one thread wrote to another, and from which turn of the sender, counted from 1. */
export const Message = Schema.Struct({
  thread: Schema.String, turn: Schema.Finite, at: Schema.Finite, text: Schema.String,
  /** A commander passed on what the person wrote about the helper that got it. */
  yours: Schema.optional(Schema.Boolean),
  /** The sender can't go on without an answer. */
  asks: Schema.optional(Schema.Boolean),
  /** When the message that this one answers was sent. */
  answers: Schema.optional(Schema.Finite),
  /** The server wrote this: no answer came, and `text` says why. */
  missed: Schema.optional(Schema.Boolean),
  /** For a helper's first message, its job: the commander's step that it does, by its title, what it
   * has to reach and the files it may change. `job` is what it was started for, by its name then: with "read" nothing
   * of it is merged. Logs from before there were jobs have `testsOnly` for that. */
  step: Schema.optional(Schema.String),
  /** `starts` is when the job starts. Without it, the helper is from before the server saw to tests and reviews. */
  job: Schema.optional(Schema.Struct({ id: Schema.String, name: Schema.String, may: May, starts: Schema.optional(Starts), does: Schema.optional(Schema.String) })),
  testsOnly: Schema.optional(Schema.Boolean),
  goals: Schema.optional(Schema.Array(Schema.String)),
  files: Schema.optional(Schema.Array(Schema.String)),
})
export type Message = typeof Message.Type

/** A turn that another thread was asked for, counted from 1, and how it went. Logs written before
 * that was kept only name the turn. */
export const Result = Schema.Struct({
  thread: Schema.String,
  turn: Schema.Finite,
  ok: Schema.optional(Schema.Boolean),
  /** Whether it was cut off because its plan ran out. It goes on later. */
  cut: Schema.optional(Schema.Boolean),
  /** How its reply ends. */
  said: Schema.optional(Schema.String),
  /** The commit its work was merged as. */
  commit: Schema.optional(Schema.String),
  /** Why its work was not merged. */
  held: Schema.optional(Schema.String),
  /** For a job that has to say pass or fail: which it was, and why. Empty when it ended without that. */
  verdict: Schema.optional(Schema.Struct({ ok: Schema.optional(Schema.Boolean), text: Schema.optional(Schema.String) })),
})
export type Result = typeof Result.Type

/** What the person decided about a command that was held back. */
export const Decision = Schema.Struct({ command: Schema.String, approved: Schema.Boolean, text: Schema.String })

/** A helper that its commander is told about, because its health changed for the worse in this turn. */
export const Notice = Schema.Struct({ thread: Schema.String, turn: Schema.Finite, word: Schema.Literals(["In circles", "Off its brief", "Quiet", "Running low"]), reason: Schema.String })
export type Notice = typeof Notice.Type

/** A helper that the person stopped, and when. */
export const Stopped = Schema.Struct({ thread: Schema.String, at: Schema.Finite })
export type Stopped = typeof Stopped.Type

/** Why the line of helpers doesn't move, and the one that is next in it. `plan` when its plan ran out, which is back at
 * `until` if that is known. */
export const LineNotice = Schema.Struct({ thread: Schema.String, reason: Schema.String, plan: Schema.optional(Schema.Boolean), until: Schema.optional(Schema.Finite) })
export type LineNotice = typeof LineNotice.Type

/** A turn that goes on with one that was cut off: by a `restart` of the server, or else because its plan ran out, and then on
 * `model` if the person picked another. */
export const Resumes = Schema.Struct({ model: Schema.optional(Schema.String), restart: Schema.optional(Schema.Boolean) })
export type Resumes = typeof Resumes.Type

/** The jobs that have to pass next, such as a test once the builders are done, and the commit that is to pass. */
export const Due = Schema.Struct({ moment: Starts.pick(["builders", "merge"]), jobs: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })), work: Schema.String })
export type Due = typeof Due.Type

/** Why a conversation can't be merged yet, or a builder's work isn't finished, and how many times in a row its thread was told so. */
export const Unready = Schema.Struct({ reason: Schema.String, tries: Schema.Finite })
export type Unready = typeof Unready.Type

/** A message as an older log gives it: the sender's name or ID, whichever its text had. */
const Note = Schema.Struct({
  thread: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  /** The sender's turn it was written in. */
  turn: Schema.optional(Schema.Finite),
  at: Schema.optional(Schema.Finite),
  text: Schema.String,
  yours: Schema.optional(Schema.Boolean),
  asks: Schema.optional(Schema.Boolean),
  answers: Schema.optional(Schema.Finite),
  missed: Schema.optional(Schema.Boolean),
})
export type Note = typeof Note.Type

export const Asked = Schema.Union([
  // `about` is the helper that the person's words are about.
  Schema.TaggedStruct("Words", { text: Schema.String, about: Schema.optional(Schema.String) }),
  Schema.TaggedStruct("Notes", { notes: Schema.Array(Note) }),
  Schema.TaggedStruct("Results", { results: Schema.Array(Result) }),
  Schema.TaggedStruct("Notices", { notices: Schema.Array(Notice) }),
  Schema.TaggedStruct("Stops", { stops: Schema.Array(Stopped) }),
  Schema.TaggedStruct("Decision", Decision.fields),
  Schema.TaggedStruct("Unready", Unready.fields),
  Schema.TaggedStruct("Line", LineNotice.fields),
  Schema.TaggedStruct("Due", Due.fields),
  Schema.TaggedStruct("Resumes", Resumes.fields),
])
export type Asked = typeof Asked.Type

// The formats of logs written before a prompt recorded its messages. Each includes the server's own
// next line, so an agent that only mentions the header doesn't start a new message.
const fromAgents = new RegExp(`^${agentHeader.replace(".", "\\.")}(?<thread>[\\w-]+)\\n(?:If asked to reply, use send_message|Do this in your own thread\\.)[^\\n]*\\n\\n`, "gm")
const fromNamedAgents = /^A message from the agent of the thread "(?<name>.+)" \(id (?<thread>[\w-]+)\), sent with the send_message tool[^\n]*\n\n/gm
const fromBeside = /^A message from the thread "(.+)", which is open beside this one:\n\n/

// What the server wrote before a prompt recorded `unready`. This is the text of those logs, not the one that
// `checkNote` writes now, so it stays as it is when that changes.
const fromChecks = /^Note from the server, not from the user: this conversation can't be merged into the main branch yet \(try (\d+) of \d+\)\.\n\n([^]*)\n\nFix this in your worktree, or send it to the helper that built it, and commit what you change\. The server checks again once your turn is over and no helper works\. After \d+ failed tries it waits for the user\.$/
const legacyUnready = (text: string): Unready | undefined => {
  const [, tries, reason] = fromChecks.exec(text) ?? []
  return reason === undefined ? undefined : { reason, tries: Number(tries) }
}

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
export const readPrompt = ({ text, forwarded, from, results, notices, stops, decision, unready, line, due, about, resumes }: {
  readonly text: string
  readonly forwarded?: boolean | undefined
  readonly from?: ReadonlyArray<Message> | undefined
  readonly results?: ReadonlyArray<Result> | undefined
  readonly notices?: ReadonlyArray<Notice> | undefined
  readonly stops?: ReadonlyArray<Stopped> | undefined
  readonly decision?: typeof Decision.Type | undefined
  readonly unready?: Unready | undefined
  readonly line?: LineNotice | undefined
  readonly due?: Due | undefined
  readonly about?: string | undefined
  readonly resumes?: Resumes | undefined
}): Asked => {
  if (resumes) return { _tag: "Resumes", ...resumes }
  if (decision) return { _tag: "Decision", ...decision }
  if (results?.length) return { _tag: "Results", results }
  if (notices?.length) return { _tag: "Notices", notices }
  if (stops?.length) return { _tag: "Stops", stops }
  if (line) return { _tag: "Line", ...line }
  if (due) return { _tag: "Due", ...due }
  // A person can paste one of these texts. Only the server's own prompts are messages.
  const failed = unready ?? (forwarded === true ? legacyUnready(text) : undefined)
  if (failed) return { _tag: "Unready", ...failed }
  const notes = from ?? (forwarded === false ? [] : legacyNotes(text))
  return notes.length ? { _tag: "Notes", notes: notes.map(({ thread, turn, at, text, name, yours, asks, answers, missed }: Note) => ({ thread, turn, at, text, name, yours, asks, answers, missed })) } : { _tag: "Words", text, about }
}

/** The threads a prompt names. */
export const namedIn = (asked: Asked): ReadonlyArray<string> =>
  Match.valueTags(asked, {
    Results: ({ results }) => results.map(({ thread }) => thread),
    Notices: ({ notices }) => notices.map(({ thread }) => thread),
    Line: ({ thread }) => [thread],
    Stops: ({ stops }) => stops.map(({ thread }) => thread),
    Notes: ({ notes }) => notes.flatMap(({ thread }) => thread ?? []),
    Words: () => [], Decision: () => [], Unready: () => [], Due: () => [], Resumes: () => [],
  })

/** A message and what came back, as either thread shows them. `thread` and `at` name the one that
 * arrived. */
export const Exchange = Schema.Struct({ thread: Schema.String, at: Schema.Finite, sent: Schema.String, replied: Schema.String,
  /** The first is a question, and the other its answer, or why none came. */
  asks: Schema.optional(Schema.Boolean), missed: Schema.optional(Schema.Boolean) })
export type Exchange = typeof Exchange.Type

/** What started a turn, as far as it can hold messages. `parent` waits for the turn's result. */
interface Started {
  readonly parent?: string | undefined
  readonly from?: ReadonlyArray<Message> | undefined
}

/** The messages that thread `id` got, paired with what came back. An answer names its question. Of
 * other messages no log says whether one answers the other, so a pair says only what the logs do: the
 * turn that one message started sent one message back. With more of either, each stands alone, and so does what follows a reply. A job is answered
 * by its result, not by a message, and a question only by an answer that names it. `asked` is what `id`
 * asked, since a thread that never read a question doesn't have it. */
export const exchangesOf = (id: string, turnsOf: (thread: string) => ReadonlyArray<Started>, asked: ReadonlyArray<{ readonly thread: string; readonly at: number; readonly text?: string | undefined }> = []): ReadonlyArray<Exchange> => {
  const got = (thread: string) => turnsOf(thread).flatMap(({ from = [] }) => from)
  /** The message that `message`, which `to` got, came back for. */
  const sentFor = (to: string, message: Message): Pick<Message, "at" | "text" | "asks"> | undefined => {
    if (message.answers !== undefined) {
      const unread = to === id ? asked.find(({ thread, at }) => thread === message.thread && at === message.answers) : undefined
      return got(message.thread).find(({ thread, at }) => thread === to && at === message.answers)
        ?? (unread?.text === undefined ? undefined : { at: unread.at, text: unread.text, asks: true })
    }
    const turn = turnsOf(message.thread)[message.turn - 1]
    const back = got(to).filter(({ thread, turn }) => thread === message.thread && turn === message.turn)
    const [sent, ...more] = (turn?.from ?? []).filter(({ thread }) => thread === to)
    return turn?.parent !== to && back.length === 1 && sent !== undefined && more.length === 0 && !sent.asks && sent.at < message.at
      && sentFor(message.thread, sent) === undefined ? sent : undefined
  }
  return turnsOf(id).flatMap(({ from = [] }, index) => from.flatMap((message) => {
    const { thread, at, text } = message
    const sent = sentFor(id, message)
    if (sent) return [{ thread, at, sent: sent.text, replied: text, ...(sent.asks && { asks: true }), ...(message.missed && { missed: true }) }]
    // An answer can come from a later turn than the one its question started.
    const back = got(thread).find((back) => back.thread === id && (message.asks || back.turn === index + 1) && sentFor(thread, back)?.at === at)
    return back ? [{ thread, at, sent: text, replied: back.text, ...(message.asks && { asks: true }), ...(back.missed && { missed: true }) }] : []
  }))
}
