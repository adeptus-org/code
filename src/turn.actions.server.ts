import { Effect } from "effect"
import { ServerActions } from "@adeptus/core/server"
import { app, newThread, threadPage } from "./app"
import { Turns } from "./turns.server"

const start = ({ input }: { readonly input: { readonly prompt: string } }) =>
  Effect.flatMap(Turns, (turns) => turns.start(input.prompt))
// After a turn starts, the browser moves to its thread's page, with or without JavaScript.
const toThread = { start: { redirect: (id: string) => app.href(threadPage, { id }) } }

export default [
  ...ServerActions.forPage(newThread, { start }, toThread),
  ...ServerActions.forPage(
    threadPage,
    {
      reply: ({ input, params }) => Effect.flatMap(Turns, (turns) => turns.reply(params.id, input.prompt)),
      stop: ({ params }) => Effect.flatMap(Turns, (turns) => turns.stop(params.id)),
    },
    { reply: toThread.start },
  ),
] as const
