import { pinnedModel, providerOf, type Limit, type Limits, type Model, type Out, type Provider } from "./threads"

// What the app knows and says of a plan that ran out. Every screen, and what an agent is told, take their words from here.

export const planNames: Readonly<Record<Provider, string>> = { claude: "Claude", codex: "ChatGPT" }
const families: Partial<Record<Model, string>> = { "claude-opus-5-6": "Opus", "claude-sonnet-5-6": "Sonnet", sonnet: "Sonnet", haiku: "Haiku", "gpt-6.3-astra": "GPT-6.3 Astra", "gpt-6.2-sol": "GPT-6.2 Sol" }

/** Whether what ran out is still out at `now`. Without a time it is until something works again. */
export const isOut = ({ until }: Out, now: number) => until === undefined || until > now
/** Whether it keeps `model` from running. */
const holds = (limit: Limit, model: Model) =>
  limit.provider === providerOf(model) && (limit.models === undefined || limit.models.includes(pinnedModel(model)))

/** What keeps `model` from running at `now`, if its plan ran out. Of two, the one that lasts longer counts. */
export const limitFor = (model: Model, limits: Limits = [], now: number): Limit | undefined =>
  limits.filter((limit) => holds(limit, model) && isOut(limit, now)).sort((a, b) => (b.until ?? Infinity) - (a.until ?? Infinity) || 0)[0]

const same = (a: Limit, b: Limit) => a.provider === b.provider && a.models?.join() === b.models?.join()
/** `limits` with a new one, in place of what was known of the same models. */
export const withLimit = (limits: Limits, limit: Limit): Limits => [...limits.filter((known) => !same(known, limit)), limit]
/** `limits` without those that a turn on `model` disproves: it began at `began` and ended well. */
export const withoutLimit = (limits: Limits, model: Model, began: number): Limits =>
  limits.filter((limit) => !holds(limit, model) || limit.since > began)

/** Whose plan ran out, such as "Claude plan", or for which models only. */
export const planOut = ({ provider, models }: Pick<Limit, "provider" | "models">) =>
  `${planNames[provider]} plan ran out${models ? ` of ${[...new Set(models.map((model) => families[model] ?? model))].join(" and ")}` : ""}`

/** The end of a turn whose plan ran out. */
export const ranOut = (provider: Provider, limit: Out) => ({ _tag: "failed" as const, reason: `Your ${planOut({ provider, models: limit.models })}.`, limit })

const dayOf = (at: number) => new Date(at).setHours(0, 0, 0, 0)
/** When a plan is back, in the time zone of whoever reads it: "back at 16:40", with the day when that isn't today. A time
 * between two minutes counts as the later one, so that nobody comes back too early. */
export const whenBack = ({ until }: Out, now: number) => {
  if (until === undefined) return undefined
  const at = new Date(Math.ceil(until / 60_000) * 60_000)
  const time = at.toTimeString().slice(0, 5)
  const days = Math.round((dayOf(at.getTime()) - dayOf(now)) / 86_400_000)
  return days <= 0 ? `back at ${time}` : days === 1 ? `back tomorrow at ${time}` : `back on ${at.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} at ${time}`
}
/** What stands beside a model whose plan ran out. */
export const backNote = (out: Out, now: number) => whenBack(out, now) ?? "plan ran out"
/** Why a turn failed, in a sentence: `reason`, and when the plan is back. */
export const withBack = (reason: string, out: Out | undefined, now: number) => {
  if (out?.until === undefined) return reason
  return isOut(out, now) ? `${reason.replace(/\.$/, "")}, ${whenBack(out, now)}.` : `${reason} It is back now.`
}
