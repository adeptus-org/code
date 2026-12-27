import { Effect, Layer, Option } from "effect"
import type { Description } from "@adeptus/core/renderer/template"
import { Testing } from "@adeptus/core/testing"
import { app } from "../app"
import { options } from "../app.server"
import type { Landmarks } from "../screens/parts/landmarks"
import { drawn, type Drawn, find, keeping } from "./drawn.fake"
import type { fakeThreads } from "./threads.fake"
import type { SideTurn, Turn } from "../model/turn"

// The page's own elements, with the refs that it gives them. So this runs what the page connects, without a DOM.
export { type Drawn, find, mounting } from "./drawn.fake"
export const textOf = (node: Description): string => node._tag === "Text" ? node.text : node.children.map(textOf).join("")
export const paneOf = (page: Drawn, name: string) => find(page, (node) => node.attributes["data-pane"] === name)!

/** Gives a stand-in for the element of `node` to what holds that one, and lets it hear nothing. */
export const hold = (node: Drawn, element: object, signal: AbortSignal) =>
  Option.getOrThrow(node.ref).run(element as HTMLElement, {} as never, signal) as Effect.Effect<unknown, never, Turn | SideTurn | Landmarks>
/** Runs what the page connects to `node`, on a stand-in for its element: what it hears, and then its ref. The page lets go
 * of the element once `signal` aborts. */
export const run = (node: Drawn, element: object, signal: AbortSignal) => {
  const target = element as EventTarget
  for (const [name, handler] of Object.entries(node.on)) {
    const listener = (event: Event) => {
      const does = (handler as (event: Event) => unknown)(event)
      if (Effect.isEffect(does)) Effect.runFork(does as Effect.Effect<unknown>)
    }
    target.addEventListener(name, listener)
    signal.addEventListener("abort", () => target.removeEventListener(name, listener))
  }
  return hold(node, element, signal)
}

/** Answers how to read a page again, as after any thread started or stopped, and draw it over what was there.
 * `shown` is the class of the element that it answers with. */
export const drawing = (services: ReturnType<typeof fakeThreads>, shown = "panes") =>
  Effect.gen(function* () {
    const views: Parameters<typeof keeping>[0] = []
    const server = yield* Testing.server(app, { ...options, services: Layer.merge(services, keeping(views)) })
    return (path: string, last?: Drawn) =>
      Effect.gen(function* () {
        views.length = 0
        yield* Effect.flatMap(server.fetch(path), (response) => Effect.promise(() => response.text()))
        return views.map((view) => drawn(view, last)).find((node) => node.attributes.class === shown)!
      })
  })
