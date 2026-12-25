import { Effect, Layer, Option, Result } from "effect"
import { ViewRenderer } from "@adeptus/core/renderer"
import { describe, renderer, type Description, type TemplateRoot } from "@adeptus/core/renderer/template"
import { Testing } from "@adeptus/core/testing"
import { app } from "../app"
import { options } from "../app.server"
import type { fakeThreads } from "./threads.fake"
import type { SideTurn, Turn } from "../model/turn"

// The page's own elements, with the refs that it gives them, described as the browser describes them
// before it touches the document. So this runs what the page connects, without a DOM.
export type Drawn = Extract<Description, { readonly _tag: "Element" }>
type Before = NonNullable<Parameters<typeof describe>[2]>

const childrenOf = (node: Drawn) => node.children.filter((child) => child._tag === "Element")
/** What was drawn before, which keeps the state of its components. */
const before = (node: Drawn): Before => ({
  node,
  child: (position) => childrenOf(node).filter((child) => child.identity?.position === position).map(before)[0],
})
export const find = (node: Drawn, wanted: (node: Drawn) => boolean): Drawn | undefined =>
  wanted(node) ? node : childrenOf(node).map((child) => find(child, wanted)).find((found) => found !== undefined)
export const textOf = (node: Description): string => node._tag === "Text" ? node.text : node.children.map(textOf).join("")
export const paneOf = (page: Drawn, name: string) => find(page, (node) => node.attributes["data-pane"] === name)!

/** Runs what the page connects to `node`, on a stand-in for its element. */
export const run = (node: Drawn, element: object, signal: AbortSignal) =>
  Option.getOrThrow(node.ref).run(element as HTMLElement, {} as never, signal) as Effect.Effect<unknown, never, Turn | SideTurn>

/** Answers how to read a page again, as after any thread started or stopped, and draw it over what was there.
 * `shown` is the class of the element that it answers with. */
export const drawing = (services: ReturnType<typeof fakeThreads>, shown = "panes") =>
  Effect.gen(function* () {
    let views: Array<() => TemplateRoot<unknown, unknown>> = []
    const server = yield* Testing.server(app, {
      ...options,
      services: Layer.merge(
        services,
        Layer.succeed(ViewRenderer, {
          ...renderer,
          render: (view, input, target) => {
            if (view._tag === "DescribedView") views.push(() => view.describe(input) as TemplateRoot<unknown, unknown>)
            return renderer.render(view, input, target)
          },
        }),
      ),
    })
    return (path: string, last?: Drawn) =>
      Effect.gen(function* () {
        views = []
        yield* Effect.flatMap(server.fetch(path), (response) => Effect.promise(() => response.text()))
        const writing = { render: Option.none(), prefix: "", cache: Option.none() }
        return views.map((view) => Result.getOrThrow(describe(view(), writing, last && before(last))).node)
          .find((node) => node.attributes.class === shown)!
      })
  })
