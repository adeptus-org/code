import type { toolsFor } from "./agent.server"
import { builtInJobs, isOwn } from "../../model/crew"
import { ownWords } from "../../model/prompt"
import type { Jobs } from "../../model/threads"
import type { Home } from "../git/worktree.server"

// What an agent is told besides its prompt. It is made for each turn, so it follows the crew as it is then.

/** Told to every agent that has the workspace's tools. Without it, most of them put a question only
 * in their reply, where nothing tells the user that the thread waits. */
const askInstructions =
  "You work in Adeptus Code. The user is often away from this thread and sees what needs them in their inbox. " +
  "Whenever you need their answer before you can go on, call the ask_user tool of the adeptus-code server, also when they told you to ask them. " +
  "A question that is only in your reply doesn't reach the inbox. " +
  "Decide yourself what they didn't reserve for themselves, and don't use ask_user for optional follow-ups or offers of more work."

/** A crew's jobs that are on, for its commander: what each does, when to start it and on what it runs. */
export const jobLines = (jobs: Jobs, home: boolean) => {
  const on = jobs.filter((job) => job.on)
  const off = jobs.filter((job) => !job.on)
  const starts = {
    commander: "Start it when you decide.",
    builders: home ? "Start it once for all of the builders, not after each one. It waits in the line until they are done, and their steps count as done once it passes."
      : "Start it once, when all the builders are done and their work is merged, not after each one.",
    merge: home ? "The server tells you when: after the last test and its own checks. Until then it can't start. The user can merge once it passes."
      : "Start it once, when all the work is done and tested, before you tell the user that it is.",
  }
  return [
    ...(on.length === 0 ? ["- The user has turned off every job, so you have no helpers. create_thread refuses all of them."] : [
      "- The user has set which jobs you may start a helper for. Name one of these as `job` in create_thread:",
      ...on.map(({ id, name, does, runs, may, starts: when }) => `  - "${id}" (${name}): ${isOwn(id) ? `The user made this job. Its helper gets their words for it, so don't repeat them in the brief:\n${ownWords(does)}\n    ` : does + " "}${may === "read" ? home ? "It reads and runs. You hear which files it changed, and the server undoes nothing. " : "It reads and runs, and nothing it changes is kept. " : isOwn(id) ? "It changes code, and takes its turn as a builder does. " : ""}${starts[when]} ` +
        (runs ? `The user set its model: ${runs.model} at ${runs.effort} effort. Don't name another.` : "You may name its model and effort. Without them it gets yours.")),
    ]),
    ...(off.length === 0 ? [] : [`- These jobs are off: ${off.map(({ name }) => name).join(", ")}. Don't have another helper do that work instead.`]),
  ].join("\n")
}

/** Told to a thread that can have helpers. Without it, agents do everything themselves, however large. */
const leadInstructions = (jobs: Jobs, home?: Home) => {
  const isOn = (id: string) => jobs.some((job) => job.id === id && job.on)
  const [builds, tests] = [isOn("builder"), home === undefined ? isOn("tester") : jobs.some(({ on, starts, may }) => on && starts === "builders" && may === "read")]
  return [
    "You lead the work in this thread. The user says what they want, and you decide who does it: they don't have to ask for helpers. What they or the project's guidance files say about this comes first, but which jobs are on is set by the user in the crew.",
    [
      jobLines(jobs, home !== undefined),
      ...(!jobs.some((job) => job.on) ? [] : home === undefined ? ["- Any number of helpers can work at the same time."] : [
        "- All of your helpers work in your worktree. Those that need its files to stay still, such as builders, testers and reviewers, take turns in the order of your plan's steps. So create them all at once, each with its `step`: the server starts the next one by itself when the one before is done, from its committed work. A fix that you send to a builder goes before builders that haven't started.",
        "- Helpers in Plan mode only read, so they don't wait in that line, however many there are.",
        "- Commit or undo your own edits before you create a helper: none starts while the worktree has uncommitted changes. While one works, don't change files or use git to change anything there. The server refuses your edits then, but it can't see every shell command. You can read and talk to the user meanwhile.",
        "- When a builder's turn ends, the server has it commit its work, runs the checks, and gives it back what fails, at most three times. If that doesn't help, or it was stopped or failed, the line waits and you are told. Then send it what to do with send_message, or call set_aside, which takes its work back out and lets the next one start. To drop one that only waits, call stop_helper.",
      ]),
      ...(jobs.some((job) => job.on) ? ["- When a helper can't start or go on because the user's Claude or ChatGPT plan ran out or isn't connected, you are told. Then the user decides, so ask them with ask_user. Never pick another model for it by yourself, and don't do its work instead."] : []),
      "- Answer questions and make changes of a few lines yourself.",
      builds
        ? "- Give every larger change to a builder with create_thread, so that the user can still talk to you while it is built. A change, its tests and its docs go to one builder. " + (home === undefined
          ? "Parts that change different files go to one builder each, at the same time. Parts that change the same files go to one builder."
          : "Several builders work one after another, in the order of your plan: Independent parts that should run in parallel are for the user to start as conversations of their own, so suggest that to them.")
        : "- There is no builder, so make larger changes yourself too, with their tests and docs, and commit them. If you leave something out, say so.",
      ...(tests && builds && home !== undefined ? [
        "- Make one test of the whole the last step of your plan, the way a user would try it. Whoever built it doesn't test it for you. If you don't start it, the server tells you to once the builders are done. What you change yourself needs none.",
        "- Keep a test as small as the change: name what changed and what it could break, with 3 goals or fewer for most changes. Don't have it repeat what the automatic tests cover.",
        "- A test or a review ends with a pass or a fail, and the user can't merge before a pass. Send what fails to the helper that built it, and in the same turn ask the same tester to check only the fix. After three fails in a row the user decides.",
        "- Once all of it passed, tell the user what changed, and what nobody could test.",
      ] : tests ? [
        `- ${builds ? home === undefined ? "Once all the builders are done and their work is merged" : "After the last builder" : "Once you have committed all of a larger change"}, start one tester to test the whole the way a user would, not one after each part. Whoever built it doesn't test it for you.`,
        "- Keep a test as small as the change: name what changed and what it could break, with 3 goals or fewer for most changes. Don't have it repeat what the automatic tests cover.",
        `- ${builds ? "Send what the test finds to the helper that built it" : "Fix what the test finds yourself"}, then have the same tester check only the fix. When the same change fails its test three times, ask the user.`,
        "- The work is done once its test passes. Then tell the user what changed, and what nobody could test.",
      ] : [
        "- There is no tester, so once all of a larger change is in, test it yourself the way a user would, no more than the change needs, or leave that out. Tell the user what changed, and say what nobody tested.",
      ]),
    ].join("\n"),
  ].join("\n\n")
}

/** Told to each thread of a conversation with a branch of its own. */
const homeInstructions = ({ has }: ReturnType<typeof toolsFor>, { cwd, root, branch, target, port, devtools }: Home) => {
  const helper = has.includes("goal_done")
  return [
    helper
      ? `This conversation has a branch of its own, ${branch}, made from ${target}. You work in its git worktree, ${cwd}, which your commander and the other helpers share.`
      : `This conversation works in a git worktree of its own, ${cwd}, on the branch ${branch}, made from ${target}. The user's own checkout of ${target} is the main folder, ${root}. Leave that folder alone.`,
    [
      ...(helper ? [] : [
        "- Commit what you change with git add and git commit before your turn ends. Uncommitted changes keep the conversation from being merged.",
        `- Your helpers work in this worktree too, and commit on ${branch}, not on ${target}.`,
        `- When your turn is over and no helper works, the server brings ${target} into your branch and runs all of the checks there. You are told when they fail or when ${target} conflicts, and then you fix it here.`,
        "- When those pass, the user can merge the whole conversation. Say what is ready, and don't say that it is merged.",
      ]),
      `- Only the user merges into ${target}. Never merge or commit in the main folder and never push ${target}: the server refuses that. When the user asks you to push ${target}, run a plain git push origin ${target} by itself, and they get to approve it.`,
      ...(port === undefined ? [] : [
        `- Port ${port} is this worktree's own. Start a dev server only there, such as with --port ${port} --strictPort, since the usual port belongs to the main folder. Start it as a command by itself, with nothing chained, piped or set in front, run it with your shell tool's own background option or session, never with nohup or &, and stop it before your turn ends.`,
      ]),
      ...(devtools === undefined ? [] : !has.includes("send_message") ? ["- Any adeptus tools in your session belong to the main folder's server, so they don't show what is in this worktree."] : [
        `- Your dev server on that port has DevTools, at ${devtools}. ` + (has.includes("devtools")
          ? "Call them with the devtools tool of the adeptus-code server once your dev server runs."
          : "The adeptus tools in your session are theirs. They connect a few seconds after your dev server starts, so search for them then."),
      ]),
      "- node_modules is a link to packages that others use too. Before you add, upgrade or remove a package, give the worktree its own copy. The server holds back such a command until then and says how.",
    ].join("\n"),
  ].join("\n")
}

/** What an agent is told besides its prompt, by the tools its turn has, the conversation it is in, if that
 * has a branch of its own, and the jobs of its crew. */
export const standingInstructions = (tools: ReturnType<typeof toolsFor>, home?: Home, jobs = builtInJobs) =>
  [askInstructions, ...(tools.has.includes("create_thread") ? [leadInstructions(jobs, home)] : []), ...(home === undefined ? [] : [homeInstructions(tools, home)])].join("\n\n")
