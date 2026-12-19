import { Effect } from "effect"
import { ServerActions } from "@adeptus/core/server"
import { app, newThread, threadPage } from "./app"
import { Turns } from "./turns.server"

const start = ({ input }: { readonly input: { readonly prompt: string } }) =>
  Effect.flatMap(Turns, (turns) => turns.start(input.prompt))
// After it starts, the browser moves to the new thread's page, with or without JavaScript.
const toThread = { start: { redirect: (id: string) => app.href(threadPage, { id }) } }

export default [
  ...ServerActions.forPage(newThread, { start }, toThread),
  ...ServerActions.forPage(
    threadPage,
    { start, stop: ({ params }) => Effect.flatMap(Turns, (turns) => turns.stop(params.id)) },
    toThread,
  ),
] as const
