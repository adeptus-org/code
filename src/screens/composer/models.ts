import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import { choiceGroup, choices, type IconName, menuGroup, unseen } from "../../design"
import { backNote, limitFor } from "../../model/limits"
import { Choice } from "../../model/turn"
import { defaultEffort, defaultOpus, Effort, type Limits, type Mode, Model, pinnedModel, Provider, providerOf, type Providers, type ThreadSummary } from "../../model/threads"
import { glyph } from "../parts/glyph"

/** "claude-opus-5-5" reads "Claude Opus 5.5"; a trailing date stamp is dropped. */
export const modelName = (id: string) => {
  if (providerOf(id) === "codex") return id.replace(/^gpt-/, "GPT-").replace(/-(astra|sol)$/, (_, name: string) => " " + name[0]!.toUpperCase() + name.slice(1))
  const parts = id.split("-").filter((part) => !/^\d{8}$/.test(part))
  const words = parts.filter((part) => !/^\d+$/.test(part)).map((word) => word[0]!.toUpperCase() + word.slice(1))
  const version = parts.filter((part) => /^\d+$/.test(part)).join(".")
  return [...words, version].filter(Boolean).join(" ")
}

/** `short` fits a card on a phone, and `start` is what the button there says. */
export const modeOptions: ReadonlyArray<{ readonly value: Mode; readonly label: string; readonly icon: IconName; readonly about: string; readonly short: string; readonly start: string }> = [
  { value: "plan", label: "Plan", icon: "eye", about: "Reads files and runs read-only commands", short: "Reads only", start: "Start planning" },
  { value: "build", label: "Build", icon: "pencil", about: "Also edits files and runs commands. The agent's automatic review refuses risky ones", short: "Asks before risky commands", start: "Start building" },
  { value: "full", label: "Full", icon: "zap", about: "Runs any command without review, also outside the project", short: "Runs anything", start: "Start in Full" },
]
export const modelOptions: ReadonlyArray<{ readonly value: Model; readonly label: string }> = [
  { value: defaultOpus, label: "Opus 5.6" },
  { value: "claude-sonnet-5-6", label: "Sonnet 5.6" },
  { value: "sonnet", label: "Sonnet 5.5" },
  { value: "haiku", label: "Haiku 5.5" },
  { value: "gpt-6.3-astra", label: "GPT-6.3 Astra" },
  { value: "gpt-6.2-sol", label: "GPT-6.2 Sol" },
]
export const effortOptions: ReadonlyArray<{ readonly value: Effort; readonly label: string }> = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "XHigh" },
  { value: "max", label: "Max" },
]
export const effortLabel = (effort: Effort) => effortOptions.find((option) => option.value === effort)!.label
/** How a past turn was asked to run. One from before turns recorded an effort has none. */
export type Asked = Omit<Choice, "effort"> & Pick<ThreadSummary, "effort">
export const modeLabel = (mode: Mode) => ({ plan: "plan mode", build: "build mode", full: "full access" })[mode]

export const setup = (id: Provider) => (id === "claude" ? "Claude Code" : "Codex") + " isn't installed on this computer. Connect your plans to set it up."
/** Codex has no max, so a max carried over from a Claude thread shows as the xhigh it runs at. */
export const effortOn = (model: Model, effort: Effort): Effort => (providerOf(model) === "codex" && effort === "max" ? "xhigh" : effort)

/** How hard a model thinks. With `titled`, a title says so above it. */
export const effortGroup = (ui: Page.TemplateUI, { at, form, model, effort, onEffort, titled }: Pick<Parameters<typeof modelPicker>[1], "at" | "form" | "model" | "effort" | "onEffort"> & { readonly titled?: boolean }) =>
  choiceGroup(ui, { id: at + "effort", name: "effort", label: "Effort", titled, form, chosen: effort, onChoose: onEffort }, ({ choice }) =>
    effortOptions.filter(({ value }) => providerOf(model) === "claude" || value !== "max").map(({ value, label }) => choice({ value, label, note: value === defaultEffort ? "Default" : undefined })))

/** What stands beside a model whose plan ran out, such as "back at 16:40". */
export const backOf = (model: Model, limits: Limits | undefined) => {
  const now = Date.now()
  const limit = limitFor(model, limits, now)
  return limit && backNote(limit, now)
}

/** The model and how hard it thinks, in one button. */
export const modelPicker = (ui: Page.TemplateUI, { at, form, model, effort, providers, limits, onModel, onEffort }: {
  readonly at: string
  /** The form that the choices go with, when it isn't the one around them. */
  readonly form?: string | undefined
  readonly model: Model
  readonly effort: Effort
  readonly providers: Providers
  /** The plans that ran out. */
  readonly limits: Limits | undefined
  readonly onModel: (model: Model) => Effect.Effect<void>
  readonly onEffort: (effort: Effort) => Effect.Effect<void>
}) =>
  choices(ui, { id: at + "model-menu", look: "flat", text: [
    // In its name's place where a box is too narrow for it.
    ui.el("span", { class: "model-mark", "aria-hidden": "true" }, glyph(ui, { model, state: "done" })), unseen(ui, "Model: "), ui.el("span", { class: "name" }, modelOptions.find((option) => option.value === model)?.label ?? modelName(model)),
    ui.el("small", {}, unseen(ui, "Effort: "), effortLabel(effort))] },
    choiceGroup(ui, { id: at + "model", name: "model", label: "Model", form, chosen: model, onChoose: onModel }, ({ choice }) => (["claude", "codex"] as const).map((id) => {
      const name = id === "claude" ? "Claude Code" : "Codex"
      return menuGroup(ui, name, ...(providers[id]
        ? modelOptions.filter((option) => providerOf(option.value) === id).map(({ value, label }) => choice({ value, label, note: backOf(value, limits) ?? (value === defaultOpus ? "Default" : undefined) }))
        : [ui.el("a", { href: "/connect" }, "Set up " + name)]))
    })),
    effortGroup(ui, { at, form, model, effort, onEffort, titled: true }))

/** The model as the picker names it, or else as its agent does. */
export const modelLabel = (model: Model) => {
  const pinned = pinnedModel(model)
  return modelOptions.find(({ value }) => value === pinned)?.label ?? modelName(pinned)
}
