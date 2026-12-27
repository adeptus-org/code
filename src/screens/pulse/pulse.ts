import { Effect, Match } from "effect"
import { Page } from "@adeptus/core/web"
import { heldReason, took } from "../../model/groups"
import { Tooltip, unseen } from "../../design"
import { withBack } from "../../model/limits"
import { LiveFeed } from "../../model/turn"
import type { Act, Pulse, Pulses, ThreadSummary } from "../../model/threads"
import { counted } from "../parts/files"
import { threadHref } from "../parts/links"
import { Room } from "../parts/room"
import { ageOf, sentAt } from "../parts/times"

/** Why a helper's health is what it is, with the time that belongs to it. */
const healthReason = ({ now, health: { word, reason, at, limit } }: Pulse) => {
  const age = at === undefined ? "" : ageOf(now - at)
  if (limit) return withBack(reason, limit, now).replace(/\.$/, "")
  return Match.value(word).pipe(
    Match.whenOr("Done", "Stopped", () => reason + (at === undefined ? "" : " at " + sentAt(at))),
    Match.whenOr("Not merged", "Not finished", () => heldReason(reason).why),
    Match.when("Quiet", () => `${reason} for ${age}`),
    Match.when("Steady", () => age && `${reason} ${age} ago`),
    Match.when("Waiting", () => age ? `${age}, ${reason[0]!.toLowerCase()}${reason.slice(1)}` : reason),
    Match.orElse(() => reason),
  )
}
export const healthLine = (pulse: Pulse) => {
  const reason = healthReason(pulse)
  return pulse.health.word + (reason ? ", " + reason[0]!.toLowerCase() + reason.slice(1) : "")
}

export const strips = {
  row: { most: 12, wide: 2.5, step: 5, high: 16 }, card: { most: 33, wide: 4, step: 9, high: 30 },
  panel: { most: 36, wide: 4, step: 9, high: 30 }, now: { most: 40, wide: 4, step: 9, high: 36 },
  // Beside the commander.
  part: { most: 28, wide: 4, step: 9, high: 32 },
}
export const barHeights: Record<string, number> = { r: 0.28, c: 0.58, o: 0.58, p: 1, f: 1 }

/** Where the bars of a strip are. `tail` is how many places the wait or the silence after them takes. */
export const stripOf = ({ now, bars, count, health: { word, at } }: Pulse, size: keyof typeof strips) => {
  const { most, wide, step } = strips[size]
  const tail = word === "Quiet" ? 10 : word === "Waiting" && at !== undefined ? Math.min(10, Math.floor((now - at) / 20_000)) : 0
  const drawn = bars.slice(-(most - tail))
  const slots = drawn.length + tail
  return { drawn, tail, slots, first: count - drawn.length, width: slots * step - (step - wide) }
}

/** A helper's newest actions, a bar for each. While it waits, a dot follows for every 20 seconds. When
 * it is quiet, a flat line does. Nothing is drawn for a helper that did nothing yet. `named` when what
 * is around it says how the helper is doing. */
export const pulseStrip = (ui: Page.TemplateUI, pulse: Pulse, size: keyof typeof strips, named = false) => {
  const { wide, step, high } = strips[size]
  const { drawn, tail, slots, first, width } = stripOf(pulse, size)
  if (slots === 0) return []
  const middle = String(high / 2)
  return [ui.svg("svg", { class: "pulse", ...(named ? { "aria-hidden": "true" } : { role: "img", "aria-label": healthLine(pulse) }), width: String(width), height: String(high), viewBox: `0 0 ${width} ${high}` },
    ...Array.from(drawn, (bar, index) => {
      const tall = barHeights[bar]! * high
      // Its number in all that the helper did, so that a bar keeps its element while newer ones push it left.
      return ui.svg("rect", { key: String(first + index), "data-bar": bar, y: String((high - tall) / 2), width: String(wide), height: String(tall), rx: String(wide / 2), style: `transform: translateX(${index * step}px)` })
    }),
    ...(pulse.health.word === "Quiet" ? [ui.svg("rect", { key: "flat", "data-bar": "flat", x: String(drawn.length * step - 1), y: String(high / 2 - 0.75), width: String(width - drawn.length * step + 1), height: "1.5" })]
      : Array.from({ length: tail }, (_, index) => ui.svg("circle", { key: "dot" + index, cx: String((drawn.length + index) * step + wide / 2), cy: middle, r: "1.3" }))))]
}

/** The card of one bar: a line on what it was, the error of a check, and a line on when. */
interface BarWords {
  readonly verb: string
  readonly code: string
  /** Whether `code` is a file, whose name at its end matters most. */
  readonly file?: boolean
  readonly name?: string
  readonly end?: { readonly word: string; readonly bad: boolean } | undefined
  readonly lines?: { readonly added: number; readonly removed: number } | undefined
  readonly error?: string | undefined
  readonly when: ReadonlyArray<string>
  /** A file or a command at the end of `when`. */
  readonly after?: string | undefined
}
const ordinal = (count: number) => count + Match.value(new Intl.PluralRules("en", { type: "ordinal" }).select(count)).pipe(
  Match.when("one", () => "st"), Match.when("two", () => "nd"), Match.when("few", () => "rd"), Match.orElse(() => "th"))

const actWords = ({ kind, ok, verb = "", code, at, took: lasted, added = 0, removed = 0, error, times = 0, outside = 0 }: Act, now: number): BarWords => {
  const time = [
    ...(at === undefined || ok === undefined ? [] : [sentAt(at)]),
    ...(ok === undefined ? (at === undefined ? [] : [`${ageOf(now - at)} so far`]) : lasted === undefined ? [] : [lasted < 0.5 ? "under 1 s" : took(lasted)]),
  ].join(", ")
  return {
    verb, code, error, file: kind === "change" || /\bread(?:ing)?$/i.test(verb),
    end: ok === undefined ? undefined : kind === "check" ? { word: ok ? "passed" : "failed", bad: !ok }
      // Its bar isn't rose either. One that its turn's end cut short has no end of its own.
      : !ok && !verb && code ? { word: lasted === undefined ? "didn't finish" : "failed", bad: false } : undefined,
    lines: added || removed ? { added, removed } : undefined,
    when: [time, ...(times > 1 ? [ordinal(times) + " time with this error"] : []), ...(outside ? [`Its brief doesn't name ${outside === 1 ? "this file" : `${outside} of these files`}`] : [])].filter(Boolean),
  }
}

/** The wait or the silence at the end of a strip, as one piece. */
const tailWords = ({ now, health: { word, reason, at } }: Pulse, last: Act | undefined): BarWords => {
  const since = at === undefined ? "" : "Since " + sentAt(at)
  const age = at === undefined ? "" : ageOf(now - at)
  return Match.value(word).pipe(
    Match.when("Quiet", () => {
      const did = Match.value(last).pipe(
        Match.when({ kind: "change" }, () => "changing"), Match.when({ verb: "Read" }, () => "reading"),
        Match.when({ verb: undefined, code: (code) => code !== "" }, () => "running"), Match.orElse(() => undefined))
      return { verb: "No action for " + age, code: "", when: [since + (did ? ", after " + did : "")], after: did && last?.code }
    }),
    // The name of the thread it waits for stands out. Other reasons are plain words.
    Match.orElse(() => {
      const plain = /^For (?:an answer|an approval|the checks|background commands)$|^To start$/.test(reason)
      return { verb: "Waiting " + (plain ? reason[0]!.toLowerCase() + reason.slice(1) : "for"), code: "", ...(!plain && { name: reason.replace(/^For /, "") }), when: [[since, age].filter(Boolean).join(", ")] }
    }),
  )
}

const barCard = (ui: Page.TemplateUI, { verb, code, file, name, end, lines, error, when, after }: BarWords) => {
  const what = [...(verb ? [verb] : []), ...(code ? [ui.el("code", {}, ...(file ? code.split(/(?<=\/)/).flatMap((part, index) => index ? [ui.el("wbr", {}), part] : [part]) : [code]))] : []), ...(name ? [ui.el("b", {}, name)] : [])]
  return [
    ui.el("span", { class: "bar-what", ...(file && { "data-file": "" }) }, ui.el("span", {}, ...what.flatMap((part, index) => index ? [" ", part] : [part])),
      // Outside the words, which are cut after two lines.
      ...(end ? [ui.el("span", { class: "bar-end", ...(end.bad && { "data-bad": "" }) }, end.word)] : []), ...(lines ? counted(ui, lines.added, lines.removed) : [])),
    ...(error ? [ui.el("code", { class: "bar-error" }, error)] : []),
    ...(when.length ? [ui.el("small", {}, when.join(". "), ...(after ? [" ", ui.el("code", {}, after)] : []))] : []),
  ]
}
const barSaid = ({ verb, code, name = "", end, lines, error = "", when, after = "" }: BarWords) => [
  [verb, code, name, end?.word].filter(Boolean).join(" ") + (lines ? `, ${lines.added} added, ${lines.removed} removed` : ""), error.replace(/\.$/, ""), when.join(". ") + (after && " " + after)].filter(Boolean).join(". ")

/** Reads what the bars were while someone points at one, and again as the helper goes on. */
const readBars = Page.ref<HTMLElement, { readonly id: string }>()((_, { id }) =>
  Effect.flatMap(LiveFeed, ({ readActs }) => readActs(id).pipe(Effect.andThen(Effect.sleep("2 seconds")), Effect.forever)))

/** A helper's pulse, whose bars say what they were. It is one stop for the keyboard, and a link to the
 * action in its thread. On a phone, that thread lists them, and there it is only a picture. */
export const PulseBars = Page.component(
  {
    uses: { feed: LiveFeed, room: Room },
    follows: ({ feed, room }) => ({ read: feed.acts, room }),
    state: () => ({
      // The number of the action, or the wait after them all.
      at: undefined as number | "tail" | undefined, open: false, moved: false,
    }),
  },
  ({ id, title, pulse, size }: { readonly id: string; readonly title: string; readonly pulse: Pulse; readonly size: "card" | "panel" | "now" | "part" }, _services, ui, { read, room }) => {
    const { at, open, moved } = ui.state.value
    const { step, wide } = strips[size]
    const { drawn, tail, slots, first, width } = stripOf(pulse, size)
    if (room === "phone") return ui.el("span", { class: "bars" }, ...pulseStrip(ui, pulse, size))
    const index = at === "tail" ? (tail ? drawn.length : -1) : at === undefined ? -1 : at - first
    // One that left the strip takes its card with it.
    const shown = index >= 0 && index < slots
    const acts = read?.id === id ? read.acts : []
    const act = shown && typeof at === "number" ? acts.find(({ number }) => number === at) : undefined
    const words = !shown ? undefined : at === "tail" ? tailWords(pulse, acts.at(-1)) : act && actWords(act, read!.now)
    const place = `${id}-${size}-bar`
    const set = (at: number | "tail" | undefined, more: { readonly open?: boolean; readonly moved?: boolean } = {}) => ui.state.update((s) => ({ ...s, at, ...more }))
    const pieceAt = (index: number) => index >= drawn.length && tail ? "tail" as const : first + Math.max(0, Math.min(drawn.length - 1, index))
    const point = (event: PointerEvent) => Effect.suspend(() => {
      const link = event.currentTarget
      if (event.pointerType === "touch" || !(link instanceof Element)) return Effect.void
      const { left, width: across } = link.getBoundingClientRect()
      const next = pieceAt(Math.floor(((event.clientX - left) / across * width + (step - wide) / 2) / step))
      return next === ui.state.value.at ? Effect.void : set(next, { moved: false })
    })
    const keys = (event: KeyboardEvent) => Effect.suspend(() => {
      const now = Math.max(0, index)
      const last = drawn.length - (tail ? 0 : 1)
      const to = Match.value(event.key).pipe(
        Match.when("ArrowLeft", () => Math.min(now, last) - 1), Match.when("ArrowRight", () => now + 1),
        Match.when("Home", () => 0), Match.when("End", () => last), Match.orElse(() => undefined))
      if (to === undefined || event.altKey || event.metaKey || event.ctrlKey) return Effect.void
      event.preventDefault()
      return set(pieceAt(Math.max(0, Math.min(last, to))), { open: true, moved: true })
    })
    return Tooltip(ui, {
      id: `bar-${size}-${id}`, host: "bars", class: "bar-card", open: open && words !== undefined, onOpenChange: (open) => ui.state.update((s) => ({ ...s, open })), anchor: `[id="${place}"]`,
      link: {
        href: threadHref(id, { turn: act?.turn, step: act?.step }), "aria-label": `Actions of ${title}. ${healthLine(pulse)}`,
        on: {
          pointermove: point, pointerenter: point, keydown: keys,
          pointerleave: ({ currentTarget }: Event) => currentTarget === document.activeElement ? Effect.void : set(undefined),
          focus: () => ui.state.value.at === undefined ? set(drawn.length ? first + drawn.length - 1 : "tail", { moved: false }) : Effect.void,
          blur: () => set(undefined, { open: false }),
        },
      },
      words: [
        ...(shown ? [ui.el("span", { class: "bar-at", id: place, key: "at", ref: readBars({ id }), style: `left: ${(index * step - (step - wide) / 2) / width * 100}%; width: ${(at === "tail" ? tail : 1) * step / width * 100}%` })] : []),
        ...pulseStrip(ui, pulse, size, true)],
      content: words ? barCard(ui, words) : [],
      // The tooltip describes the link once. This says what the arrows move to.
      end: [unseen(ui, moved && words ? barSaid(words) : "", true)],
    })
  },
)

/** The words that call for someone to look at a helper. */
export const unwell: ReadonlyArray<Pulse["health"]["word"]> = ["In circles", "Off its brief", "Quiet"]

/** Remembers the helper whose row has keyboard focus. Its list doesn't fold it once it is done, which
 * would drop the focus. One in a list of done helpers is there already. */
export const holding = (hold: (id: string | undefined) => Effect.Effect<void>) => ({
  focusout: ({ relatedTarget }: FocusEvent) =>
    relatedTarget instanceof Element && !relatedTarget.closest("li[data-helper]") ? hold(undefined) : Effect.void,
  focusin: ({ target }: Event) => Effect.suspend(() => {
    if (!(target instanceof HTMLElement) || !target.matches(":focus-visible")) return Effect.void
    return hold(target.closest(".disclosure, [data-done]") ? undefined : target.closest<HTMLElement>("li[data-helper]")?.dataset.helper)
  }),
})

/** The newer of what the thread list says of a helper and what the feed told since. */
export const newest = ({ id, pulse }: ThreadSummary, live: Pulses) => (live[id] && pulse && live[id].now > pulse.now ? live[id] : pulse)

/** A helper's health and its reason. */
export const healthWords = (ui: Page.TemplateUI, pulse: Pulse) =>
  ui.el("span", { class: "health", "data-health": pulse.health.word }, ui.el("b", {}, pulse.health.word), ui.el("small", {}, healthReason(pulse)))
