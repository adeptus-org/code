import { Match } from "effect"
import { heldReason } from "./groups"
import type { Conversation } from "./threads"

// What the app says about a conversation with a branch of its own, and about the main branch.

const plural = (count: number, one: string) => `${count} ${count === 1 ? one : one + "s"}`
/** Names in a sentence. */
const list = (names: ReadonlyArray<string>) => names.length < 2 ? names.join("") : names.slice(0, -1).join(", ") + " and " + names.at(-1)

/** Why a conversation isn't ready, in a few words. `line` is what a failed check said. */
export const holdOf = (why = "It isn't ready"): { readonly why: string; readonly line?: string | undefined } => {
  // A path has dots of its own, so the sentence ends where one is followed by a space.
  const conflict = /^It conflicts with (\S+) in (.*?)\.(?:\s|$)/.exec(why)
  if (conflict) return { why: `Conflict with ${conflict[1]} in ${conflict[2]}` }
  const { why: words, line } = heldReason(why)
  return { why: words, line }
}

/** How far a branch is from the main one, or nothing until git has said it. */
export const distance = ({ ahead, behind }: Pick<Conversation, "ahead" | "behind">, main: string) =>
  ahead === undefined ? "" : (ahead === 0 && !behind ? `Even with ${main}` : `${plural(ahead, "commit")} ahead of ${main}${behind ? `, ${behind} behind` : ""}`)

/** Whether "Merge into main" can be pressed is in `state`. This says why it can't, or what it will do. `left` are
 * the names of the helpers whose work isn't in the branch. */
export const mergeWords = ({ state, why, ahead, away }: Conversation, main: string, { files, crewed, left }: { readonly files: number; readonly crewed: boolean; readonly left: ReadonlyArray<string> }): string => {
  const hold = holdOf(why)
  const next = Match.value(state).pipe(
    Match.when("working", () => ahead === undefined && why === undefined && files === 0 ? "Reading its branch…" : `You can merge once ${crewed ? "the crew" : "it"} is done.`),
    Match.when("checking", () => "The checks are running on its branch. You can merge once they pass."),
    Match.when("ready", () => "The checks passed on its branch."),
    Match.when("merging", () => `It is being merged. If ${main} has moved, the checks run again first.`),
    Match.when("held", () => `You can't merge it yet. ${hold.why}.${hold.line ? " " + hold.line : ""}`),
    Match.when("merged", () => `Everything it changed is on ${main}.`),
    Match.when("unchanged", () => "There is nothing to merge."),
    Match.exhaustive,
  )
  return [
    ...(files ? [`${plural(files, "file")} changed by this conversation.`] : []), next,
    ...(left.length ? [`Not in it: the work of ${list(left)}.`] : []),
    ...(away ? ["You put it away."] : []),
  ].join(" ")
}

/** Whose change a file is, by the names of the helpers. The commander's own have none. */
export const changedBy = (names: ReadonlyArray<string>) => names.length > 1 ? `${names.length} helpers` : names[0] ?? ""
