import { Effect } from "effect"
import { ServerActions } from "@adeptus/core/server"
import { app, newThread, threadPage } from "./app"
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
] as const
