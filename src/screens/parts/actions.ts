import { Schema } from "effect"
import { FormAction } from "@adeptus/core"
import { Choice, When } from "../../model/turn"
import { CommitRefused, Effort, Jobs, Model, NothingToCommit, Provider } from "../../model/threads"

/** A prompt and how to run it: the composer's mode and model. */
const TurnInput = Schema.Struct({ prompt: Schema.Trim.check(Schema.isNonEmpty({ message: "Write a prompt." })), ...Choice })

/** Starts a turn on the server. The prompt travels in the POST body, never in a URL, and the
 * framework refuses submissions from other sites. It answers with the new turn's ID.
 * `crew` has the jobs of the new conversation as JSON. Without it, it starts with the usual ones. */
export const start = FormAction.define({ input: Schema.Struct({ ...TurnInput.fields, crew: Schema.optional(Schema.fromJsonString(Jobs)) }), success: Schema.String, error: Schema.String })

/** A follow-up, and the helper that it is about: the thread is that one's commander. While a turn runs, its agent reads it at
 * the next step, or `after` the turn. With `cut`, that step is ended for it. With `done`, the helper reads it after its work. */
const FollowUp = Schema.Struct({ ...TurnInput.fields, about: Schema.optional(Schema.String), when: Schema.optional(When) })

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
  input: Schema.Struct({ thread: Schema.String, turns: Schema.FiniteFromString.check(Schema.isInt()), model: Schema.optional(Model), effort: Schema.optional(Effort) }),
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

export type Intent<Name extends string> = { readonly name: "intent"; readonly value: Name }

export const connect = FormAction.define({ input: Schema.Struct({ provider: Provider }), success: Schema.Void, error: Schema.String })
export const cancel = FormAction.define({ input: Schema.Struct({ provider: Provider }), success: Schema.Void, error: Schema.String })
/** The code Claude's sign-in page shows. It goes to Claude Code as one line. */
export const finish = FormAction.define({
  input: Schema.Struct({ code: Schema.Trim.check(Schema.isPattern(/^\S+$/, { message: "Paste the whole code, without spaces." })) }),
  success: Schema.Void,
  error: Schema.String,
})
