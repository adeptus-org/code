import { Match } from "effect"
import { dueNote, type Gate } from "../../model/gates"
import { circlesIn, actionsOf, goalsOf, strayedIn } from "../../model/health"
import { planOut, whenBack } from "../../model/limits"
import { agentHeader, type Due, type Message, type Notice } from "../../model/prompt"
import type { Entry } from "../../model/turn"
import type { Limit } from "../../model/threads"
import { waitsOf } from "./log/asks.server"
import { landedOf, unfinishedSince } from "./log/work.server"
import { haltOf, isByPerson } from "./log/stops.server"
import { isParked, outOf, sinceCut } from "./log/resumes.server"

// What the server writes to the agents.

/** What a commander can do about a builder whose work isn't finished. */
export const unblock = "Until its work is finished, no other builder, tester or reviewer starts, and you can't change files there. Find out what it is missing and tell it with send_message: it then goes on at once. " +
  "If that doesn't help, call set_aside to take its work back out, and the next one starts."
/** What a commander does about work that waits for a plan. */
export const limitNote = (limit: Limit, now: number) => {
  const back = whenBack(limit, now)
  return `The user's ${planOut(limit)}. ${back === undefined ? "Nobody knows when it is back." : `It is ${back} (${Intl.DateTimeFormat().resolvedOptions().timeZone}).`} Nothing that was done is lost, and the helper keeps its place. ` +
    `The user decides how it goes on, so call ask_user now, once for all of your helpers that wait for this plan, which list_threads shows: ${back === undefined ? "try again now" : "wait until then"}, or go on with another model. Name both, and which you recommend. ` +
    (back === undefined ? "To try again, call change_model with the model that it has. " : "If they want to wait, do nothing: the server has it go on by itself then. ") +
    "If they pick a model, call change_model with it for each of them. If the plan is back before they answer, the server takes your question back. Until then, don't give this work to another helper and don't do it yourself. Go on with what doesn't depend on it."
}
/** What a commander can do about the unfinished work of the helper with `entries`. */
export const unblockFor = (entries: ReadonlyArray<Entry>) => isParked(entries)
  ? "Its plan ran out, and it goes on by itself once that is back, or with change_model once the user has picked another model. Until then no other builder, tester or reviewer starts, and you can't change files there."
  : isByPerson(haltOf(entries))
  ? "The user stopped it, and it stays stopped until they want its work to go on. send_message then starts it again. Until its work is finished, no other builder, tester or reviewer starts, and you can't change files there. If they want the others to go on without it, call set_aside to take its work back out."
  : unblock
export const landedNote = (entries: ReadonlyArray<Entry>, shared: boolean) => {
  const landed = landedOf(entries)
  if (landed === undefined) return ""
  if (shared) return landed.commit ? `\n\nIts work is on your branch, up to commit ${landed.commit}, and passed the checks.`
    : landed.ok ? "\n\nIt committed nothing new." : `\n\nIts work is NOT finished. ${landed.reason ?? ""}`
  if (landed.commit) return `\n\nIts work passed the checks and was merged as ${landed.commit}.`
  if (landed.ok) return "\n\nIt committed nothing, so there was nothing to merge."
  return `\n\nIts work was NOT merged. ${landed.reason ?? ""}\nTo have it fixed, send it back with send_message.`
}

/** What the newest turn of `entries` changed in the worktree, though it only reads and runs. */
export const leftNote = (entries: ReadonlyArray<Entry>) => {
  const left = sinceCut(entries).flatMap(({ event }) => event._tag === "worked" ? [event] : [])
  const files = [...new Set(left.flatMap(({ files = [] }) => files))]
  const moved = [...new Set(left.flatMap(({ moved }) => moved ?? []))].join(" ")
  if (files.length === 0 && moved === "") return ""
  return `\n\nIt only reads and runs, but your worktree isn't as it was before.${moved ? " " + moved : ""}${files.length ? ` Files that differ: ${files.join(", ")}.` : ""} ` +
    "The server deleted and restored nothing, so look at this and put it right. No other helper starts there before that is done."
}

/** What a helper's result says of its job beside its reply: its goals, and what it changed. */
export const jobNote = (entries: ReadonlyArray<Entry>, turn: ReadonlyArray<Entry>) => {
  const goals = goalsOf(entries) ?? []
  const missing = goals.flatMap(({ text, done }, index) => done === undefined ? [`${index + 1}. ${text}`] : [])
  const strayed = strayedIn(entries)
  // One that asked and has had a turn since went on, or waits for another answer.
  const waits = waitsOf(entries).length > 0 || (haltOf(turn) === undefined && turn.at(-1) !== entries.at(-1) && turn.some(({ event }) => event._tag === "asked"))
  return (goals.length === 0 ? "" : missing.length === 0 ? `\n\nIt marked all ${goals.length} of its goals as done.` : `\n\nIt marked ${goals.length - missing.length} of ${goals.length} goals as done. Not done:\n${missing.join("\n")}`) +
    (strayed.length ? `\n\nIt changed files that its job doesn't name: ${strayed.join(", ")}.` : "") +
    (waits ? "\n\nIt asked another thread something and waits for the answer. It goes on by itself once that comes." : "") +
    leftNote(entries.slice(0, entries.indexOf(turn.at(-1)!) + 1)) +
    (turn.at(-1) === entries.at(-1) && unfinishedSince(entries) !== undefined && outOf(turn) === undefined ? `\n\nThe line waits for it. ${unblockFor(entries)}`
      : haltOf(turn)?.by === "crew" ? "\n\nThe user then stopped it with the rest of the crew. It stays stopped until they want its work to go on. send_message then starts it again." : "")
}

/** What is wrong with `helper`, and each step to take. Told in general words, half of the models only
 * wrote about it. */
export const noticeText = (helper: string, { word, reason }: Notice, entries: ReadonlyArray<Entry>) => Match.value(word).pipe(
  Match.when("In circles", () => {
    const circles = circlesIn(actionsOf(entries))
    return `${helper} is going in circles. \`${circles?.check}\` failed ${circles?.count} times in a row with: ${circles?.error}\n` +
      "1. If you know what it is missing, call stop_helper for it, because it can't read a message while it works.\n2. Call send_message to tell it. If you don't know, look at the error yourself first."
  }),
  Match.when("Off its brief", () => `${helper} changed files that its job doesn't name: ${strayedIn(entries).join(", ")}.\n` +
    "1. Decide whether its job needs that change. If it does, leave the helper alone.\n2. If it doesn't, call stop_helper for it, then send_message to tell it what to undo and what to do instead."),
  Match.when("Quiet", () => `${helper} has done nothing for 5 minutes, though its turn is running.\n` +
    "1. Call stop_helper for it.\n2. Call send_message to have it say what it was doing and go on from there."),
  Match.when("Running low", () => `${helper} has little room left in its memory: ${reason}.\n` +
    "1. Call stop_helper for it.\n2. Call send_message to have it commit what works and reply with what is done, what is left and what the next helper must know. When that result arrives, give the rest to a new helper with create_thread."),
  Match.exhaustive,
)

/** How the prompt that carries the user's approval starts, which the agent is told to expect. */
export const approvedPrompt = "The user approved this in the Adeptus Code inbox."

/** Without it, a lead asks the user about the same command, and that answer approves nothing. */
export const heldNote = "\n\nIt waits for the user to approve a command, and that request is already in their inbox. Don't ask them about it or run it yourself: once they decide, the thread goes on and its next result comes to you."

/** What the commander `run` is to be told to start now that its builders are done. */
export const dueOf = (moment: Due["moment"], gates: ReadonlyArray<Gate>, work: string | undefined) =>
  gates.length === 0 || work === undefined ? undefined : { note: dueNote(gates), due: { moment, jobs: gates.map(({ job: { id, name } }) => ({ id, name })), work } satisfies Due }

export const jobPrompt = (from: string, text: string, worktree = false, { goals = [], files = [], testsOnly = false, plans = false, does = "" }: Pick<Message, "goals" | "files"> & { readonly testsOnly?: boolean; readonly plans?: boolean; readonly does?: string } = {}, conversation?: string) =>
  `${agentHeader}${from}\nDo this in your own thread. Your final reply returns to the sender when your turn ends, so don't also send it with send_message.` + does +
  (conversation !== undefined
    ? (worktree && !testsOnly
      ? ` You work in your own git worktree, on your own branch, made from this conversation's branch, ${conversation}. Commit your work with git add and git commit before your turn ends. The server then runs the checks and merges it into ${conversation}, so don't merge or push yourself. Only the user merges the conversation into the main branch.`
      : !testsOnly && !plans
      ? ` You work in the worktree of this conversation, on its branch, ${conversation}, which you share with your commander and its other helpers. Nobody else changes files there while you work, and you start from the finished work of those before you. ` +
        `Commit all of your work with git add and git commit before your turn ends, in commits of your own: don't amend, rebase or reset what is there, and don't switch branches, merge or push. Your turn isn't over while something isn't committed. The server then runs the type check and the automatic tests. If one fails, you get your work back to fix it, and the next helper waits. Only the user merges the conversation into the main branch.`
      : (worktree
        ? ` You work in your own git worktree, made from this conversation's branch, ${conversation}, so you can check out any commit there.`
        : ` You work in the worktree of your commander, on this conversation's branch, ${conversation}, and see its files as they are. ` + (plans ? "Only read there. A builder can be at work beside you, so files can change while you read." : "Nobody else changes files there while you work. Don't check out anything else there, and don't commit: to compare with an older commit, use git show and git diff, or git archive into a temporary folder. The server compares the files before and after your turn, and tells your commander of each that differs.")) +
        (testsOnly ? " Test or review what the job names, and no more: stop once you can answer each point. When you are asked to check a fix, check only that and what it touches. Report what you find with the steps and what you saw. Leave the code as it is, also when you know the fix: whoever built it fixes it. Remove any file that you add." + (plans ? "" : " " +
          "At the end of each turn, call verdict once to say whether it passes, and what is wrong in a sentence or two. Fail it only for what has to be fixed first: when all you found is minor, pass it and name that in your reply.") : ""))
    : worktree
    ? (testsOnly
      ? " You work in your own git worktree, made from the main branch. First check with git log that it has the commit to test, and check that commit out if it doesn't. Test or review what the job names, and no more: stop once you can answer each point. When you are asked to check a fix, check only that and what it touches. Report what you find with the steps and what you saw. Leave the code as it is, also when you know the fix: whoever built it fixes it. Nothing you change here is merged."
      : " You work in your own git worktree, on your own branch. Commit your work with git add and git commit before your turn ends. The server then merges it, runs the checks and moves the main branch, so don't merge or push yourself.") +
      " Don't add or upgrade packages: node_modules is shared. If you start a dev server, give it a free port of its own, since the usual one belongs to the main checkout. Start it as a command by itself, with nothing chained, piped or set in front, or a sandbox can crash it with EMFILE. Run it with your shell tool's own background option or session, never with nohup or &, which the server can't stop. Stop it before your turn ends: your turn isn't over while it runs."
    : "") + `\n\n${text}` +
  (goals.length ? `\n\nGoals:\n${goals.map((goal, index) => `${index + 1}. ${goal}`).join("\n")}\nOnce you have checked that one is reached, call goal_done with its number. Leave the others, and say in your final reply what is missing.` : "") +
  (files.length ? `\n\nChange only these files and folders: ${files.join(", ")}. If the job needs a change elsewhere, ask the sender first, with send_message and needs_reply.` : "")
/** What a helper at work gets of its commander. What it was told of its job still holds. */
export const steerNote = (from: string, text: string) =>
  `${agentHeader}${from}\nYour commander wrote this while you work. Take it into account from here on, also where it changes your job. Then go on with what is left: your final reply covers all of it.\n\n${text}`
export const steered = "The helper reads this at its next step, then goes on with both. If its turn ends before that, this starts its next one. Its result arrives as your next prompt, so end your turn when you have nothing else to do. Don't wait or poll."
export const jobSent = "The thread is working. Its result arrives as your next prompt, so end your turn when you have nothing else to do. Don't wait or poll."
