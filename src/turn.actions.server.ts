import { Effect, Option } from "effect"
import { ServerActions } from "@adeptus/core/server"
import { app, newThread, shell, threadPage } from "./app"
import { WorkingTree } from "./tree.server"
import { CommitRefused } from "./threads"
import type { Choice } from "./turn"
import { Turns } from "./turns.server"

const start = ({ input: { prompt, ...choice } }: { readonly input: { readonly prompt: string } & Choice }) =>
  Effect.flatMap(Turns, (turns) => turns.start(prompt, choice))
// After a turn starts, the browser moves to its thread's page, with or without JavaScript.
const toThread = { start: { redirect: (id: string) => app.href(threadPage, { id }) } }

export default [
  ...ServerActions.forPage(newThread, { start }, toThread),
  ...ServerActions.forPage(
    threadPage,
    {
      reply: ({ input: { prompt, ...choice }, params }) => Effect.flatMap(Turns, (turns) => turns.reply(params.id, prompt, choice)),
      stop: ({ params }) => Effect.flatMap(Turns, (turns) => turns.stop(params.id)),
    },
    { reply: toThread.start },
  ),
  ...ServerActions.forPage(shell.layout, {
    // A running turn may be halfway through its edits, so it isn't committed until it ends.
    commit: ({ input }) =>
      Effect.gen(function* () {
        const tree = yield* WorkingTree
        const made = yield* (yield* Turns).whileIdle(tree.commit(input.message))
        if (Option.isNone(made)) {
          return yield* new CommitRefused({ reason: "A turn is running. Wait for it to end, or stop it, then commit." })
        }
        return made.value
      }),
  }, {
    // Without JavaScript a refusal draws the page again; this keeps the message typed.
    commit: { fields: ["message"] },
  }),
] as const
