import { Effect, Option } from "effect"
import { ServerActions } from "@adeptus/core/server"
import { app } from "../../app"
import { connectPage } from "../../screens/connect/connect"
import { inboxPage } from "../../screens/inbox/inbox"
import { newThread } from "../../screens/new-thread/new-thread"
import { answer, remove, rename, reply, replyBeside, retry, sendBack, sendBeside, stop, stopBeside } from "../../screens/parts/actions"
import { shell } from "../../screens/shell/shell"
import { threadPage } from "../../screens/thread/thread"
import { Accounts } from "../agents/accounts.server"
import { WorkingTree } from "../git/tree.server"
import { CommitRefused, dropJob, keepCrew, saveJob, setJob, type Jobs } from "../../model/threads"
import type { Choice } from "../../model/turn"
import { Turns } from "./turns.server"

const start = ({ input: { prompt, crew, ...choice } }: { readonly input: { readonly prompt: string; readonly crew?: Jobs | undefined } & Choice }) =>
  Effect.flatMap(Turns, (turns) => turns.start(prompt, choice, crew))
// After a turn starts, the browser moves to its thread's page, with or without JavaScript.
const toThread = { start: { redirect: (id: string) => app.href(threadPage, { id }) } }

const crewOf = (id: string) => app.href(threadPage, { id }, { search: { panel: "crew" } })

export default [
  ...ServerActions.forPage(newThread, { start, keepJobs: ({ input }) => Effect.flatMap(Turns, (turns) => turns.keepUsual(input.crew)) }, toThread),
  ...ServerActions.forPage(connectPage, {
    connect: ({ input }) => Effect.flatMap(Accounts, (accounts) => accounts.connect(input.provider)),
    finish: ({ input }) => Effect.flatMap(Accounts, (accounts) => accounts.finish(input.code)),
    cancel: ({ input }) => Effect.flatMap(Accounts, (accounts) => accounts.cancel(input.provider)),
  }),
  ...ServerActions.forPage(inboxPage, {
    answer: ({ input }) => Effect.flatMap(Turns, (turns) => turns.answer(input.thread, input.question, input.prompt, input.command)),
  }),
  // The thread page builds its actions in a callback, for the rename's optimistic title, so
  // each is bound to its contract by name.
  // A follow-up stays on the page it was sent from, so a thread open beside stays open.
  ServerActions.bind(threadPage, "reply", reply, ({ input: { prompt, about, when, ...choice }, params }) =>
    Effect.flatMap(Turns, (turns) => turns.reply(params.id, prompt, choice, about, when === "after"))),
  ServerActions.bind(threadPage, "replyBeside", replyBeside, ({ input: { thread, prompt, about, when, ...choice } }) =>
    Effect.flatMap(Turns, (turns) => turns.reply(thread, prompt, choice, about, when === "after"))),
  ServerActions.bind(threadPage, "stopBeside", stopBeside, ({ input }) => Effect.flatMap(Turns, (turns) => turns.stop(input.thread)), { fields: ["thread", "turns"] }),
  ServerActions.bind(threadPage, "answer", answer, ({ input }) =>
    Effect.flatMap(Turns, (turns) => turns.answer(input.thread, input.question, input.prompt, input.command)), { fields: ["thread", "at"] }),
  ServerActions.bind(threadPage, "retry", retry, ({ input: { thread, turns: turn, ...choice } }) =>
    Effect.flatMap(Turns, (turns) => turns.retry(thread, turn, choice)), { fields: ["thread", "turns"] }),
  // Either pane's reply, sent to the other thread as its next follow-up.
  ServerActions.bind(threadPage, "sendBeside", sendBeside, ({ input }) => Effect.flatMap(Turns, (turns) => turns.forward(input.from, input.to))),
  ServerActions.bind(threadPage, "sendBack", sendBack, ({ input }) => Effect.flatMap(Turns, (turns) => turns.forward(input.from, input.to))),
  ServerActions.bind(threadPage, "stop", stop, ({ params }) => Effect.flatMap(Turns, (turns) => turns.stop(params.id)), { fields: ["turns"] }),
  ServerActions.bind(threadPage, "rename", rename, ({ input, params }) => Effect.flatMap(Turns, (turns) => turns.rename(params.id, input.title)), {
    fields: ["title"],
  }),
  ServerActions.bind(threadPage, "setJob", setJob, ({ input: { thread, job, on, ...runs } }) =>
    Effect.flatMap(Turns, (turns) => turns.setJob(thread, job, { ...runs, on: on === undefined ? undefined : on === "on" })), { fields: ["thread", "job"] }),
  // The page without the form shows what became of it. After a refusal, the form keeps what was typed.
  ServerActions.bind(threadPage, "saveJob", saveJob, ({ input: { thread, job, name, does, may, starts, ...runs }, params }) =>
    Effect.flatMap(Turns, (turns) => Effect.as(turns.saveJob(thread, job, { ...runs, words: { name, does, may, starts } }), params.id)), {
    redirect: crewOf, fields: ["thread", "job", "name", "does", "may", "starts", "model", "effort"],
  }),
  ServerActions.bind(threadPage, "dropJob", dropJob, ({ input: { thread, job }, params }) =>
    Effect.flatMap(Turns, (turns) => Effect.as(turns.setJob(thread, job, { gone: true }), params.id)), { redirect: crewOf, fields: ["thread", "job"] }),
  ServerActions.bind(threadPage, "keepCrew", keepCrew, ({ input }) => Effect.flatMap(Turns, (turns) => turns.keepCrew(input.thread)), { fields: ["thread"] }),
  // A deleted thread has no page, so the browser goes on to a new one.
  ServerActions.bind(threadPage, "remove", remove, ({ params }) => Effect.flatMap(Turns, (turns) => turns.remove(params.id)), {
    redirect: () => app.href(newThread),
  }),
  ...ServerActions.forPage(shell.layout, {
    // A turn in the main folder may be halfway through its edits, so they aren't committed until it ends.
    commit: ({ input }) =>
      Effect.gen(function* () {
        const tree = yield* WorkingTree
        const made = yield* (yield* Turns).whileIdle(tree.commit(input.message))
        if (Option.isNone(made)) {
          return yield* new CommitRefused({ reason: "A turn is running in the main folder. Wait for it to end, or stop it, then commit." })
        }
        return made.value
      }),
    merge: ({ input }) => Effect.flatMap(Turns, (turns) => turns.merge(input.thread, input.head)),
    putAway: ({ input }) => Effect.flatMap(Turns, (turns) => turns.putAway(input.thread, input.to === "away")),
    closeTabs: ({ input }) => Effect.flatMap(Turns, (turns) => turns.closeTabs(input.threads.split(" "), input.to)),
  }, {
    // Without JavaScript a refusal draws the page again; this keeps the message typed.
    commit: { fields: ["message"] },
    // These say which conversation a refusal is about.
    merge: { fields: ["thread", "head"] },
    putAway: { fields: ["thread", "to"] },
  }),
] as const
