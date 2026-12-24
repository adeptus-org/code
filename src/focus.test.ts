import { Effect, Layer } from "effect"
import { expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { drawing, find, paneOf, run } from "./page.fake"
import type { Layout } from "./threads"
import { fakeThreads, thread } from "./threads.fake"
import { SideTurn, Turn } from "./turn"

/** Stands in for what the browser gives the page, and answers how to tell it that elements came or went. */
const watched = Effect.gen(function* () {
  const watching = new Set<() => void>()
  yield* Effect.acquireRelease(
    Effect.sync(() => vi.stubGlobal("EventSource", class extends EventTarget { close() {} }).stubGlobal("sessionStorage", { getItem: () => null })
      .stubGlobal("window", { innerHeight: 100 }).stubGlobal("CSS", { escape: (text: string) => text })
      .stubGlobal("MutationObserver", class {
        constructor(readonly told: () => void) {}
        observe() { watching.add(this.told) }
        disconnect() { watching.delete(this.told) }
      })),
    () => Effect.sync(() => vi.unstubAllGlobals()),
  )
  return watching
})

for (const layout of ["sidebar", "sides"] satisfies ReadonlyArray<Layout>) {
  it.effect(`moves focus to the message box when Stop goes with it, and at no other time, in the layout "${layout}"`, () =>
    Effect.gen(function* () {
      const watching = yield* watched
      const working = { ...thread, state: "running" as const }
      const draw = yield* drawing(fakeThreads(new Set(), working, () => false, { layout, threads: [working] }))

      for (const name of ["main", "side"]) {
        const page = yield* draw("/t/a1?with=b2")
        /** The pane with focus on Stop. `kind` is the dock's text field: the message box, or a request's own line. */
        const open = (kind: "textarea" | "input") =>
          Effect.gen(function* () {
            const [body, elsewhere, stop, mounted] = [{}, {}, { isConnected: true, closest: () => stop, contains: (node: unknown) => node === stop }, new AbortController()]
            const doc = Object.assign(new EventTarget(), { body, activeElement: stop as object, querySelector: () => null, querySelectorAll: () => [] })
            const focus = (element: object) => {
              doc.activeElement = element
              doc.dispatchEvent(new Event("focusin"))
            }
            const field = Object.assign(new EventTarget(), { isConnected: true, closest: () => ({}), matches: (selector: string) => selector === kind, focus: () => focus(field) })
            const heading = { isConnected: true, closest: () => null, matches: () => false, focus: () => focus(heading) }
            const pane = Object.assign(new EventTarget(), { ownerDocument: doc, contains: (node: unknown) => node === stop || node === field || node === heading, querySelector: () => heading })
            const answer = { click: vi.fn(), getBoundingClientRect: () => ({ top: 0, bottom: 1 }) }
            const area = { ownerDocument: doc, closest: () => pane, getBoundingClientRect: () => ({ top: 0, bottom: 1 }),
              querySelector: (selector: string) => selector.startsWith("button[data-digit") ? answer : selector === ".code-block" ? null : field }
            const dock = find(paneOf(page, name), (node) => node.attributes.class === "composer-area")!
            const connect = Effect.gen(function* () {
              yield* Effect.forkScoped(run(dock, area, mounted.signal), { startImmediately: true })
            })
            yield* run(paneOf(page, name), pane, mounted.signal)
            return {
              doc, body, elsewhere, field, heading, answer, pane, focus, connect,
              /** Presses Stop, after the event that a key, a finger or a mouse sends first. */
              press: (first?: { readonly type: string; readonly pointerType?: string; readonly pressure?: number }) => {
                for (const { type, ...about } of [...(first ? [first] : []), { type: "click" }]) {
                  pane.dispatchEvent(Object.defineProperty(Object.assign(new Event(type), about), "target", { value: stop }))
                }
              },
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

        // A finger opens no keyboard. A screen reader can click without a press, or press as a mouse without pressure.
        const finger = { type: "pointerdown", pointerType: "touch", pressure: 0.5 }
        const mouse = { type: "pointerdown", pointerType: "mouse", pressure: 0.5 }
        for (const [presses, to] of [
          [[finger], "heading"], [[undefined], "heading"], [[{ ...mouse, pressure: 0 }], "heading"],
          [[mouse], "field"], [[{ type: "keydown" }], "field"], [[finger, { type: "keydown" }], "field"], [[{ type: "keydown" }, finger], "heading"],
        ] as const) {
          const pressed = yield* open("textarea")
          yield* pressed.connect
          for (const first of presses) pressed.press(first)
          pressed.end()
          expect(pressed.doc.activeElement, JSON.stringify(presses)).toBe(pressed[to])
          pressed.leave()
        }

        // A request takes the message box's place as the tapped Stop goes. Its number answers it, but not from the pane's name.
        const tapped = yield* open("input")
        tapped.press(finger)
        tapped.end()
        yield* tapped.connect
        expect(tapped.doc.activeElement).toBe(tapped.heading)
        const one = () => {
          clock.mockReturnValue(clock() + 5000)
          tapped.doc.dispatchEvent(Object.assign(new Event("keydown"), { key: "1" }))
        }
        const clock = vi.spyOn(performance, "now").mockReturnValue(performance.now())
        one()
        expect(tapped.answer.click).not.toHaveBeenCalled()
        tapped.focus(Object.assign(tapped.elsewhere, { matches: () => false, contains: () => true }))
        one()
        expect(tapped.answer.click).toHaveBeenCalledTimes(1)
        clock.mockRestore()
        tapped.leave()
      }
    }).pipe(Effect.provide(Layer.merge(Turn.layer, SideTurn.layer))),
  )
}

it.effect("moves focus from a helper's Stop to its name when the helper ends by itself", () =>
  Effect.gen(function* () {
    const watching = yield* watched
    const working = { ...thread, state: "running" as const }
    const draw = yield* drawing(fakeThreads(new Set(), working, () => false, { layout: "sides", threads: [working], helper: true }))
    const side = paneOf(yield* draw("/t/a1?with=b2"), "side")
    expect(find(side, (node) => node.attributes.class === "side-stop")).toBeDefined()

    for (const [had, then, to] of [["stop", "body", "name"], ["stop", "elsewhere", "elsewhere"], ["back", "body", "body"]] as const) {
      const control = (within: string) => ({ isConnected: true, closest: (selector: string) => selector === within ? {} : null })
      const doc = Object.assign(new EventTarget(), { body: {}, activeElement: {} as object })
      const at = { stop: control(".side-stop"), back: control(".thread-title"), body: doc.body, elsewhere: {}, name: { ownerDocument: doc, closest: () => ({}), focus: () => { doc.activeElement = at.name } } }
      doc.activeElement = at[had]
      const mounted = new AbortController()
      yield* run(side, Object.assign(new EventTarget(), { ownerDocument: doc, contains: (node: unknown) => node === at[had] }), mounted.signal)
      yield* run(find(side, (node) => node.tag === "h2")!, at.name, mounted.signal)
      doc.activeElement = at[then]
      if (then === "elsewhere") doc.dispatchEvent(new Event("focusin"))
      at.stop.isConnected = at.back.isConnected = false
      for (const told of watching) told()
      expect(doc.activeElement, had + " to " + then).toBe(at[to])
      mounted.abort()
    }
  }).pipe(Effect.provide(Layer.merge(Turn.layer, SideTurn.layer))),
)
