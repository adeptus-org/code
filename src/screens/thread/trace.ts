import { Page } from "@adeptus/core/web"
import { tokenWords, took } from "../../model/groups"
import { buttonLink, disclosure } from "../../design"
import { describeStep, editPreviews, isRefused, stepsSentence } from "../../model/step"
import type { Pane, ReadThread, Status, Step } from "../../model/turn"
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
const traceRow = (ui: Page.TemplateUI, step: Step, total: number, links: StepLinks) => {
  const info = describeStep(step)
  const end = step.ended ?? total
  const lines = step.name === "Read" && step.state === "done" ? info.output?.match(/^\s*\d+\t/gm)?.length : undefined
  return ui.el(
    "li",
    { key: step.id },
    ...(step.caption ? [ui.el("p", { class: "caption" }, step.caption)] : []),
    ui.el(
      "a",
      {
        class: "step",
        href: links.href(step.id),
        "data-state": step.state,
        ...(links.open === step.id ? { "aria-current": "true" } : {}),
      },
      ui.el("span", { class: "kind" }, info.name, ...(info.server ? [ui.el("small", {}, info.server)] : [])),
      ui.el("code", { class: "label" }, info.detail),
      ui.el("span", { class: "dur", title: seconds(end - step.at) }, lines
        ? `${lines}${info.output?.endsWith("… cut short") ? "+" : ""} ${lines === 1 ? "line" : "lines"}`
        : step.state === "done" ? seconds(end - step.at) : isRefused(step) ? "refused" : step.state),
    ),
  )
}

/** A turn's steps in one sentence, which opens to the list, and the files it edited. The code itself
 * is a tap away, in each step and in Changes, so it never buries the answer. */
export const drawTrace = (
  ui: Page.TemplateUI,
  { steps, status, elapsed, ...ran }: { readonly steps: ReadonlyArray<Step>; readonly status: Status; readonly elapsed: number; readonly model: string; readonly mode: Mode; readonly effort?: Effort | undefined },
  links: StepLinks,
  /** How the turn went, when something else on the page says that. */
  elsewhere?: ThreadState,
) => {
  const over = status._tag === "Done" || status._tag === "Failed"
  const wrong = stateOf(status) === elsewhere ? "" : problem(status)
  const said = wrong ? [ui.el("p", { class: "outcome", ...(stateOf(status) === "stopped" && { "data-stopped": "" }) }, ...linked(ui, wrong))] : []
  const edits = new Map<string, { readonly step: string; readonly added: number; readonly removed: number }>()
  for (const step of steps) for (const { path, lines } of editPreviews(step)) {
    const removed = lines.filter((line) => line.startsWith("-")).length
    const before = edits.get(path)
    edits.set(path, { step: step.id, added: (before?.added ?? 0) + lines.length - removed, removed: (before?.removed ?? 0) + removed })
  }
  const total = Math.max(elapsed, ...steps.map((step) => step.ended ?? step.at))
  const chips = [...edits].map(([path, { step, added, removed }]) =>
    ui.el("li", { key: path }, buttonLink(ui, { look: "chip", href: links.href(step), icon: "fileDiff", text: [fileName(ui, path), ...counted(ui, added, removed)], attrs: { title: path } })))
  return ui.el("div", { class: "turn-tools", "data-status": status._tag },
    ...(steps.length ? [disclosure(ui, { key: steps[0]!.id, look: "line", class: "trace", words: [ui.el("span", {}, stepsSentence(steps)), ...(over ? [ui.el("small", {}, took(elapsed))] : [])] },
      ui.el("ol", { class: "steps" }, ...steps.map((step) => traceRow(ui, step, total, links))),
      ui.el("p", { class: "turn-facts" }, turnFacts({ ...ran, effort: ran.effort, status })))] : []),
    // A few files show at once. More would push the answer away.
    ...(chips.length === 0 ? [] : chips.length <= 3 ? [ui.el("ul", { class: "chips", key: "edits" }, ...chips)]
      : [disclosure(ui, { key: "edits", look: "line", class: "trace", words: [ui.el("span", {}, `${chips.length} files changed`)] },
        ui.el("ul", { class: "chips" }, ...chips))]),
    ...said)
}

/** The newest turn's steps. The dock says why it failed. `crewed` in a helper, the end of its thread says
 * who stopped it instead. */
export const Trace = Page.component(
  { uses: panes, follows: (turns, { pane, log }: { readonly pane: Pane; readonly log: ReadThread["log"] }) => ({ steps: turns[pane].of(log).steps, status: turns[pane].of(log).status, elapsed: turns[pane].of(log).elapsed, model: turns[pane].of(log).model, mode: turns[pane].of(log).mode, effort: turns[pane].of(log).effort }) },
  ({ crewed, log: _, ...links }: StepLinks & { readonly crewed: boolean; readonly log: ReadThread["log"] }, _services, ui, turn) => drawTrace(ui, turn, links, crewed ? "stopped" : "failed"),
)
