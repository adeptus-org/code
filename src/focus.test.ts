import { Effect, Layer } from "effect"
import { expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { drawing, find, paneOf, run, textOf, type Drawn } from "./page.fake"
import type { Layout } from "./threads"
import { fakeThreads, thread } from "./threads.fake"
import { SideTurn, Turn } from "./turn"

/** Stands in for what the browser gives the page, and answers how to tell it that elements came or went. */
const watched = Effect.gen(function* () {
  const watching = new Set<() => void>()
  yield* Effect.acquireRelease(
    Effect.sync(() => vi.stubGlobal("EventSource", class extends EventTarget { close() {} }).stubGlobal("sessionStorage", { getItem: () => null })
      .stubGlobal("window", Object.assign(new EventTarget(), { innerHeight: 100 })).stubGlobal("CSS", { escape: (text: string) => text })
      .stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} })
      .stubGlobal("ResizeObserver", class { observe() {} disconnect() {} })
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
            // A listener that doesn't capture hears a click after the control's own handler.
            const listen = pane.addEventListener.bind(pane)
            pane.addEventListener = (type, listener, options) => listen(type === "click" && !(typeof options === "object" && options.capture) ? "click, later" : type, listener, options)
            const answer = { click: vi.fn(), getBoundingClientRect: () => ({ top: 0, bottom: 1 }) }
            const area = Object.assign(new EventTarget(), { ownerDocument: doc, scrollTop: 0, closest: () => pane, querySelectorAll: () => [], getBoundingClientRect: () => ({ top: 0, bottom: 1 }),
              querySelector: (selector: string) => /data-digit|data-answer/.test(selector) ? answer : selector === ".code-block" ? null : field })
            const dock = find(paneOf(page, name), (node) => node.attributes.class === "composer-area")!
            const connect = Effect.gen(function* () {
              yield* Effect.forkScoped(run(dock, area, mounted.signal), { startImmediately: true })
            })
            yield* run(paneOf(page, name), pane, mounted.signal)
            return {
              doc, body, elsewhere, stop, field, heading, answer, pane, focus, connect,
              /** Presses Stop, after the event that a key, a finger or a mouse sends first. `does` is Stop's own handler. */
              press: (first?: { readonly type: string; readonly pointerType?: string; readonly pressure?: number }, does = () => {}) => {
                const send = ({ type, ...about }: { readonly type: string }) => pane.dispatchEvent(Object.defineProperty(Object.assign(new Event(type), about), "target", { value: stop }))
                if (first) send(first)
                send({ type: "click" })
                does()
                send({ type: "click, later" })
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
          // Pressed by key or mouse and refused, then clicked without a press.
          [[{ type: "keydown" }, undefined], "heading"], [[mouse, undefined], "heading"],
        ] as const) {
          const pressed = yield* open("textarea")
          yield* pressed.connect
          for (const first of presses) pressed.press(first)
          pressed.end()
          expect(pressed.doc.activeElement, JSON.stringify(presses)).toBe(pressed[to])
          pressed.leave()
        }

        // A tapped control can go at once, by its own handler, as when a recording is tried again.
        const gone = yield* open("textarea")
        yield* gone.connect
        gone.press(finger, gone.end)
        expect(gone.doc.activeElement).toBe(gone.heading)
        gone.leave()

        // Escape cancelled a recording while Stop had focus. It pressed nothing, so the next click isn't its own.
        const cancelled = yield* open("textarea")
        yield* cancelled.connect
        cancelled.pane.dispatchEvent(Object.defineProperty(new Event("keydown"), "target", { value: cancelled.stop }))
        cancelled.doc.dispatchEvent(new Event("keyup"))
        yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 5)))
        cancelled.press()
        cancelled.end()
        expect(cancelled.doc.activeElement).toBe(cancelled.heading)
        cancelled.leave()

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

const ask = { question: "This publishes a package.", command: "npm publish", recommended: "Yes, run it once", others: ["No, don't run it"] }
/** How many of the drawn buttons give an answer or start work. */
const answersIn = (node: Drawn): number => ("data-answer" in node.attributes ? 1 : 0) + node.children.reduce((sum, child) => sum + (child._tag === "Element" ? answersIn(child) : 0), 0)

/** An answer in what `node` connects, and how to press it at a time, in milliseconds from when it came. No
 * element has a real place here, so each test says where the browser would put it. */
const pressing = (node: Drawn, watching: ReadonlySet<() => void>) =>
  Effect.gen(function* () {
    const clock = vi.spyOn(performance, "now").mockReturnValue(10_000)
    const doc = Object.assign(new EventTarget(), { body: {}, activeElement: {} })
    const place = { top: 0, tall: 32 }
    const answer = { closest: () => answer, getBoundingClientRect: () => ({ left: 0, right: 300, top: place.top, bottom: place.top + place.tall }) }
    const mine = (selector: string) => selector === "[data-answer]" ? [answer] : []
    /** What scrolls: the inbox, or the dock itself. */
    const inbox = node.attributes.class === "plan ask"
    const box = { ownerDocument: doc, scrollTop: 0, scrollHeight: 2000, clientHeight: 500, contains: () => false, getBoundingClientRect: () => ({ right: 500 }), querySelector: (selector: string) => mine(selector)[0] ?? null, querySelectorAll: mine }
    const around: EventTarget & typeof box = Object.assign(new EventTarget(), box)
    const area = Object.assign(new EventTarget(), box, { closest: () => around })
    const scroller = inbox ? around : area
    const mounted = new AbortController()
    yield* Effect.forkScoped(run(node, area, mounted.signal), { startImmediately: true })
    const send = (type: string, at: number, about: object) => {
      const event = Object.defineProperties(Object.assign(new Event(type, { cancelable: true }), about), { target: { value: answer }, timeStamp: { value: 10_000 + at } })
      clock.mockReturnValue(10_000 + at)
      if (type === "pointerdown") doc.dispatchEvent(event)
      area.dispatchEvent(event)
      if (type === "click") doc.dispatchEvent(new Event("click"))
      return !event.defaultPrevented
    }
    return {
      place, scroller,
      /** Whether a press that begins at `down` and ends at `up` gives the answer. */
      press: (down: number, up = down + 50) => (send("pointerdown", down, {}), send("click", up, { detail: 1 })),
      /** The click of a key or a screen reader. */
      click: (at: number) => send("click", at, { detail: 0 }),
      /** At `at`, elements came or went, and the answer now stands at `top`. */
      redraw: (at: number, top = place.top) => {
        clock.mockReturnValue(10_000 + at)
        place.top = top
        for (const told of watching) told()
      },
      /** At `at`, the list is scrolled by `by`, and the answer goes the other way. The page may hear of it `later`. */
      scroll: (at: number, by: number, later = false) => {
        clock.mockReturnValue(10_000 + at)
        scroller.scrollTop += by
        place.top -= by
        if (!later) scroller.dispatchEvent(new Event("scroll"))
      },
      /** What the person does at `at`, such as turn the wheel. */
      does: (at: number, type: string, about: object = {}, on: EventTarget = scroller) => {
        clock.mockReturnValue(10_000 + at)
        on.dispatchEvent(Object.assign(new Event(type), about))
      },
      doc,
      leave: () => {
        clock.mockRestore()
        mounted.abort()
      },
    }
  })

for (const layout of ["sidebar", "sides"] satisfies ReadonlyArray<Layout>) {
  it.effect(`holds back a press on an answer that only just appeared, in the layout "${layout}"`, () =>
    Effect.gen(function* () {
      const watching = yield* watched
      const page = yield* (yield* drawing(fakeThreads(new Set(), { ...thread, ask, askedAt: 1 }, () => false, { layout, threads: [thread] })))("/t/a1?with=b2")
      for (const name of ["main", "side"]) {
        const dock = find(paneOf(page, name), (node) => node.attributes.class === "composer-area")!
        expect(answersIn(dock)).toBe(2)
        const answer = yield* pressing(dock, watching)
        // At once, on what stood there before, and by a finger that stays down until the time is over.
        expect([answer.press(0), answer.press(-40), answer.press(-40, 900), answer.press(500, 900), answer.click(300)]).toEqual([false, false, false, false, false])
        expect([answer.press(700), answer.click(700)]).toEqual([true, true])
        // A busy thread redraws it again and again where it is, and a notice above moves it.
        for (let at = 100; at < 2000; at += 100) answer.redraw(at)
        expect(answer.press(2000)).toBe(true)
        answer.redraw(3000, 40)
        expect([answer.press(3100), answer.press(3700)]).toEqual([false, true])
        answer.leave()
      }
    }).pipe(Effect.provide(Layer.merge(Turn.layer, SideTurn.layer))),
  )
}

it.effect("holds back a press on an inbox answer that moved up to where another was", () =>
  Effect.gen(function* () {
    const watching = yield* watched
    const waits = { ...thread, ask, askedAt: 1 }
    const inbox = yield* (yield* drawing(fakeThreads(new Set(), waits, () => false, { layout: "sidebar", threads: [waits] }), "thread fresh"))("/inbox")
    const item = find(inbox, (node) => node.attributes.class === "plan ask")!
    expect(answersIn(item)).toBe(2)
    const answer = yield* pressing(item, watching)
    expect([answer.press(100), answer.press(700)]).toEqual([false, true])
    answer.redraw(5000, -200)
    expect([answer.press(5010), answer.press(4990, 5700), answer.press(5700)]).toEqual([false, false, true])
    answer.leave()
  }).pipe(Effect.provide(Layer.merge(Turn.layer, SideTurn.layer))),
)

const scrolled = Effect.gen(function* () {
  const watching = yield* watched
  const waits = { ...thread, ask, askedAt: 1 }
  const inbox = yield* (yield* drawing(fakeThreads(new Set(), waits, () => false, { layout: "sidebar", threads: [waits] }), "thread fresh"))("/inbox")
  const answer = yield* pressing(find(inbox, (node) => node.attributes.class === "plan ask")!, watching)
  answer.does(1000, "wheel")
  answer.scroll(1010, 300)
  return answer
})

it.effect("holds back a press on an inbox answer that a jump of the page brought", () =>
  Effect.gen(function* () {
    const answer = yield* scrolled
    // The heading took the focus, and the list went to its top.
    answer.scroll(5000, -300)
    expect([answer.press(5010), answer.press(5450), answer.press(5610)]).toEqual([false, false, true])
    // The press comes before the browser tells of the scroll.
    answer.scroll(8000, 100, true)
    expect([answer.press(8000), answer.press(8300), answer.press(8700)]).toEqual([false, false, true])
    // A pressed button shrinks around its middle, which is no move.
    answer.place.tall = 28
    answer.place.top += 2
    expect(answer.press(9000)).toBe(true)
    answer.leave()
  }).pipe(Effect.provide(Layer.merge(Turn.layer, SideTurn.layer))),
)

it.effect("holds back a press on an inbox answer that slid down as the list got shorter", () =>
  Effect.gen(function* () {
    const answer = yield* scrolled
    // The last item went, and the browser scrolls back by as much, even while the wheel still turns.
    answer.does(4990, "wheel")
    answer.scroller.scrollHeight -= 250
    answer.scroll(5000, -250)
    expect([answer.press(5010), answer.press(5500), answer.press(5610)]).toEqual([false, false, true])
    answer.leave()
  }).pipe(Effect.provide(Layer.merge(Turn.layer, SideTurn.layer))),
)

it.effect("gives an inbox answer at the first press after the person's own scrolling", () =>
  Effect.gen(function* () {
    const answer = yield* scrolled
    expect(answer.press(1050)).toBe(true)
    // A flick goes on without the finger.
    answer.does(3000, "touchmove")
    for (let at = 3016; at < 4000; at += 16) answer.scroll(at, 5)
    expect(answer.press(4010)).toBe(true)
    // The scrollbar, which sends nothing while it is dragged.
    answer.does(6000, "pointerdown", { clientX: 495, pointerType: "mouse" })
    for (let at = 6500; at < 8000; at += 500) answer.scroll(at, -20)
    answer.does(8000, "pointermove")
    expect(answer.press(8010)).toBe(true)
    for (const [at, key] of [[9000, "PageDown"], [11_000, "Tab"]] as const) {
      answer.does(at, "keydown", { key }, answer.doc)
      answer.scroll(at + 20, 100)
      expect(answer.press(at + 60), key).toBe(true)
    }
    // Any other key scrolls nothing.
    answer.does(13_000, "keydown", { key: "Enter" }, answer.doc)
    answer.scroll(13_020, -100)
    expect(answer.press(13_060)).toBe(false)
    answer.leave()
  }).pipe(Effect.provide(Layer.merge(Turn.layer, SideTurn.layer))),
)

it.effect("says of one inbox item at most that it held a press back, until an answer is sent", () =>
  Effect.gen(function* () {
    const watching = yield* watched
    const waits = ["a1", "a2"].map((id) => ({ ...thread, id, ask, askedAt: 1 }))
    const draw = yield* drawing(fakeThreads(new Set(), waits[0]!, () => false, { layout: "sidebar", threads: waits }), "thread fresh")
    const itemsIn = (page: Drawn) => waits.map(({ id }) => find(page, (node) => node.attributes["aria-labelledby"] === "ask-" + id)!)
    const says = (page: Drawn) => itemsIn(page).map((item) => textOf(item).includes("only just appeared"))
    const settle = Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 50)))
    let page = yield* draw("/inbox")
    expect(says(page)).toEqual([false, false])
    for (const [index, now] of [[0, [true, false]], [1, [false, true]]] as const) {
      const answer = yield* pressing(itemsIn(page)[index]!, watching)
      yield* settle
      expect(answer.press(100)).toBe(false)
      yield* settle
      answer.leave()
      page = yield* draw("/inbox", page)
      expect(says(page)).toEqual(now)
    }
    const sent = find(page, (node) => node.attributes.class === "welcome plans inbox")!.on.submit!(new Event("submit"))
    if (Effect.isEffect(sent)) yield* sent
    expect(says(yield* draw("/inbox", page))).toEqual([false, false])
  }).pipe(Effect.provide(Layer.merge(Turn.layer, SideTurn.layer))),
)

it.effect("also marks the buttons that try again and that fix a merge", () =>
  Effect.gen(function* () {
    yield* watched
    for (const over of [{ state: "failed" as const, failure: "It broke." }, { worktree: { branch: "builder/a1", state: "held" as const, detail: "It conflicts with main in src/app.ts." } }]) {
      const page = yield* (yield* drawing(fakeThreads(new Set(), { ...thread, ...over })))("/t/a1")
      expect(answersIn(find(paneOf(page, "main"), (node) => node.attributes.class === "composer-area")!), JSON.stringify(over)).toBe(1)
    }
  }).pipe(Effect.provide(Layer.merge(Turn.layer, SideTurn.layer))),
)

for (const layout of ["sidebar", "sides"] satisfies ReadonlyArray<Layout>) {
  it.effect(`shows no number on an answer while the pane's name has the focus of a tapped control, in the layout "${layout}"`, () =>
    Effect.gen(function* () {
      yield* watched
      const draw = yield* drawing(fakeThreads(new Set(), { ...thread, ask, askedAt: 1 }, () => false, { layout, threads: [thread] }))
      const url = "/t/a1?with=b2"
      for (const name of ["main", "side"]) {
        const page = yield* draw(url)
        const dockIn = (page: Drawn) => find(paneOf(page, name), (node) => node.attributes.class === "composer-area")!
        const hints = (page: Drawn) => [find(dockIn(page), (node) => "data-quiet" in node.attributes) === undefined, find(dockIn(page), (node) => "aria-keyshortcuts" in node.attributes) !== undefined]
        expect(hints(page)).toEqual([true, true])

        // The last request's answer was tapped, and went with the focus.
        const tapped = { isConnected: true, closest: () => tapped, contains: () => false }
        const doc = Object.assign(new EventTarget(), { body: {}, activeElement: tapped as object })
        const heading = { isConnected: true, closest: () => null, focus: () => { doc.activeElement = heading } }
        const pane = Object.assign(new EventTarget(), { ownerDocument: doc, contains: (node: unknown) => node === tapped || node === heading, querySelector: () => heading })
        const mounted = new AbortController()
        yield* run(paneOf(page, name), pane, mounted.signal)
        pane.dispatchEvent(Object.defineProperty(new Event("click"), "target", { value: tapped }))
        tapped.isConnected = false
        doc.activeElement = doc.body
        yield* Effect.forkScoped(run(dockIn(page), Object.assign(new EventTarget(), { ownerDocument: doc, scrollTop: 0, closest: () => pane, querySelector: () => null, querySelectorAll: () => [] }), mounted.signal), { startImmediately: true })
        // Real time, for the streams that the dock follows.
        const settle = Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 50)))
        yield* settle
        expect(doc.activeElement).toBe(heading)
        const quiet = yield* draw(url, page)
        expect(hints(quiet)).toEqual([false, false])

        doc.activeElement = doc.body
        doc.dispatchEvent(new Event("focusout"))
        yield* settle
        expect(hints(yield* draw(url, quiet))).toEqual([true, true])
        mounted.abort()
      }
    }).pipe(Effect.provide(Layer.merge(Turn.layer, SideTurn.layer))),
  )
}
