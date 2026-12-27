import { Effect } from "effect"
import { Page, RouterStatus } from "@adeptus/core/web"
import { held, Button, disclosure, notice, Press, spacer } from "../../design"
import { firstSentence } from "../../model/markdown"
import { goalsNow, isRun, type PlannedStep, stepNames, stepsOf } from "../../model/plan"
import { LiveFeed } from "../../model/turn"
import type { CrewView, ThreadSummary } from "../../model/threads"
import { jobName } from "../card/card"
import { type Intent, stopBeside } from "../parts/actions"
import { refusalOf } from "../parts/forms"
import { glyph } from "../parts/glyph"
import { goalCount, goalItem } from "../parts/goals"
import { threadHref } from "../parts/links"
import { spentLine } from "../parts/spent"
import { isResting, lineStill } from "../parts/standing"
import { sentAt } from "../parts/times"
import { plural, titleOf } from "../parts/words"
import { keepPlace } from "../place/back"
import { barHeights, healthWords, holding, newest, PulseBars, stripOf, strips } from "../pulse/pulse"
import { reportOf } from "./panel"
import { type CrewTabs, crewTabs } from "./tabs"

/** How many steps the crew view lists before it folds the ones that are done or haven't started. */
const unfoldedSteps = 7

/** The goals around the one a helper works on, under its step. The rest are in its thread. */
const goalsBox = (ui: Page.TemplateUI, id: string, { id: thread, title, goals = [], state }: ThreadSummary, waits: boolean) => {
  const { now, next, just } = goalsNow(goals)
  // Nothing is under way in a helper that rests.
  const works = state === "running" || waits
  const ahead = works || now === undefined ? next : [now, ...next].slice(0, 3)
  const part = (name: string, items: ReadonlyArray<Page.TemplateNode>, ...end: ReadonlyArray<Page.TemplateNode>) =>
    items.length === 0 ? end : [ui.el("div", {}, ui.el("h3", {}, name), ui.el("ul", {}, ...items), ...end)]
  return ui.el("section", { class: "goals-box", id, "aria-label": "Goals of " + titleOf(title) },
    ...(works && now ? part("Now, goal " + now.number, [goalItem(ui, now.text, "now")]) : []),
    ...part(works ? "Next" : "Not done", ahead.map(({ text }) => goalItem(ui, text, "next"))),
    ...part("Just done", just.map(({ text }) => goalItem(ui, text, "done")),
      ui.el("a", { href: threadHref(thread) + "#goals" }, goals.length === 1 ? "See the goal in its thread" : `See all ${goals.length} goals`)))
}

/** Its Stop goes away, so the step in the same row takes the focus. */
const keepRowFocus = (step: () => HTMLElement | undefined) => ({ target }: Event) => Effect.sync(() => {
  if (target instanceof Element && target.contains(document.activeElement)) step()?.focus()
})

/** The steps of the commander's plan: who does each, what they did and how they are doing. A crew
 * without a plan has its helpers in the order they were started. It takes the conversation's place. */
export const CrewNow = Page.component(
  { uses: { feed: LiveFeed, router: RouterStatus }, follows: ({ feed, router }) => ({ live: feed.pulses, stopped: router.form(stopBeside) }), state: () => ({ held: undefined as string | undefined, goals: undefined as string | undefined, steps: held() }) },
  ({ crew, shown, tabs, stop }: { readonly crew: CrewView; readonly shown: string; /** Beside the commander the tabs are above it. */ readonly tabs?: CrewTabs; readonly stop: Intent<"stopBeside"> }, _services, ui, { live, stopped }) => {
    const pulses = new Map(crew.helpers.map((helper) => [helper.id, newest(helper, live)]))
    const wordOf = ({ id }: ThreadSummary) => pulses.get(id)?.health.word ?? "Finished"
    const words = Map.groupBy(crew.helpers, wordOf)
    const isDone = (helper: ThreadSummary) => ["Done", "Finished"].includes(wordOf(helper))
    const steps = stepsOf(crew.plan, crew.helpers, isDone)
    const notStopped = "input" in stopped && crew.helpers.some(({ id }) => id === stopped.input.thread) ? refusalOf(stopped) : ""
    const planned = crew.plan.length > 0
    const total = spentLine(ui, crew.helpers.map((helper) => [helper, pulses.get(helper.id)] as const), { read: crew.now, look: "crew" })
    const columns = planned || total.length > 0 || crew.helpers.some(({ goals }) => goals?.length)
    const long = steps.length > unfoldedSteps
    const { held, goals: opened, steps: links } = ui.state.value
    const inState = (state: PlannedStep["state"]) => long ? steps.filter((step) => step.state === state && !step.helpers.some(({ id }) => id === held)) : []
    // A helper that still needs someone stays in view, also when the commander calls its step done.
    const settled = ({ helpers }: PlannedStep) => helpers.every(isDone)
    const [done, ahead] = [inState("done").filter(settled), inState("ahead")]
    const overs = new Set(steps.flatMap(({ number, state }) => state === "done" && number !== undefined ? [number] : []))
    const size = tabs ? "now" as const : "part" as const
    const row = ({ number, title, based, state }: PlannedStep, thread: ThreadSummary | undefined, first: boolean) => {
      const pulse = thread && pulses.get(thread.id)
      const strip = pulse && stripOf(pulse, size).slots ? [PulseBars(ui, { key: "pulse", id: thread.id, title: titleOf(thread.title), pulse, size })] : []
      // The line under the bars that go in circles, as a part of the strip, which shrinks on a narrow page.
      const { step: apart, wide, most } = strips[size]
      const across = (bars: number) => bars * apart - (apart - wide)
      const bars = Math.min(pulse?.bars.length ?? 0, most)
      const circled = strip.length && pulse?.circles ? across(Math.min(pulse.circles, bars)) / across(bars) * 100 : 0
      const basis = number === undefined ? "" : based.length ? "Based on " + stepNames(based) : "Based on your request"
      const name = thread ? titleOf(thread.title) : "Commander"
      const who = [
        ui.el("b", {}, title ?? (firstSentence(thread?.brief ?? "") || name)),
        ui.el("span", {}, glyph(ui, thread ?? { ...crew.lead, state: "done" }), ...(!tabs && thread?.job ? [ui.el("span", { class: "named" }, ui.el("span", { class: "title" }, name), ...jobName(ui, thread),
          ui.el("span", { class: "basis" }, basis && ", " + (based.length ? "based on " + stepNames(based) : "from your request")))] : [ui.el("span", { class: "title" }, name + (!tabs && basis ? ", " + (based.length ? "based on " + stepNames(based) : "from your request") : long && based.length ? ", based on " + stepNames(based) : ""))])),
        ...(tabs && !long && basis ? [ui.el("small", {}, basis)] : []),
      ]
      const waitsFor = based.filter((step) => !overs.has(step))
      const standing = pulse ? healthWords(ui, pulse)
        : ui.el("span", { class: "health", "data-health": state }, ui.el("b", {}, state === "done" ? "Done" : waitsFor.length ? "Not started" : "Next"),
          ...(state !== "done" && waitsFor.length ? [ui.el("small", {}, "After " + stepNames(waitsFor))] : []))
      const goals = thread?.goals ?? []
      const stops = thread !== undefined && (thread.state === "running" || wordOf(thread) === "Waiting")
      const open = thread !== undefined && goals.length > 0 && opened === thread.id
      const box = "goals-of-" + thread?.id
      return ui.el("li", { key: thread?.id ?? "step-" + number, ...(thread && { "data-helper": thread.id }), ...((!thread || isResting(thread)) && { "data-resting": "" }), ...(thread && thread.id === shown && { "data-shown": "" }) },
        ...(planned ? [ui.el("span", { class: "step-number" }, first && number !== undefined ? String(number) : "")] : []),
        thread ? ui.el("a", { class: "step-of", ref: links.ref(thread.id), href: threadHref(thread.id) }, ...who) : ui.el("div", { class: "step-of" }, ...who),
        ui.el("div", { class: "step-pulse" }, ...strip, ...(circled ? [ui.el("small", { "aria-hidden": "true", style: `width: ${circled}%`, ...(bars <= 12 && { "data-short": "" }) }, pulse!.health.reason)] : [])),
        ...(columns ? [ui.el("div", { class: "progress" }, ...(goals.length ? [Press(ui, { id: "show-" + box, content: goalCount(ui, goals), attrs: {
          class: "goals", "aria-expanded": String(open), ...(open && { "aria-controls": box }), "aria-label": `${goals.filter(({ done }) => done !== undefined).length} of ${plural(goals.length, "goal")}, ${name}`,
          on: { click: () => ui.state.update((s) => ({ ...s, goals: open ? undefined : thread!.id })) } } })]
          : []), ...(thread ? spentLine(ui, [[thread, pulse]], { read: crew.now }) : []))] : []),
        standing,
        // What the commander did about it. Once the work is in, it no longer matters.
        ...(pulse?.told && !isDone(thread!) ? [ui.el("p", { class: "step-told" }, glyph(ui, crew.lead, true), ui.el("span", {}, pulse.told.text), ui.el("time", {}, sentAt(pulse.told.at)))] : []),
        ...(open ? [goalsBox(ui, box, thread!, wordOf(thread!) === "Waiting")] : []),
        // The last stop of its row for the keyboard.
        ...(stops ? [ui.el("form", { method: "post", class: "step-stop", key: "stop", on: { submit: keepRowFocus(() => links.find(thread.id)) } },
          ui.el("input", { type: "hidden", name: "thread", value: thread.id }), ui.el("input", { type: "hidden", name: "turns", value: String(thread.turns) }),
          Button(ui, { id: "stop-" + thread.id, submit: true, text: "Stop", attrs: { ...stop, "aria-label": "Stop " + name } }))] : []))
    }
    const rows = (steps: ReadonlyArray<PlannedStep>) => steps.flatMap((step) => step.helpers.length ? step.helpers.map((helper, index) => row(step, helper, index === 0)) : [row(step, undefined, true)])
    const foldSteps = (key: string, steps: ReadonlyArray<PlannedStep>, words: string) => {
      const numbers = steps.flatMap(({ number }) => number ?? [])
      const named = numbers.length === steps.length && isRun(numbers) ? stepNames(numbers) : ""
      return steps.length === 0 ? [] : [disclosure(ui, { id: "crew-now-" + key, key, look: "row", class: "steps-done", words: [words, ...(named ? [ui.el("small", {}, named[0]!.toUpperCase() + named.slice(1))] : [])] },
        ui.el("ol", { class: "steps-now" }, ...rows(steps)))]
    }
    const key = (kind: string, words: string) => ui.el("span", {}, ui.svg("svg", { class: "pulse", width: kind === "wait" ? "15" : "3", height: "14", viewBox: `0 0 ${kind === "wait" ? 15 : 3} 14`, "aria-hidden": "true" },
      ...(kind === "wait" ? [1.5, 7.5, 13.5].map((cx) => ui.svg("circle", { cx: String(cx), cy: "7", r: "1.3" }))
        : [ui.svg("rect", { "data-bar": kind, y: String(7 - barHeights[kind]! * 7), width: "3", height: String(barHeights[kind]! * 14), rx: "1.5" })])), words)
    return ui.el("section", { class: "crew-now", "aria-label": "Crew", ...(columns && { "data-goals": "" }), ...(planned && { "data-plan": "" }), ...(long && { "data-long": "" }), ...(!tabs && { "data-part": "" }), ref: keepPlace({ at: "now " + shown, busy: false }), on: holding((held) => ui.state.update((s) => ({ ...s, held }))) },
      ui.el("header", {},
        ui.el("div", {}, ...(crew.report ? reportOf(ui, crew, "h2") : [ui.el("p", { class: "report-head" }, glyph(ui, crew.lead), `Crew, ${plural(crew.helpers.length, "helper")}`),
          ui.el("h2", {}, [...words].map(([word, { length }]) => `${length} ${word.toLowerCase()}`).join(", "))]), ...total),
        ...(tabs ? [crewTabs(ui, "now", tabs)] : [])),
      notice(ui, notStopped && "Not stopped: " + notStopped),
      lineStill(ui, crew),
      ...foldSteps("done", done, planned ? `${plural(done.length, "step")} done` : `${plural(done.length, "helper")} done`),
      ui.el("ol", { class: "steps-now", "aria-label": planned ? "Steps" : "Helpers" }, ...rows(steps.filter((step) => !done.includes(step) && !ahead.includes(step)))),
      ...foldSteps("ahead", ahead, `${plural(ahead.length, "step")} not started`),
      ui.el("p", { class: "legend" }, ui.el("span", {}, "One bar per action, newest on the right. Point at one to see what it was"), spacer(ui),
        key("r", "Read"), key("c", "Changed"), ...([...pulses.values()].some((pulse) => pulse?.bars.includes("o")) ? [key("o", "Changed outside its brief")] : []), key("p", "Check passed"), key("f", "Check failed"), key("wait", "Waiting")))
  },
)

/** Now for a commander that hasn't started anybody. */
export const nowAlone = (ui: Page.TemplateUI, thread: ThreadSummary) => ui.el("section", { class: "crew-now", key: "alone", "aria-label": "Crew", "data-part": "" },
  ui.el("header", {}, ui.el("div", {},
    ui.el("p", { class: "report-head" }, glyph(ui, thread), "Commander"),
    ui.el("h2", {}, thread.state === "running" ? "The commander is at work" : "No helpers so far"))),
  ui.el("p", { class: "alone" }, "When the commander starts a helper, it shows here with what it does and how it is doing. What the commander changes itself is in Changes."))
