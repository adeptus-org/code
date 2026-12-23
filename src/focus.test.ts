import { Effect, Layer } from "effect"
import { expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { drawing, find, paneOf, run } from "./page.fake"
import type { Layout } from "./threads"
import { fakeThreads, thread } from "./threads.fake"
import { SideTurn, Turn } from "./turn"

for (const layout of ["sidebar", "sides"] satisfies ReadonlyArray<Layout>) {
  it.effect(`moves focus to the message box when Stop goes with it, and at no other time, in the layout "${layout}"`, () =>
    Effect.gen(function* () {
      /** Told that elements came or went, as the browser tells it. */
      const watching = new Set<() => void>()
      yield* Effect.acquireRelease(
        Effect.sync(() => vi.stubGlobal("EventSource", class extends EventTarget { close() {} }).stubGlobal("sessionStorage", { getItem: () => null })
          .stubGlobal("MutationObserver", class {
            constructor(readonly told: () => void) {}
            observe() { watching.add(this.told) }
            disconnect() { watching.delete(this.told) }
          })),
        () => Effect.sync(() => vi.unstubAllGlobals()),
      )
      const working = { ...thread, state: "running" as const }
      const draw = yield* drawing(fakeThreads(new Set(), working, () => false, { layout, threads: [working] }))

      for (const name of ["main", "side"]) {
        const page = yield* draw("/t/a1?with=b2")
        /** The pane with focus on Stop. `kind` is the dock's text field: the message box, or a request's own line. */
        const open = (kind: "textarea" | "input") =>
          Effect.gen(function* () {
            const [body, elsewhere, stop, mounted] = [{}, {}, { isConnected: true, closest: () => ({}) }, new AbortController()]
            const doc = Object.assign(new EventTarget(), { body, activeElement: stop as object })
            const focus = (element: object) => {
              doc.activeElement = element
              doc.dispatchEvent(new Event("focusin"))
            }
            const field = Object.assign(new EventTarget(), { isConnected: true, closest: () => ({}), matches: (selector: string) => selector === kind, focus: () => focus(field) })
            const pane = Object.assign(new EventTarget(), { ownerDocument: doc, contains: (node: unknown) => node === stop || node === field })
            const dock = find(paneOf(page, name), (node) => node.attributes.class === "composer-area")!
            const connect = Effect.gen(function* () {
              yield* Effect.forkScoped(run(dock, { ownerDocument: doc, closest: () => pane, querySelector: () => field }, mounted.signal), { startImmediately: true })
            })
            yield* run(paneOf(page, name), pane, mounted.signal)
            return {
              doc, body, elsewhere, field, pane, focus, connect,
              /** The turn ends: Stop goes, and the browser gives its focus to the body. */
              end: () => {
                stop.isConnected = false
                if (doc.activeElement === stop) doc.activeElement = body
                for (const told of watching) told()
              },
              leave: () => {
                watching.clear()
                mounted.abort()
              },
            }
          })

        const stopped = yield* open("textarea")
        yield* stopped.connect
        stopped.end()
        expect(stopped.doc.activeElement).toBe(stopped.field)
        // Its reader then leaves the message box, and a turn that starts elsewhere doesn't bring them back.
        stopped.doc.activeElement = stopped.body
        stopped.pane.dispatchEvent(new Event("focusout"))
        yield* Effect.promise(() => Promise.resolve())
        yield* stopped.connect
        for (const told of watching) told()
        expect(stopped.doc.activeElement).toBe(stopped.body)
        stopped.leave()

        // Someone who went on to write somewhere else stays there.
        const writing = yield* open("textarea")
        yield* writing.connect
        writing.focus(writing.elsewhere)
        writing.end()
        expect(writing.doc.activeElement).toBe(writing.elsewhere)
        writing.leave()

        // A key was pressed just before a request came. That its Enter is held doesn't change with Stop.
        const asked = yield* open("input")
        asked.pane.dispatchEvent(new Event("keydown"))
        yield* asked.connect
        asked.end()
        expect(asked.doc.activeElement).toBe(asked.field)
        const enter = () => Object.assign(new Event("keydown", { cancelable: true }), { key: "Enter", repeat: false })
        const [first, second] = [enter(), enter()]
        asked.field.dispatchEvent(first)
        asked.field.dispatchEvent(second)
        expect([first.defaultPrevented, second.defaultPrevented]).toEqual([true, false])
        asked.leave()
      }
    }).pipe(Effect.provide(Layer.merge(Turn.layer, SideTurn.layer))),
  )
}
