import { Match } from "effect"
import { onlyReads } from "../../../model/crew"
import { briefOf } from "../../../model/health"
import { maxTries } from "../../../model/main"
import type { Entry, TurnEvent } from "../../../model/turn"
import type { ConversationMerge } from "../../../model/threads"
import { isShared, lastTurnEntry, promptsOf } from "./log.server"

// What became of a thread's work in its worktree, and of the merges of a conversation.

/** Where the branch was when the newest turn got the worktree, until it is known what that left there. */
export const openedAt = (entries: ReadonlyArray<Entry>) => {
  const event = isShared(entries) ? entries.findLast(({ event }) => event._tag === "begun" || event._tag === "worked")?.event : undefined
  return event?._tag === "begun" ? event.head : undefined
}
/** Where the branch was when a builder that shares the worktree began what isn't finished yet, if anything. Its work
 * is finished once it passed the checks, or was set aside. */
export const unfinishedSince = (entries: ReadonlyArray<Entry>) => {
  if (!isShared(entries) || onlyReads(briefOf(entries))) return undefined
  return entries.reduce<string | undefined>((since, { event }) => event._tag === "begun" ? since ?? event.head : event._tag === "aside" || (event._tag === "landed" && event.ok) ? undefined : since, undefined)
}
/** When its commander set the thread's work aside, if nothing was asked of it since. */
export const asideOf = (entries: ReadonlyArray<Entry>) => {
  const index = entries.findLastIndex(({ event }) => event._tag === "prompt")
  const found = entries.slice(index + 1).findLast(({ event }) => event._tag === "aside")
  return found?.event._tag === "aside" ? { at: (entries[index]?.began ?? 0) + found.at * 1000, commit: found.event.commit } : undefined
}

/** What became of the newest turn's work, once that is known. */
export const landedOf = (entries: ReadonlyArray<Entry>) => {
  const event = entries.findLast(({ event }) => event._tag === "landed" || event._tag === "prompt")?.event
  return event?._tag === "landed" ? event : undefined
}
/** What stands of the thread's work: what became of the newest turn's, or, after a turn that merged
 * nothing, such as a plan, why earlier work is still held back. */
export const standingOf = (entries: ReadonlyArray<Entry>) => {
  const last = entries.findLast(({ event }) => event._tag === "landed" || event._tag === "aside")?.event
  return landedOf(entries) ?? (last?._tag === "landed" && !last.ok ? last : undefined)
}
/** The newest merge, if the thread has had one. */
export const mergedOf = (entries: ReadonlyArray<Entry>) => {
  const event = entries.findLast(({ event }) => event._tag === "landed" && event.commit !== undefined)?.event
  return event?._tag === "landed" ? event : undefined
}
/** Whether the newest turn built something in its worktree that hasn't been merged or held back
 * yet. The log alone says so, so a restart in the middle of a merge starts it again. A turn given
 * alone needs its thread's `brief`, which says whether that only tests. */
export const unlanded = (entries: ReadonlyArray<Entry>, brief = briefOf(entries)) => {
  const asked = promptsOf(entries).at(-1)
  const last = lastTurnEntry(entries)?.event
  return (asked?.worktree === true || asked?.lined === true) && asked.mode !== "plan" && !onlyReads(brief) && last?._tag === "done" && last.ok && landedOf(entries) === undefined
}

/** A merge of a helper, as its log keeps it. */
export type Made = { readonly commit: string; readonly base: string | undefined; readonly at?: number }

/** What the log of the thread that leads a conversation says of its way to the main branch. */
export const mergingOf = (entries: ReadonlyArray<Entry>) => {
  let began = 0
  let checked: Extract<TurnEvent, { _tag: "checked" }> | undefined
  let checkedAt: number | undefined
  // Whether its commander has had a turn since the checks failed.
  let told = true
  let tries = 0
  let pending: Extract<TurnEvent, { _tag: "merge" }> | undefined
  let refused: string | undefined
  let away = false
  // Whether nothing was asked of it since its last merge.
  let over = false
  const merges: Array<ConversationMerge> = []
  for (const { at, began: start, event } of entries) Match.value(event).pipe(
    Match.tag("prompt", ({ forwarded }) => {
      began = start ?? began
      told = true
      pending = undefined
      refused = undefined
      over = false
      if (forwarded) return
      tries = 0
      away = false
    }),
    Match.tag("read", () => {
      tries = 0
      away = false
    }),
    Match.tag("checked", (now) => {
      checked = now
      checkedAt = began + at * 1000
      told = now.ok
      tries = now.ok ? 0 : Math.min(maxTries, tries + 1)
      if (!now.ok) pending = undefined
    }),
    Match.tag("merge", (now) => {
      pending = now.state === "asked" || now.state === "started" ? now : undefined
      refused = now.state === "refused" ? now.reason : undefined
      if (now.state !== "done" || now.commit === undefined) return
      const { commit, added, removed, packages } = now
      over = true
      // A kill between the merge and this line has had it written twice.
      if (merges.some((merge) => merge.commit === commit)) return
      merges.push({ commit, at: began + at * 1000, added, removed, ...(packages && { packages }) })
    }),
    Match.tag("away", (now) => { away = now.away }),
    Match.orElse(() => undefined),
  )
  return { checked, checkedAt, told, tries, pending, refused, away, over, merges }
}
