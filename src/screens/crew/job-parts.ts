import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import { choiceGroup, choices, unseen } from "../../design"
import type { JobChange } from "../../model/crew"
import { Effort, Model, providerOf } from "../../model/threads"
import { effortLabel, effortOptions, modelLabel, modelOptions } from "../composer/models"
import type { Intent } from "../parts/actions"
import { glyph } from "../parts/glyph"

/** A model and an effort to pick for a job or for the commander, below the button that names them. */
export const runsMenu = (ui: Page.TemplateUI, { id, whose, name, runs, decides, away, back, also, onModel, onEffort, onClosed }: {
  readonly id: string
  /** Whose they are, such as "the builder". */
  readonly whose: string
  /** What the radio buttons post their value as, after which comes "model" or "effort". */
  readonly name: string
  /** Without them the commander decides, which only some may have. */
  readonly runs: { readonly model: Model; readonly effort: Effort } | undefined
  readonly decides: boolean
  readonly away: (model: Model) => boolean
  /** What stands beside one whose plan ran out. */
  readonly back: (model: Model) => string | undefined
  readonly also: (model: Model) => string
  readonly onModel: (model: Model | "commander") => Effect.Effect<void>
  readonly onEffort: (effort: Effort) => Effect.Effect<void>
  readonly onClosed?: Effect.Effect<void>
}) => {
  const gone = runs !== undefined && away(runs.model)
  // One that can't be used is listed only while it is the chosen one.
  const models = modelOptions.filter(({ value }) => value === runs?.model || !away(value))
  return choices(ui, {
    id: id + "-menu", look: "flat", onClosed, intoView: true,
    text: [unseen(ui, `Model of ${whose}: `), ui.el("span", { class: "name", ...(runs === undefined && { "data-open": "" }) }, runs ? modelLabel(runs.model) : "Commander decides"),
      ...(runs ? [ui.el("small", { ...(gone && { "data-tone": "fault" }) }, ...(gone ? ["Not available"] : [unseen(ui, "Effort: "), effortLabel(runs.effort)]))] : [])],
  },
  choiceGroup<Model | "commander">(ui, { id: id + "-model", name: name + "model", label: "Model", class: "runs", chosen: runs?.model ?? "commander", onChoose: onModel }, ({ choice }) => [
    ...(decides ? [ui.el("div", {}, choice({ value: "commander", label: "Commander decides", note: "for each task", icon: "sparkle" }))] : []),
    ui.el("div", {}, ...models.map(({ value, label }) => choice({
      value, label, icon: glyph(ui, { model: value, state: "done" }),
      ...(away(value) ? { note: "Not available", fault: true } : { note: back(value) ?? (value === runs?.model ? undefined : also(value)) }),
    }))),
  ]),
  ...(runs ? [choiceGroup(ui, { id: id + "-effort", name: name + "effort", label: "Effort", class: "efforts", chosen: runs.effort, onChoose: onEffort }, ({ radio }) => [
    ui.el("span", { "aria-hidden": "true" }, "Effort"),
    ui.el("div", {}, ...effortOptions.filter(({ value }) => providerOf(runs.model) === "claude" || value !== "max").map(({ value, label }) => radio(value, label))),
  ])] : []))
}

/** What sets a job: the form of a conversation, or before there is one this page itself. */
export type SetJob = Intent<"setJob"> | ((job: string, change: JobChange) => Effect.Effect<void>)
