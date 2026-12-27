import { Effect, type Scope } from "effect"
import { expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { drawing, find, hold, mounting, paneOf, run, textOf, type Drawn } from "./testing/page.fake"
import type { Layout } from "./model/threads"
import { fakeThreads, panes, thread } from "./testing/threads.fake"

/** What a text field has that its control asks for. */
class Control extends EventTarget {
  #value = ""
  get value() { return this.#value }
  set value(value: string) { this.#value = value }
  defaultValue = ""
  form = null
  style = { removeProperty: () => "", setProperty: () => {} }
  scrollHeight = 0
}
/** What waits for the browser to draw. */
let frames: Array<() => void> = []

/** Stands in for what the browser gives the page, and answers how to tell it that elements came or went. */
const watched = Effect.gen(function* () {
  const watching = new Set<() => void>()
  yield* Effect.acquireRelease(
    Effect.sync(() => vi.stubGlobal("EventSource", class extends EventTarget { close() {} }).stubGlobal("sessionStorage", { getItem: () => null })
      .stubGlobal("window", Object.assign(new EventTarget(), { innerHeight: 100 })).stubGlobal("CSS", { escape: (text: string) => text })
      .stubGlobal("HTMLElement", class {}).stubGlobal("Node", { DOCUMENT_POSITION_FOLLOWING: 4 })
      .stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} })
      .stubGlobal("ResizeObserver", class { observe() {} disconnect() {} })
      .stubGlobal("requestAnimationFrame", (draw: () => void) => { frames.push(draw) })
      .stubGlobal("MutationObserver", class {
        readonly told: () => void
        constructor(told: (records: ReadonlyArray<object>) => void) { this.told = () => told([]) }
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
      const drawAsk = yield* drawing(fakeThreads(new Set(), { ...thread, ask, askedAt: 1 }, () => false, { layout, threads: [thread] }))

      for (const name of ["main", "side"]) {
        // Each kind of dock is drawn as it is, so that it has the field and the answers that stand-ins are given for.
        const pages = { textarea: yield* draw("/t/a1?with=b2"), input: yield* drawAsk("/t/a1?with=b2") }
        /** The pane with focus on Stop. `kind` is the dock's text field: the message box, or a request's own line. */
        const open = (kind: "textarea" | "input") =>
          Effect.gen(function* () {
            const page = pages[kind]
            const [body, elsewhere, stop, mounted] = [{}, {}, { isConnected: true, closest: () => stop, contains: (node: unknown) => node === stop }, yield* mounting]
            const doc = Object.assign(new EventTarget(), { body, activeElement: stop as object, querySelectorAll: () => [] })
            const focus = (element: object) => {
              doc.activeElement = element
              doc.dispatchEvent(new Event("focusin"))
            }
            const field = Object.assign(new Control(), { ownerDocument: doc, isConnected: true, closest: () => ({}), matches: (selector: string) => selector === kind, focus: () => focus(field) })
            const heading = { isConnected: true, closest: () => null, matches: () => false, focus: () => focus(heading) }
            const pane = Object.assign(new EventTarget(), { ownerDocument: doc, closest: () => null, contains: (node: unknown) => node === stop || node === field || node === heading })
            // A listener that doesn't capture hears a click after the control's own handler.
            const listen = pane.addEventListener.bind(pane)
            pane.addEventListener = (type, listener, options) => listen(type === "click" && !(typeof options === "object" && options.capture) ? "click, later" : type, listener, options)
            const answer = { isConnected: true, dataset: { digit: "1" }, matches: () => true, ownerDocument: doc, addEventListener: () => {}, removeEventListener: () => {}, click: vi.fn(), getAttribute: () => "", getBoundingClientRect: () => ({ top: 0, bottom: 1 }) }
            const area = Object.assign(new EventTarget(), { ownerDocument: doc, scrollTop: 0, children: [], closest: () => pane, getBoundingClientRect: () => ({ top: 0, bottom: 1 }) })
            // The dock hears the keys of its field, as they bubble.
            field.addEventListener("keydown", (event) => {
              const same = Object.defineProperty(Object.assign(new Event("keydown", { cancelable: true }), { key: (event as KeyboardEvent).key, repeat: (event as KeyboardEvent).repeat }), "target", { value: field })
              if (!area.dispatchEvent(same)) event.preventDefault()
            })
            const dock = find(paneOf(page, name), (node) => node.attributes.class === "composer-area")!
            const isField = ({ tag, attributes }: Drawn) => kind === "textarea" ? tag === "textarea" : tag === "input" && attributes.name === "prompt" && attributes.type !== "hidden"
            const connect = Effect.gen(function* () {
              yield* hold(find(dock, isField)!, field, mounted.signal)
              if (kind === "input") yield* hold(find(dock, (node) => node.attributes["data-digit"] === "1")!, answer, mounted.signal)
              yield* hold(find(paneOf(page, name), (node) => /^h[12]$/.test(node.tag))!, heading, mounted.signal)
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
              leave: Effect.andThen(Effect.sync(() => watching.clear()), mounted.left),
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
        yield* stopped.leave

        // Someone who went on to write somewhere else stays there.
        const writing = yield* open("textarea")
        yield* writing.connect
        writing.focus(writing.elsewhere)
        writing.end()
        expect(writing.doc.activeElement).toBe(writing.elsewhere)
        yield* writing.leave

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
        yield* asked.leave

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
          yield* pressed.leave
        }

        // A tapped control can go at once, by its own handler, as when a recording is tried again.
        const gone = yield* open("textarea")
        yield* gone.connect
        gone.press(finger, gone.end)
        expect(gone.doc.activeElement).toBe(gone.heading)
        yield* gone.leave

        // Escape cancelled a recording while Stop had focus. It pressed nothing, so the next click isn't its own.
        const cancelled = yield* open("textarea")
        yield* cancelled.connect
        cancelled.pane.dispatchEvent(Object.defineProperty(new Event("keydown"), "target", { value: cancelled.stop }))
        cancelled.doc.dispatchEvent(new Event("keyup"))
        yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 5)))
        cancelled.press()
        cancelled.end()
        expect(cancelled.doc.activeElement).toBe(cancelled.heading)
        yield* cancelled.leave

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
        yield* tapped.leave
      }
    }).pipe(Effect.provide(panes)),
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
      const mounted = yield* mounting
      yield* run(side, Object.assign(new EventTarget(), { ownerDocument: doc, contains: (node: unknown) => node === at[had] }), mounted.signal)
      yield* run(find(side, (node) => node.tag === "h2")!, at.name, mounted.signal)
      doc.activeElement = at[then]
      if (then === "elsewhere") doc.dispatchEvent(new Event("focusin"))
      at.stop.isConnected = at.back.isConnected = false
      for (const told of watching) told()
      expect(doc.activeElement, had + " to " + then).toBe(at[to])
      yield* mounted.left
    }
  }).pipe(Effect.provide(panes)),
)

const ask = { question: "This publishes a package.", command: "npm publish", recommended: "Yes, run it once", others: ["No, don't run it"] }
/** How many of the drawn buttons give an answer or start work. */
const answersIn = (node: Drawn): number => ("data-answer" in node.attributes ? 1 : 0) + node.children.reduce((sum, child) => sum + (child._tag === "Element" ? answersIn(child) : 0), 0)

/** The answers in what `node` connects, one below the other, and how to press one at a time, in
 * milliseconds from when they came. No element has a real place here, so each test says where the browser
 * would put it. */
const pressing = (node: Drawn, watching: ReadonlySet<() => void>) =>
  Effect.gen(function* () {
    const clock = vi.spyOn(performance, "now").mockReturnValue(10_000)
    frames = []
    const dialogs: Array<object> = []
    const doc = Object.assign(new EventTarget(), { body: {}, activeElement: {}, querySelectorAll: () => dialogs })
    /** What scrolls: the inbox, or the dock itself. */
    const inbox = node.attributes.class !== "composer-area"
    const made = (asks: string, top: number) => {
      const field = { name: "question", value: asks, matches: () => true }
      const answer = {
        isConnected: true, matches: () => true, ownerDocument: doc, addEventListener: () => {}, removeEventListener: () => {}, compareDocumentPosition: (other: unknown) => answers.indexOf(other as typeof answer) > answers.indexOf(answer) ? 4 : 2,
        top, tall: 32, field, form: { elements: [field] }, getAttribute: () => "", closest: () => answer, contains: (other: unknown) => other === answer,
        getBoundingClientRect: () => ({ left: 0, right: 300, top: answer.top, bottom: answer.top + answer.tall, height: answer.tall }),
      }
      return answer
    }
    type Made = ReturnType<typeof made>
    const answers: Array<Made> = []
    const place = made("first", 0)
    answers.push(place)
    /** The page holds the answers that are on it now, as it does once it has drawn them. */
    const heldNow = new Map<Made, AbortController>()
    const holds = Effect.runSyncWith(yield* Effect.context<Scope.Scope | Effect.Services<ReturnType<typeof hold>>>())
    const drawnAnswer = find(node, ({ attributes }) => "data-answer" in attributes)!
    const holdAnswers = () => {
      for (const [answer, gone] of heldNow) if (!answers.includes(answer)) {
        gone.abort()
        heldNow.delete(answer)
      }
      for (const answer of answers) if (!heldNow.has(answer)) {
        const gone = new AbortController()
        heldNow.set(answer, gone)
        holds(hold(drawnAnswer, answer, gone.signal))
      }
    }
    holdAnswers()
    const box = { isConnected: true, ownerDocument: doc, scrollTop: 0, scrollHeight: 2000, clientHeight: 500, contains: () => true, getBoundingClientRect: () => ({ right: 500 }), children: answers }
    const list = Object.assign(new EventTarget(), box, { closest: () => null })
    const around = Object.assign(new EventTarget(), box)
    const scroller = inbox ? around : list
    const mounted = yield* mounting
    if (inbox) yield* run(find(node, ({ attributes }) => attributes.class === "welcome plans inbox")!, list, mounted.signal)
    yield* Effect.forkScoped(run(node, scroller, mounted.signal), { startImmediately: true })
    const send = (type: string, at: number, about: object, target: object) => {
      const event = Object.defineProperties(Object.assign(new Event(type, { cancelable: true }), { clientX: 10, clientY: 10 }, about), { target: { value: target }, timeStamp: { value: 10_000 + at } })
      clock.mockReturnValue(10_000 + at)
      holdAnswers()
      doc.dispatchEvent(event)
      scroller.dispatchEvent(event)
      return !event.defaultPrevented
    }
    return {
      place, answers, made, scroller, dialogs,
      /** Whether a press that begins at `down` and ends at `up` gives the answer. */
      press: (down: number, up = down + 50, target: object = place) => {
        send("pointerdown", down, {}, target)
        send("pointerup", up, {}, target)
        return send("click", up, { detail: 1 }, target)
      },
      /** The click of a key or a screen reader. */
      click: (at: number, target: object = place) => send("click", at, { detail: 0 }, target),
      /** Whether a key does at `at` what it does by itself. */
      key: (at: number, about: object, target: object = {}) => send("keydown", at, about, target),
      /** At `at`, elements came or went, and the answer now stands at `top`. */
      redraw: (at: number, top = place.top) => {
        clock.mockReturnValue(10_000 + at)
        place.top = top
        holdAnswers()
        for (const told of watching) told()
      },
      /** The browser draws at `at`. */
      draws: (at: number) => {
        clock.mockReturnValue(10_000 + at)
        holdAnswers()
        for (const draw of frames.splice(0)) draw()
      },
      /** At `at`, the list is scrolled by `by`, and the answers go the other way. The page may hear of it `later`. */
      scroll: (at: number, by: number, later = false) => {
        clock.mockReturnValue(10_000 + at)
        scroller.scrollTop += by
        for (const answer of answers) answer.top -= by
        holdAnswers()
        if (!later) scroller.dispatchEvent(new Event("scroll"))
      },
      /** What the person does at `at`, such as turn the wheel. */
      does: (at: number, type: string, about: object = {}) => {
        clock.mockReturnValue(10_000 + at)
        scroller.dispatchEvent(Object.assign(new Event(type), about))
      },
      doc,
      leave: Effect.andThen(Effect.sync(() => clock.mockRestore()), mounted.left),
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
        yield* answer.leave
      }
    }).pipe(Effect.provide(panes)),
  )
}

it.effect("holds back a press on an inbox answer that moved up to where another was", () =>
  Effect.gen(function* () {
    const watching = yield* watched
    const waits = { ...thread, ask, askedAt: 1 }
    const inbox = yield* (yield* drawing(fakeThreads(new Set(), waits, () => false, { layout: "sidebar", threads: [waits] }), "thread fresh"))("/inbox")
    expect(answersIn(inbox)).toBe(2)
    const answer = yield* pressing(inbox, watching)
    expect([answer.press(100), answer.press(700)]).toEqual([false, true])
    answer.redraw(5000, -200)
    expect([answer.press(5010), answer.press(4990, 5700), answer.press(5700)]).toEqual([false, false, true])
    yield* answer.leave
  }).pipe(Effect.provide(panes)),
)

const scrolled = Effect.gen(function* () {
  const watching = yield* watched
  const waits = { ...thread, ask, askedAt: 1 }
  const inbox = yield* (yield* drawing(fakeThreads(new Set(), waits, () => false, { layout: "sidebar", threads: [waits] }), "thread fresh"))("/inbox")
  const answer = yield* pressing(inbox, watching)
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
    yield* answer.leave
  }).pipe(Effect.provide(panes)),
)

it.effect("holds back a press on an inbox answer that slid down as the list got shorter", () =>
  Effect.gen(function* () {
    const answer = yield* scrolled
    // The last item went, and the browser scrolls back by as much, even while the wheel still turns.
    answer.does(4990, "wheel")
    answer.scroller.scrollHeight -= 250
    answer.scroll(5000, -250)
    expect([answer.press(5010), answer.press(5500), answer.press(5610)]).toEqual([false, false, true])
    yield* answer.leave
  }).pipe(Effect.provide(panes)),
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
      answer.key(at, { key })
      answer.scroll(at + 20, 100)
      expect(answer.press(at + 60), key).toBe(true)
    }
    // Any other key scrolls nothing.
    answer.key(13_000, { key: "Enter" })
    answer.scroll(13_020, -100)
    expect(answer.press(13_060)).toBe(false)
    yield* answer.leave
  }).pipe(Effect.provide(panes)),
)

const guarded = (name: string, does: (answer: Effect.Success<typeof scrolled>) => void) =>
  it.effect(name, () => Effect.gen(function* () {
    const answer = yield* scrolled
    answer.draws(1500)
    answer.draws(1600)
    does(answer)
    yield* answer.leave
  }).pipe(Effect.provide(panes)))

guarded("holds back a press after an item went and another came, which the browser's own scroll makes look like the wheel", (answer) => {
  answer.answers.push(answer.made("second", 310), answer.made("third", 620))
  answer.redraw(2000)
  answer.draws(2100)
  answer.draws(2200)
  // At once: the first went, one came at the end, and the scroll went along. The room is the same.
  const [, second, third] = answer.answers
  answer.does(4990, "wheel")
  answer.answers.splice(0, 1)
  answer.answers.push(answer.made("fourth", 930))
  answer.scroll(5000, 310, true)
  answer.redraw(5000)
  expect([answer.press(5030, 5040, second), answer.press(5500, 5510, second), answer.press(5610, 5620, second)]).toEqual([false, false, true])
  // The browser scrolls only as it draws, after the page heard that the list is another one.
  answer.draws(5700)
  answer.draws(5800)
  answer.answers.splice(0, 1)
  answer.answers.push(answer.made("fifth", 930))
  answer.redraw(8000)
  answer.does(8005, "wheel")
  answer.scroll(8010, 310)
  expect([answer.press(8030, 8040, third), answer.press(8620, 8630, third)]).toEqual([false, true])
  // Once that is drawn, the person's scrolling counts as theirs again.
  answer.draws(8700)
  answer.draws(8800)
  answer.does(9000, "wheel")
  answer.scroll(9010, -40)
  expect(answer.press(9020, 9030, third)).toBe(true)
})

guarded("holds back a press on an answer whose request changed in its place, or that another stands for", (answer) => {
  expect(answer.press(2000)).toBe(true)
  // Nothing told the page of it.
  answer.place.field.value = "another"
  expect([answer.press(5000), answer.press(5700)]).toEqual([false, true])
  // The same place and words, but another element.
  const other = answer.made("another", answer.place.top)
  answer.answers.splice(0, 1, other)
  expect([answer.press(8000, 8010, other), answer.press(8700, 8710, other)]).toEqual([false, true])
})

guarded("holds back a press on an answer that nothing keeps track of, once", (answer) => {
  const unknown = answer.made("unknown", 0)
  expect([answer.press(5000, 5010, unknown), answer.click(5300, unknown), answer.press(5700, 5710, unknown)]).toEqual([false, false, true])
})

guarded("holds back a press on an answer that crept there", (answer) => {
  for (let at = 2000; at < 2400; at += 10) answer.redraw(at, answer.place.top + 0.9)
  expect([answer.press(2410), answer.press(3100)]).toEqual([false, true])
})

guarded("holds back a press on an answer that stood behind what the last press closed", (answer) => {
  answer.place.top = 0
  answer.redraw(2000)
  const button = {}
  answer.press(5000, 5010, button)
  expect([answer.press(5200), answer.press(5400)]).toEqual([false, true])
  // A finger that only scrolled there pressed nothing.
  answer.does(7000, "touchmove")
  expect(answer.press(7010)).toBe(true)
})

guarded("presses an answer once for an Enter that is held down", (answer) => {
  expect([false, true].map((repeat) => answer.key(5000, { key: "Enter", repeat }, answer.place))).toEqual([true, false])
  expect(answer.key(5000, { key: "Enter", repeat: true })).toBe(true)
})

it.live("holds back a press on an answer after the dialog over it closed", () =>
  Effect.gen(function* () {
    const answer = yield* scrolled
    answer.dialogs.push({ getClientRects: () => [{}] })
    answer.doc.dispatchEvent(new Event("focusin"))
    answer.draws(9000)
    answer.dialogs.pop()
    yield* Effect.sleep("120 millis")
    expect([answer.press(9100), answer.press(9700)]).toEqual([false, true])
    yield* answer.leave
  }).pipe(Effect.provide(panes)),
)

it.effect("says of one inbox item at most that it held a press back, until an answer is sent", () =>
  Effect.gen(function* () {
    yield* watched
    const waits = ["a1", "a2"].map((id) => ({ ...thread, id, ask, askedAt: 1 }))
    const draw = yield* drawing(fakeThreads(new Set(), waits[0]!, () => false, { layout: "sidebar", threads: waits }), "thread fresh")
    const itemsIn = (page: Drawn) => waits.map(({ id }) => find(page, (node) => node.attributes["aria-labelledby"] === "ask-" + id)!)
    const says = (page: Drawn) => itemsIn(page).map((item) => textOf(item).includes("only just appeared"))
    let page = yield* draw("/inbox")
    expect(says(page)).toEqual([false, false])
    for (const [index, now] of [[0, [true, false]], [1, [false, true]]] as const) {
      const held = Object.defineProperty(new Event("click", { cancelable: true }), "target", { value: { closest: () => ({}) } })
      held.preventDefault()
      const hold = itemsIn(page)[index]!.on.click!(held)
      if (Effect.isEffect(hold)) yield* hold
      page = yield* draw("/inbox", page)
      expect(says(page)).toEqual(now)
    }
    const sent = find(page, (node) => node.attributes.class === "welcome plans inbox")!.on.submit!(new Event("submit"))
    if (Effect.isEffect(sent)) yield* sent
    expect(says(yield* draw("/inbox", page))).toEqual([false, false])
  }).pipe(Effect.provide(panes)),
)

it.effect("also marks the buttons that try again and that fix a merge", () =>
  Effect.gen(function* () {
    yield* watched
    for (const over of [{ state: "failed" as const, failure: "It broke." }, { worktree: { branch: "builder/a1", state: "held" as const, detail: "It conflicts with main in src/app.ts." } }]) {
      const page = yield* (yield* drawing(fakeThreads(new Set(), { ...thread, ...over })))("/t/a1")
      expect(answersIn(find(paneOf(page, "main"), (node) => node.attributes.class === "composer-area")!), JSON.stringify(over)).toBe(1)
    }
  }).pipe(Effect.provide(panes)),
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
        const pane = Object.assign(new EventTarget(), { ownerDocument: doc, closest: () => null, contains: (node: unknown) => node === tapped || node === heading })
        const mounted = yield* mounting
        yield* hold(find(paneOf(page, name), (node) => /^h[12]$/.test(node.tag))!, heading, mounted.signal)
        yield* run(paneOf(page, name), pane, mounted.signal)
        pane.dispatchEvent(Object.defineProperty(new Event("click"), "target", { value: tapped }))
        tapped.isConnected = false
        doc.activeElement = doc.body
        yield* Effect.forkScoped(run(dockIn(page), Object.assign(new EventTarget(), { ownerDocument: doc, scrollTop: 0, children: [], closest: () => pane }), mounted.signal), { startImmediately: true })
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
        yield* mounted.left
      }
    }).pipe(Effect.provide(panes)),
  )
}

it.effect("stops the crew of a commander that rests at Escape, unless its message box has unsent words", () => Effect.gen(function* () {
  yield* watched
  for (const [state, words, on, stops] of [
    ["done", "Then test", "field", false], ["done", "Then test", "mode", false], ["done", " \n", "field", true], ["done", "", "field", true], ["done", "Then test", "body", true],
    ["running", "Then test", "field", true],
  ] as const) {
    const lead = { ...thread, state, helpers: 2 }
    const page = yield* Effect.flatMap(drawing(fakeThreads(new Set(), lead)), (draw) => draw("/t/a1"))
    const [mounted, body] = [yield* mounting, {} as object]
    const inside = (name: string) => ({ name, isConnected: true, matches: () => false, closest: () => null, click: vi.fn() })
    const [stop, mode] = [inside("stop"), inside("mode")]
    const doc = Object.assign(new EventTarget(), { body, activeElement: body, querySelectorAll: () => [], querySelector: () => null })
    const field = Object.assign(new Control(), { ownerDocument: doc, isConnected: true, closest: () => ({}), matches: () => true, focus: () => {} })
    field.value = words
    const contains = (node: unknown) => ([stop, mode, field] as ReadonlyArray<unknown>).includes(node)
    const section = { contains, closest: () => null }
    Object.assign(body, { contains: () => true, matches: () => false })
    const area = Object.assign(new EventTarget(), { ownerDocument: doc, children: [], contains, closest: () => section })
    const dock = find(paneOf(page, "main"), (node) => node.attributes.class === "composer-area")!
    yield* hold(find(dock, ({ tag }) => tag === "textarea")!, field, mounted.signal)
    yield* hold(find(dock, (node) => node.tag === "button" && node.attributes.form === "main-stop" && textOf(node).startsWith("Stop"))!, stop, mounted.signal)
    yield* Effect.forkScoped(run(dock, area, mounted.signal), { startImmediately: true })
    doc.activeElement = { field, mode, body }[on]
    doc.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape" }))
    expect(stop.click.mock.calls.length, JSON.stringify([state, words, on])).toBe(stops ? 1 : 0)
    yield* mounted.left
  }
}).pipe(Effect.provide(panes)))
