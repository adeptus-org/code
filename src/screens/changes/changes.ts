import type { Conversation, FileChange, HelperChanges, Place, ThreadSummary } from "../../model/threads"
import type { Intent } from "../parts/actions"
import { plural } from "../parts/words"

export interface ChangesProps {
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
