import { held } from "../../design"
/** Calls `look` whenever elements of `area` come or go. */
export const whenChanged = (area: Element, look: (records: ReadonlyArray<MutationRecord>) => void, signal: AbortSignal) => {
  const changed = new MutationObserver(look)
  changed.observe(area, { childList: true, subtree: true, characterData: true })
  signal.addEventListener("abort", () => changed.disconnect())
}

/** How long, in milliseconds, an answer has to stand in its place before it can be given. */
export const moment = 600
/** The answers of a list, for `standsIn`. Make it in the `state` of the component that draws what scrolls them, and
 * put `on` on that element. */
export const answersOf = () => {
  const parts = held()
  let heard: Heard | undefined
  return {
    parts,
    /** Marks a button that answers a request or starts work. `asked` tells two requests with the same words apart. */
    answering: (asked: string | number = "") => ({ "data-answer": String(asked), ref: parts.ref() }),
    on: {
      pointerdown: (event: PointerEvent) => heard?.pointerdown(event),
      // While the scrollbar is dragged, the page hears no pointer.
      pointermove: () => heard?.pointermove(),
      scroll: () => heard?.scroll(),
    },
    hear: (now: Heard, signal: AbortSignal) => {
      heard = now
      signal.addEventListener("abort", () => { if (heard === now) heard = undefined })
    },
  }
}
export type Answers = ReturnType<typeof answersOf>
interface Heard { readonly pointerdown: (event: PointerEvent) => void; readonly pointermove: () => void; readonly scroll: () => void }
/** What is said when it holds a press back. */
export const heldPress = "This only just appeared here, so nothing was sent. Press again."

/** What an answer's button would send now. What the person writes or chooses isn't in it. */
const sends = (answer: Element) => JSON.stringify([answer.getAttribute("data-answer"),
  ...Array.from((answer as HTMLButtonElement).form?.elements ?? []).flatMap((field) => field.matches("input[type='hidden']") ? [[(field as HTMLInputElement).name, (field as HTMLInputElement).value]] : [])])
/** Where an answer stands on screen, for which request, and since when. */
interface Standing {
  readonly sends: string
  readonly x: number
  readonly y: number
  readonly since: number
  /** Where it was seen last, and since when it hasn't moved at all. */
  readonly rest: { readonly y: number; readonly since: number }
}
const standsAt = (sends: string, x: number, y: number): Standing => {
  const since = performance.now()
  return { sends, x, y, since, rest: { y, since } }
}
interface Pressed { readonly at: number; readonly x: number; readonly y: number; readonly target: Node }
interface Region { readonly list: Element; readonly check: () => void; readonly renew: () => void; readonly doubt: () => void }
interface Guard {
  readonly regions: Set<Region>
  readonly standing: WeakMap<Element, Standing>
  /** When a key that scrolls or moves the focus was last pressed. */
  key: number
}
const guards = new WeakMap<Document, Guard>()
/** Holds back a press on any answer of the page, unless it is known that for the last moment the same
 * answer stood there for the same request, or came there only by the person's own scrolling. It stays as
 * long as the page does, so a press between two drawings is held too. */
export const guardOf = (doc: Document): Guard => {
  const known = guards.get(doc)
  if (known) return known
  const standing = new WeakMap<Element, Standing>()
  const guard: Guard = { regions: new Set(), standing, key: -Infinity }
  guards.set(doc, guard)
  /** The press that is making a click, and the one before it. */
  let [down, done, before] = [undefined, undefined, undefined] as [Pressed | undefined, Pressed | undefined, Pressed | undefined]
  const checkAll = () => guard.regions.forEach((region) => region.check())
  const renewAll = () => guard.regions.forEach((region) => region.renew())

  // ADEPTUS-WORKAROUND: @adeptus/ui doesn't tell which of its layers are open, so this searches the page.
  /** While a dialog covers the page, nobody sees an answer behind it. Its closing brings them all. A card and a menu
   * have the role of one, and leave the page in sight. */
  const covered = () => Array.from(doc.querySelectorAll("[role='dialog']:not(.hover-card, .menu), [role='alertdialog']")).some((dialog) => dialog.getClientRects().length > 0)
  let covering = false
  const cover = () => {
    if (covering || !covered()) return
    covering = true
    const wait = () => setTimeout(() => {
      if (covered()) return void wait()
      covering = false
      renewAll()
    }, 50)
    wait()
  }
  // ADEPTUS-WORKAROUND: `on` can't hear the document, and it can't capture. These have to hear a press before
  // anything on the page does, and also between two drawings.
  doc.addEventListener("focusin", cover)
  doc.addEventListener("visibilitychange", renewAll)

  doc.addEventListener("pointerdown", (event) => {
    before = done
    down = { at: event.timeStamp, x: event.clientX, y: event.clientY, target: event.target as Node }
    cover()
    // A press can come before the browser tells of a move.
    checkAll()
  }, { capture: true })
  doc.addEventListener("pointerup", () => { done = down }, { capture: true })
  doc.addEventListener("pointercancel", () => { down = undefined })
  doc.addEventListener("keydown", (event) => {
    const { key, target, repeat } = event
    const on = (selector: string) => (target as Partial<Element>).closest?.(selector)
    // Each repeat of a held Enter would press the button again, whatever it asks by then.
    if (repeat && key === "Enter" && on("[data-answer]")) event.preventDefault()
    // In a text these keys move the caret, on a choice they go to the next one, and Space presses a button.
    if (key === "Tab" || /^(Arrow(Up|Down)|Page(Up|Down)|Home|End| )$/.test(key) && !on("input, textarea, select, [contenteditable], [role='radio']" + (key === " " ? ", button, a" : ""))) guard.key = performance.now()
  }, { capture: true })
  doc.addEventListener("click", (event) => {
    const answer = (event.target as Partial<Element>).closest?.("[data-answer]")
    if (!answer) return
    for (const region of guard.regions) if (region.list.contains(answer)) region.check()
    const stands = standing.get(answer)
    // One that no region knows is held once, and can be given a moment later.
    if (stands?.sends !== sends(answer)) standing.set(answer, standsAt(sends(answer), 0, 0))
    // A key's click, and most screen readers', has no pointer behind it.
    const pressed = event.detail > 0
    const at = pressed ? down?.at ?? event.timeStamp : event.timeStamp
    const { left, right, top, bottom } = answer.getBoundingClientRect()
    /** The last press was on something else, in the place that the answer has now, such as a menu that it closed. */
    const uncovered = pressed && before !== undefined && at - before.at < moment && !answer.contains(before.target) &&
      before.x >= left && before.x <= right && before.y >= top && before.y <= bottom
    if (uncovered || at - standing.get(answer)!.since < moment) event.preventDefault()
  }, { capture: true })
  doc.addEventListener("click", () => { down = undefined })
  return guard
}
/** Whether a click was one on an answer that the guard held back. */
export const isHeld = (event: Event) => event.defaultPrevented && (event.target as Element).closest("[data-answer]") !== null

/** Answers whether what scrolls `scroller` now is the person: their wheel, finger, key or its scrollbar, or
 * what still runs on from that, as after a flick, which sends nothing but scrolls. */
const scrollOf = (scroller: Element, guard: Guard, signal: AbortSignal) => {
  let [input, ran, bar] = [-Infinity, -Infinity, false]
  const own = () => {
    const now = performance.now()
    return bar || now - Math.max(input, guard.key) < 200 || now - ran < 150
  }
  const moves = () => { input = performance.now() }
  // ADEPTUS-WORKAROUND: `on` can't be passive, and the scrolling of a phone would wait for a listener that isn't.
  scroller.addEventListener("wheel", moves, { passive: true, signal })
  scroller.addEventListener("touchmove", moves, { passive: true, signal })
  return {
    own,
    pointerdown: ({ clientX, pointerType, target }: PointerEvent) => {
      bar = target === scroller && pointerType === "mouse" && scroller.getBoundingClientRect().right - clientX < 18
    },
    pointermove: () => { bar = false },
    scrolled: () => { if (own()) ran = performance.now() },
  }
}
/** Tells the guard where the `answers` of `list` stand, which scrolls in `scroller`. An answer that moved
 * begins its moment again, whatever moved it. It keeps it only when nothing but the person's scrolling can
 * have: they do scroll, it moved by just as much, and everything in the list is still the same, for the
 * same requests, in the same order, place and size. A list that did change stays in doubt until the browser
 * has drawn it, since only then does it correct the scroll. Answers with what to call when the list shows
 * again. */
export const standsIn = (list: Element, scroller: Element, { parts, hear }: Answers, signal: AbortSignal) => {
  const guard = guardOf(list.ownerDocument)
  const { own, pointerdown, pointermove, scrolled } = scrollOf(scroller, guard, signal)
  const look = () => {
    const screen = window.visualViewport
    const scrolled = scroller.scrollTop
    const answers = parts.all().map((answer) => {
      // Its middle: a button shrinks a little while it is pressed.
      const { left, right, top, bottom } = answer.getBoundingClientRect()
      return { answer, sends: sends(answer), x: (left + right) / 2 - (screen?.offsetLeft ?? 0), y: (top + bottom) / 2 - (screen?.offsetTop ?? 0) }
    })
    return {
      scrolled, answers,
      // What the person's scrolling leaves as it is: each part, and its numbers.
      parts: [
        ...answers.map(({ answer, sends, x, y }) => ({ part: answer, sends, is: [x, y + scrolled] })),
        ...Array.from(list.children, (part) => {
          const { top, height } = part.getBoundingClientRect()
          return { part, sends: "", is: [top + scrolled, height] }
        }),
        { part: scroller, sends: "", is: [scroller.scrollHeight, scroller.clientHeight, screen?.offsetLeft ?? 0, screen?.offsetTop ?? 0, screen?.scale ?? 1] },
      ],
    }
  }
  let last = look()
  let doubted: object | undefined
  const doubt = () => {
    const [mine, began] = [{}, performance.now()]
    doubted = mine
    const drawn = (frames: number) => requestAnimationFrame(() => {
      if (doubted !== mine || signal.aborted) return
      if (frames > 1 || performance.now() - began < 100) return void drawn(frames - 1)
      check()
      if (doubted === mine) doubted = undefined
    })
    drawn(2)
  }
  const check = () => {
    const [before, now] = [last, last = look()]
    const same = now.parts.length === before.parts.length && now.parts.every(({ part, sends, is }, index) => {
      const was = before.parts[index]!
      return part === was.part && sends === was.sends && is.every((value, at) => Math.abs(value - was.is[at]!) <= 1)
    })
    if (!same) doubt()
    // Only what is known to be the person's.
    const by = same && !doubted && own() ? now.scrolled - before.scrolled : 0
    for (const { answer, sends, x, y } of now.answers) {
      const stood = guard.standing.get(answer)
      const time = performance.now()
      const rest = stood && Math.abs(y - stood.rest.y) < 0.5 ? stood.rest : { y, since: time }
      // Measured from where it last stood still for a moment, so that no slow drift adds up unseen. A few
      // pixels bring no other answer under a finger: a scroll that runs out leaves some, and so does a press.
      const stands = stood && time - rest.since >= moment ? { ...stood, y: rest.y + by } : stood
      const stays = stands !== undefined && stands.sends === sends && Math.abs(x - stands.x) <= 4 && Math.abs(y + by - stands.y) <= 4
      guard.standing.set(answer, stays ? { ...stands, y: stands.y - by, rest } : standsAt(sends, x, y))
    }
  }
  const renew = () => {
    last = look()
    for (const { answer, sends, x, y } of last.answers) guard.standing.set(answer, standsAt(sends, x, y))
  }
  renew()
  const region = { list, check, renew, doubt }
  guard.regions.add(region)
  signal.addEventListener("abort", () => guard.regions.delete(region))
  whenChanged(list, (records) => {
    // What went and came back can have moved the scroll too.
    if (records.some(({ type }) => type === "childList")) doubt()
    check()
  }, signal)
  const sized = new ResizeObserver(check)
  sized.observe(list)
  sized.observe(scroller)
  signal.addEventListener("abort", () => sized.disconnect())
  hear({ pointerdown, pointermove, scroll: () => { scrolled(); check() } }, signal)
  for (const name of ["scroll", "resize"]) {
    window.addEventListener(name, check, { passive: true, signal })
    window.visualViewport?.addEventListener(name, check, { passive: true, signal })
  }
  return renew
}
