import { Effect, Layer, Option, Result } from "effect"
import { expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { ViewRenderer } from "@adeptus/core/renderer"
import { describe, renderer, type Description, type TemplateRoot } from "@adeptus/core/renderer/template"
import { Testing } from "@adeptus/core/testing"
import { app } from "./app"
import { options } from "./app.server"
import type { Layout } from "./threads"
import { fakeThreads, thread } from "./threads.fake"
import { SideTurn, Turn } from "./turn"

// The page's own elements, with the refs that it gives them, described as the browser describes them
// before it touches the document. So this runs what the page connects, without a DOM.
type Drawn = Extract<Description, { readonly _tag: "Element" }>
type Before = NonNullable<Parameters<typeof describe>[2]>

const childrenOf = (node: Drawn) => node.children.filter((child) => child._tag === "Element")
/** What was drawn before, which keeps the state of its components. */
const before = (node: Drawn): Before => ({
  node,
  child: (position) => childrenOf(node).filter((child) => child.identity?.position === position).map(before)[0],
})
const find = (node: Drawn, wanted: (node: Drawn) => boolean): Drawn | undefined =>
  wanted(node) ? node : childrenOf(node).map((child) => find(child, wanted)).find((found) => found !== undefined)
const textOf = (node: Description): string => node._tag === "Text" ? node.text : node.children.map(textOf).join("")

const run = (node: Drawn, element: object, signal: AbortSignal) =>
  Option.getOrThrow(node.ref).run(element as HTMLElement, {} as never, signal) as Effect.Effect<unknown, never, Turn | SideTurn>

for (const layout of ["sidebar", "sides"] satisfies ReadonlyArray<Layout>) {
  it.effect(`keeps saying that a thread was deleted, and catches the focus it had, in the layout "${layout}"`, () =>
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => vi.stubGlobal("EventSource", class extends EventTarget { close() {} }).stubGlobal("sessionStorage", { getItem: () => null })),
        () => Effect.sync(() => vi.unstubAllGlobals()),
      )
      const removed = new Set<string>()
      let views: Array<() => TemplateRoot<unknown, unknown>> = []
      const server = yield* Testing.server(app, {
        ...options,
        services: Layer.merge(
          fakeThreads(removed, thread, () => false, { layout, threads: [thread] }),
          Layer.succeed(ViewRenderer, {
            ...renderer,
            render: (view, input, target) => {
              if (view._tag === "DescribedView") views.push(() => view.describe(input) as TemplateRoot<unknown, unknown>)
              return renderer.render(view, input, target)
            },
          }),
        ),
      })
      /** Reads the page again, as after any thread started or stopped, and draws it over what was there. */
      const draw = (path: string, last?: Drawn) =>
        Effect.gen(function* () {
          views = []
          yield* Effect.flatMap(server.fetch(path), (response) => Effect.promise(() => response.text()))
          const writing = { render: Option.none(), prefix: "", cache: Option.none() }
          return views.map((view) => Result.getOrThrow(describe(view(), writing, last && before(last))).node)
            .find((node) => node.attributes.class === "panes")!
        })
      const paneOf = (page: Drawn, name: string) => find(page, (node) => node.attributes["data-pane"] === name)!
      const said = (page: Drawn, name: string) => textOf(find(paneOf(page, name), (node) => node.attributes.role === "status")!)
      const noticeOf = (page: Drawn, name: string) => find(paneOf(page, name), (node) => node.attributes.class === "conversation")!

      const pair = "/t/a1?with=b2"
      for (const [name, id] of [["main", "a1"], ["side", "b2"]] as const) {
        removed.clear()
        const open = yield* draw(pair)
        const [body, box, focus, mounted] = [{}, { isConnected: true, closest: () => null }, vi.fn(), new AbortController()]
        const doc = Object.assign(new EventTarget(), { body, activeElement: box as object })
        yield* run(paneOf(open, name), Object.assign(new EventTarget(), { ownerDocument: doc, contains: (node: unknown) => node === box }), mounted.signal)

        // The message box goes with the focus in it, and the page draws the missing pane.
        removed.add(id)
        box.isConnected = false
        doc.activeElement = body
        mounted.abort()
        const gone = yield* draw(pair, open)
        expect(find(paneOf(gone, name), (node) => /^h[12]$/.test(node.tag))).toMatchObject({ attributes: { tabindex: "-1" } })
        yield* run(noticeOf(gone, name), { ownerDocument: doc, closest: () => ({ querySelector: () => ({ focus }) }) }, new AbortController().signal)
        expect(focus).toHaveBeenCalledTimes(1)

        let page = gone
        for (let redraw = 0; redraw < 3; redraw++) {
          page = yield* draw(pair, page)
          expect(said(page, name)).toBe("This thread was deleted.")
        }
      }

      // Nobody saw this one, so the page can't know that it was deleted.
      const link = "/t/a1?with=never"
      removed.clear()
      const wrong = yield* draw(link)
      yield* run(noticeOf(wrong, "side"), { ownerDocument: { body: {} }, closest: () => null }, new AbortController().signal)
      expect(said(yield* draw(link, wrong), "side")).toBe("This thread was deleted or the link is incorrect.")
    }).pipe(Effect.provide(Layer.merge(Turn.layer, SideTurn.layer))),
  )
}
