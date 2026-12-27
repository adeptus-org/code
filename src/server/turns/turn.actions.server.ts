import { Effect, Option, type Context } from "effect"
import { RpcClientError } from "effect/rpc/RpcClientError"
import * as Domain from "@alchemy.run/domain"
import { ServerActions } from "@adeptus/core/server"
import { app } from "../../app"
import { CrewId } from "../../domain/Crew/Crew.id"
import { PersonApi } from "../../domain/PersonApi.api"
import { connectPage } from "../../screens/connect/connect"
import { inboxPage } from "../../screens/inbox/inbox"
import { newThread } from "../../screens/new-thread/new-thread"
import { answer, remove, rename, reply, replyBeside, retry, sendBack, sendBeside, stop, stopBeside } from "../../screens/parts/actions"
import { shell } from "../../screens/shell/shell"
import { threadPage } from "../../screens/thread/thread"
import { Accounts } from "../agents/accounts.server"
import { WorkingTree } from "../git/tree.server"
import type { Refused } from "../refused.server"
import { CommitRefused, dropJob, keepCrew, saveJob, setJob, type Jobs } from "../../model/threads"
import type { Choice } from "../../model/turn"
import { Turns } from "./turns.server"

/** A refusal, as the words of it that the page shows. */
const says = Effect.mapError(({ message }: { readonly message: string }) => message)
const withTurns = <A, R>(ask: (turns: Turns["Service"]) => Effect.Effect<A, Refused, R>) => says(Effect.flatMap(Turns, ask))
const withAccounts = <A, R>(ask: (accounts: Accounts["Service"]) => Effect.Effect<A, Refused, R>) => says(Effect.flatMap(Accounts, ask))

const start = ({ input: { prompt, crew, ...choice } }: { readonly input: { readonly prompt: string; readonly crew?: Jobs | undefined } & Choice }) =>
  withTurns((turns) => turns.start(prompt, choice, crew))
// After a turn starts, the browser moves to its thread's page, with or without JavaScript.
const toThread = { start: { redirect: (id: string) => app.href(threadPage, { id }) } }

/** What `ask` sends to the crews. It fails only with a refusal, whose `message` is what the page says. */
const person = <A, E, R>(ask: (person: Context.Service.Shape<typeof PersonApi.Client>) => Effect.Effect<A, E, R>) =>
  Effect.flatMap(PersonApi.Client, ask).pipe(
    Effect.asVoid,
    // It is saved, and only the page can be late to show it.
    Effect.catchIf((error) => error instanceof Domain.ConsistencyTimeout, () => Effect.void),
    Effect.catchIf((error) => error instanceof Domain.CommandIdReused || error instanceof RpcClientError, Effect.die),
  )

const crewOf = (id: string) => app.href(threadPage, { id }, { search: { panel: "crew" } })

export default [
  ...ServerActions.forPage(newThread, { start, keepJobs: ({ input }) => person(({ KeepJobs }) => KeepJobs({ jobs: input.crew })) }, toThread),
  ...ServerActions.forPage(connectPage, {
    connect: ({ input }) => withAccounts((accounts) => accounts.connect(input.provider)),
    finish: ({ input }) => withAccounts((accounts) => accounts.finish(input.code)),
    cancel: ({ input }) => withAccounts((accounts) => accounts.cancel(input.provider)),
  }),
  ...ServerActions.forPage(inboxPage, {
    answer: ({ input }) => withTurns((turns) => turns.answer(input.thread, input.question, input.prompt, input.command)),
  }),
  // The thread page builds its actions in a callback, for the rename's optimistic title, so
  // each is bound to its contract by name.
  // A follow-up stays on the page it was sent from, so a thread open beside stays open.
  ServerActions.bind(threadPage, "reply", reply, ({ input: { prompt, about, when, ...choice }, params }) =>
    withTurns((turns) => turns.reply(params.id, prompt, choice, about, when))),
  ServerActions.bind(threadPage, "replyBeside", replyBeside, ({ input: { thread, prompt, about, when, ...choice } }) =>
    withTurns((turns) => turns.reply(thread, prompt, choice, about, when))),
  ServerActions.bind(threadPage, "stopBeside", stopBeside, ({ input }) => withTurns((turns) => turns.stop(input.thread)), { fields: ["thread", "turns"] }),
  ServerActions.bind(threadPage, "answer", answer, ({ input }) =>
    withTurns((turns) => turns.answer(input.thread, input.question, input.prompt, input.command)), { fields: ["thread", "at"] }),
  ServerActions.bind(threadPage, "retry", retry, ({ input: { thread, turns: turn, ...choice } }) =>
    withTurns((turns) => turns.retry(thread, turn, choice)), { fields: ["thread", "turns"] }),
  // Either pane's reply, sent to the other thread as its next follow-up.
  ServerActions.bind(threadPage, "sendBeside", sendBeside, ({ input }) => withTurns((turns) => turns.forward(input.from, input.to))),
  ServerActions.bind(threadPage, "sendBack", sendBack, ({ input }) => withTurns((turns) => turns.forward(input.from, input.to))),
  ServerActions.bind(threadPage, "stop", stop, ({ params }) => withTurns((turns) => turns.stop(params.id)), { fields: ["turns"] }),
  ServerActions.bind(threadPage, "rename", rename, ({ input, params }) => withTurns((turns) => turns.rename(params.id, input.title)), {
    fields: ["title"],
  }),
  ServerActions.bind(threadPage, "setJob", setJob, ({ input: { thread, on, ...rest } }) =>
    says(person(({ SetJob }) => SetJob({ ...rest, crew: CrewId.make(thread), ...(on && { on: on === "on" }) }))), { fields: ["thread", "job"] }),
  // The page without the form shows what became of it. After a refusal, the form keeps what was typed.
  ServerActions.bind(threadPage, "saveJob", saveJob, ({ input: { thread, ...job }, params }) =>
    person(({ SaveJob }) => SaveJob({ ...job, crew: CrewId.make(thread) })).pipe(
      Effect.mapError((refused) => refused._tag === "WrongWords" ? { name: refused.aboutName, does: refused.aboutDoes } : { form: refused.message }),
      Effect.as(params.id)), {
    redirect: crewOf, fields: ["thread", "job", "name", "does", "may", "starts", "model", "effort"],
  }),
  ServerActions.bind(threadPage, "dropJob", dropJob, ({ input: { thread, job }, params }) =>
    Effect.as(says(person(({ DropJob }) => DropJob({ crew: CrewId.make(thread), job }))), params.id), { redirect: crewOf, fields: ["thread", "job"] }),
  ServerActions.bind(threadPage, "keepCrew", keepCrew, ({ input }) => says(person(({ KeepCrew }) => KeepCrew({ crew: CrewId.make(input.thread) }))), { fields: ["thread"] }),
  // A deleted thread has no page, so the browser goes on to a new one.
  ServerActions.bind(threadPage, "remove", remove, ({ params }) => withTurns((turns) => turns.remove(params.id)), {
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
    merge: ({ input }) => withTurns((turns) => turns.merge(input.thread, input.head)),
    putAway: ({ input }) => withTurns((turns) => turns.putAway(input.thread, input.to === "away")),
    closeTabs: ({ input }) => withTurns((turns) => turns.closeTabs(input.threads.split(" "), input.to)),
  }, {
    // Without JavaScript a refusal draws the page again; this keeps the message typed.
    commit: { fields: ["message"] },
    // These say which conversation a refusal is about.
    merge: { fields: ["thread", "head"] },
    putAway: { fields: ["thread", "to"] },
  }),
] as const
