import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import { tokenWords, took } from "../../model/groups"
import { buttonLink, disclosure, icon } from "../../design"
import { editsOf, isRefused, type Step, stepsSentence } from "../../model/step"
import type { Pane, ReadThread, Status } from "../../model/turn"
import { Effort, type Mode, providerOf, type ThreadState } from "../../model/threads"
import { effortLabel, modeLabel, modelName } from "../composer/models"
import { counted, fileName } from "../parts/files"
import { seconds } from "../parts/times"
import { linked } from "../parts/words"
import { panes, problem, stateOf } from "./panes"

/** What a turn ran on and what it took. It shows with the opened steps. */
const turnFacts = ({ model, mode, effort, status }: { readonly model: string; readonly mode: Mode; readonly effort: Effort | undefined; readonly status: Status }) => {
  const done = status._tag === "Done" ? status : undefined
  // Codex runs max as xhigh, so that is what its line says.
  const ran = effort === "max" && providerOf(model) === "codex" ? "xhigh" : effort
  return [
    model ? modelName(model) : "Claude Code",
    modeLabel(mode),
    ...(ran ? [effortLabel(ran).toLowerCase() + " effort"] : []),
    ...(done?.tokens === undefined ? [] : [tokenWords(done.tokens)]),
    ...(done?.cost === undefined ? [] : [`${done.cost > 0 && done.cost < 0.01 ? "<$0.01" : "$" + done.cost.toFixed(2)} at API rates`]),
  ].join(" · ")
}

/** Where each step's inspector is, and which step is open, from the page's URL. */
export interface StepLinks {
  /** The pane whose turn the links belong to. */
  readonly pane: Pane
  readonly href: (step: string) => string
  readonly open: string | undefined
}

/** Each call links to its inspector, so a step can be shared and Back closes it. */
const StepRow = Page.component({ uses: {} }, ({ step, end, href, current }: {
  readonly step: Step
  /** When it ended, or for how long the turn has run. A row whose props stay the same isn't drawn again. */
  readonly end: number
  readonly href: StepLinks["href"]
  readonly current: boolean
}, _services, ui) => {
  const lines = step.name === "Read" && step.state === "done" ? step.answered?.lines : undefined
  return ui.el(
    "li",
    {},
    ...(step.caption ? [ui.el("p", { class: "caption" }, step.caption)] : []),
    ui.el(
      "a",
      {
        class: "step",
        href: href(step.id),
        "data-state": step.state,
        ...(current ? { "aria-current": "true" } : {}),
      },
      ui.el("span", { class: "kind" }, step.kind, ...(step.server ? [ui.el("small", {}, step.server)] : [])),
      ui.el("code", { class: "label" }, step.label),
      ui.el("span", { class: "dur", title: seconds(end - step.at) }, lines
        ? `${lines}${step.answered?.more ? "+" : ""} ${lines === 1 ? "line" : "lines"}`
        : step.state === "done" ? seconds(end - step.at) : isRefused(step) ? "refused" : step.state === "cut" ? "cut short" : step.state),
    ),
  )
})

/** Tells whether the list is unfolded once the page is in a browser. */
const tellFold = Page.ref<HTMLDetailsElement, { readonly tell: (unfolded: boolean) => Effect.Effect<void> }>()((fold, { tell }) => Effect.suspend(() => tell(fold.open)))

/** The list of a turn's steps, below their sentence. Each step of a turn that runs draws the whole list again, so
 * while it is folded it has no rows then. The server draws them always, for a page without JavaScript. */
const StepList = Page.component(
  { state: () => true },
  ({ steps, total, links, over, words, facts }: { readonly steps: ReadonlyArray<Step>; readonly total: number; readonly links: StepLinks; readonly over: boolean; readonly words: ReadonlyArray<Page.TemplateNode>; readonly facts: string | undefined }, _services, ui) =>
    disclosure(ui, { look: "line", class: "trace", words, ...(!over && { attrs: { ref: tellFold({ tell: ui.state.set }), on: {
      // The rows are there before it unfolds, so that the conversation knows how high it is by then.
      click: () => ui.state.set(true),
      toggle: ({ currentTarget }: Event) => ui.state.set((currentTarget as HTMLDetailsElement).open),
    } } }) },
      ui.el("ol", { class: "steps" }, ...(over || ui.state.value ? steps.map((step) => StepRow(ui, { key: step.id, step, end: step.ended ?? total, href: links.href, current: links.open === step.id })) : [])),
      ...(facts === undefined ? [] : [ui.el("p", { class: "turn-facts" }, facts)])),
)

/** A turn's steps in one sentence, which opens to the list, and the files it edited. The code itself
 * is a tap away, in each step and in Changes, so it never buries the answer. */
export const drawTrace = (
  ui: Page.TemplateUI,
  { steps, status, elapsed, ...ran }: { readonly steps: ReadonlyArray<Step>; readonly status: Status; readonly elapsed: number; readonly model: string; readonly mode: Mode; readonly effort?: Effort | undefined },
  links: StepLinks,
  /** How the turn went, when something else on the page says that. */
  elsewhere?: ThreadState,
  /** When this part of the turn was. With `to`, more of it follows, whose end says how all of it went. */
  { from, to }: { readonly from: number; readonly to?: number | undefined } = { from: 0 },
) => {
  const over = status._tag === "Done" || status._tag === "Failed"
  const goesOn = to !== undefined
  const wrong = goesOn || stateOf(status) === elsewhere ? "" : problem(status)
  const said = wrong ? [ui.el("p", { class: "outcome", ...(stateOf(status) === "stopped" && { "data-stopped": "" }) }, ...linked(ui, wrong))] : []
  const edits = new Map<string, { readonly step: string; readonly added: number; readonly removed: number }>()
  for (const step of steps) for (const { path, added, removed } of editsOf(step)) {
    const before = edits.get(path)
    edits.set(path, { step: step.id, added: (before?.added ?? 0) + added, removed: (before?.removed ?? 0) + removed })
  }
  const total = Math.max(elapsed, ...steps.map((step) => step.ended ?? step.at))
  const chips = [...edits].map(([path, { step, added, removed }]) =>
    ui.el("li", { key: path }, buttonLink(ui, { look: "chip", href: links.href(step), icon: "fileDiff", text: [fileName(ui, path), ...counted(ui, added, removed)], attrs: { title: path } })))
  return ui.el("div", { class: "turn-tools", "data-status": status._tag },
    ...(steps.length ? [StepList(ui, { key: steps[0]!.id, steps, total, links, over, facts: goesOn ? undefined : turnFacts({ ...ran, effort: ran.effort, status }),
      words: [ui.el("span", {}, stepsSentence(steps)), ...(over || goesOn || from > 0 ? [ui.el("small", {}, took((to ?? elapsed) - from))] : [])] })] : []),
    // A few files show at once. More would push the answer away.
    ...(chips.length === 0 ? [] : chips.length <= 3 ? [ui.el("ul", { class: "chips", key: "edits" }, ...chips)]
      : [disclosure(ui, { key: "edits", look: "line", class: "trace", words: [ui.el("span", {}, `${chips.length} files changed`)] },
        ui.el("ul", { class: "chips" }, ...chips))]),
    ...said)
}

/** The commands and calls that were ended for a message that the person wanted read at once. */
export const drawCut = (ui: Page.TemplateUI, steps: ReadonlyArray<Step>) => steps.filter(({ state }) => state === "cut").map(({ id, label, kind, at, ended = at }) =>
  ui.el("p", { class: "cut-short", key: "cut-" + id }, icon(ui, "squareFill", { size: 10 }), ui.el("span", {}, "Cut short: ", ui.el("code", {}, kind === "Bash" ? label : `${kind} ${label}`.trim()), `, after ${took(ended - at)}`)))

/** The newest turn's steps. The dock says why it failed. `crewed` in a helper, the end of its thread says
 * who stopped it instead. */
export const Trace = Page.component(
  { uses: panes, follows: (turns, { pane, log }: { readonly pane: Pane; readonly log: ReadThread["log"] }) => ({ steps: turns[pane].of(log).steps, said: turns[pane].of(log).said, status: turns[pane].of(log).status, elapsed: turns[pane].of(log).elapsed, model: turns[pane].of(log).model, mode: turns[pane].of(log).mode, effort: turns[pane].of(log).effort }) },
  ({ crewed, log: _log, ...links }: StepLinks & { readonly crewed: boolean; readonly log: ReadThread["log"] }, _services, ui, { said, steps, ...turn }) =>
    drawTrace(ui, { ...turn, steps: steps.slice(said.at(-1)?.steps ?? 0) }, links, crewed ? "stopped" : "failed", { from: said.at(-1)?.at ?? 0 }),
)
