import { Schema } from "effect"
import { Query } from "@adeptus/core"

// The reads behind the thread screen. The server answers them in `threads.server.ts`; the
// browser reaches the same answers through each endpoint.

export const ThreadState = Schema.Literals(["running", "done", "failed", "stopped"])
export type ThreadState = typeof ThreadState.Type

/** How a turn may work: plan reads and runs read-only commands; build may also edit files. */
export const Mode = Schema.Literals(["plan", "build"])
export type Mode = typeof Mode.Type
/** The model a turn runs on: Claude Code's own default, or one of its aliases. */
export const Model = Schema.Literals(["default", "opus", "sonnet", "haiku"])
export type Model = typeof Model.Type

export const ThreadSummary = Schema.Struct({
  id: Schema.String,
  /** The first prompt, which names the thread. */
  prompt: Schema.String,
  /** The latest prompt, which the newest turn answers. */
  latest: Schema.String,
  turns: Schema.Number,
  state: ThreadState,
  /** How the newest turn ran, which a follow-up starts from. */
  mode: Mode,
  model: Model,
})
export type ThreadSummary = typeof ThreadSummary.Type

/** The repository the server runs in and its threads, newest first. */
export class Workspace extends Query.Service<Workspace>()("harness/Workspace", {
  success: Schema.Struct({
    project: Schema.String,
    branch: Schema.String,
    threads: Schema.Array(ThreadSummary),
  }),
  error: Query.TransportError,
}) {}

export class ThreadNotFound extends Schema.TaggedError<ThreadNotFound>()(
  "ThreadNotFound",
  { id: Schema.String },
  { httpApiStatus: 404 },
) {
  get message() {
    return "This thread is not on the server any more."
  }
}

/** One thread: what was asked and where it stands. */
export class Thread extends Query.Service<Thread>()("harness/Thread", {
  args: { id: Schema.String },
  success: ThreadSummary,
  error: Schema.Union([ThreadNotFound, Query.TransportError]),
}) {}

export const DiffLine = Schema.Struct({
  sign: Schema.Literals([" ", "+", "-", "@"]),
  code: Schema.String,
})
export type DiffLine = typeof DiffLine.Type

export const FileChange = Schema.Struct({
  path: Schema.String,
  added: Schema.Number,
  removed: Schema.Number,
  lines: Schema.Array(DiffLine),
  /** True when the diff was cut short for size. */
  cut: Schema.Boolean,
})
export type FileChange = typeof FileChange.Type

/** The working tree's changes against HEAD, untracked files included. */
export class Changes extends Query.Service<Changes>()("harness/Changes", {
  success: Schema.Struct({ files: Schema.Array(FileChange) }),
  error: Query.TransportError,
}) {}

/** Committing found no change against HEAD, say because another tab committed first. */
export class NothingToCommit extends Schema.TaggedError<NothingToCommit>()("NothingToCommit", {}, { httpApiStatus: 409 }) {
  get message() {
    return "There is nothing to commit."
  }
}

/** Committing was refused: a turn is still editing, or git itself said no, such as a hook. */
export class CommitRefused extends Schema.TaggedError<CommitRefused>()(
  "CommitRefused",
  { reason: Schema.String },
  { httpApiStatus: 409 },
) {
  get message() {
    return this.reason
  }
}

export const workspaceEndpoint = Query.endpoint(Workspace, { path: "/_data/workspace" })
export const threadEndpoint = Query.endpoint(Thread, { path: "/_data/thread" })
export const changesEndpoint = Query.endpoint(Changes, { path: "/_data/changes" })
