import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import { choice, choices, radio, unseen } from "../../design"
import type { JobChange } from "../../model/crew"
import { Effort, Model, providerOf } from "../../model/threads"
import { effortLabel, effortOptions, modelLabel, modelOptions } from "../composer/models"
import type { Intent } from "../parts/actions"
import { glyph } from "../parts/glyph"

/** A model and an effort to pick for a job or for the commander, below the button that names them. */
export const runsMenu = (ui: Page.TemplateUI, { id, whose, name, runs, decides, away, back, also, onModel, onEffort, onToggle }: {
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
  readonly onToggle: (menu: HTMLDetailsElement) => Effect.Effect<void>
}) => {
  const gone = runs !== undefined && away(runs.model)
  // One that can't be used is listed only while it is the chosen one.
  const models = modelOptions.filter(({ value }) => value === runs?.model || !away(value))
  return choices(ui, {
    look: "flat", onToggle,
    text: [unseen(ui, `Model of ${whose}: `), ui.el("span", { class: "name", ...(runs === undefined && { "data-open": "" }) }, runs ? modelLabel(runs.model) : "Commander decides"),
      ...(runs ? [ui.el("small", { ...(gone && { "data-tone": "fault" }) }, ...(gone ? ["Not available"] : [unseen(ui, "Effort: "), effortLabel(runs.effort)]))] : [])],
  },
  ...(decides ? [ui.el("div", {}, choice(ui, { id: id + "-model", name: name + "model", value: "commander", label: "Commander decides", note: "for each task", icon: "sparkle", chosen: runs === undefined, onChoose: onModel }))] : []),
  ui.el("div", { role: "group", "aria-label": "Model" }, ...models.map(({ value, label }) => choice(ui, {
    id: id + "-model", name: name + "model", value, label, icon: glyph(ui, { model: value, state: "done" }), chosen: value === runs?.model, onChoose: onModel,
    ...(away(value) ? { note: "Not available", fault: true } : { note: back(value) ?? (value === runs?.model ? undefined : also(value)) }),
  }))),
  ...(runs ? [ui.el("div", { class: "efforts", key: "efforts", role: "group", "aria-label": "Effort" }, ui.el("span", { "aria-hidden": "true" }, "Effort"),
    ui.el("div", {}, ...effortOptions.filter(({ value }) => providerOf(runs.model) === "claude" || value !== "max").map(({ value, label }) =>
      radio(ui, { id: id + "-effort", name: name + "effort", value, chosen: value === runs.effort, onChoose: onEffort }, label))))] : []))
}
/** The menu opens over what is below it, which can end sooner than it does. */
export const showMenu = (menu: HTMLDetailsElement) => Effect.sync(() => { if (menu.open) menu.querySelector(".menu")?.scrollIntoView({ block: "nearest" }) })

/** What sets a job: the form of a conversation, or before there is one this page itself. */
export type SetJob = Intent<"setJob"> | ((job: string, change: JobChange) => Effect.Effect<void>)
