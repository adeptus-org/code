import type { Goal, PlanStep, ThreadSummary } from "./threads"

// A commander's plan with the helpers that do its steps, and how far a helper is with its goals.

/** A step's title, for comparing. A helper's step is known by its title, so that steps can move. */
export const sameStep = (title: string) => title.trim().toLowerCase()

export interface PlannedStep {
  /** Its place in the plan, from 1, and its title. A helper that no step names has neither. */
  readonly number?: number
  readonly title?: string
  /** The numbers of the steps it is based on, in order. */
  readonly based: ReadonlyArray<number>
  /** Who does it, in the order they were started. The commander does a step without helpers. */
  readonly helpers: ReadonlyArray<ThreadSummary>
  readonly state: "done" | "open" | "ahead"
}

/** The steps of `plan` in order, then the helpers that belong to none of them. */
export const stepsOf = (plan: ReadonlyArray<PlanStep>, helpers: ReadonlyArray<ThreadSummary>, isDone: (helper: ThreadSummary) => boolean): ReadonlyArray<PlannedStep> => {
  const titles = plan.map(({ title }) => sameStep(title))
  const own = Map.groupBy(helpers, ({ step }) => step === undefined ? -1 : titles.indexOf(sameStep(step)))
  return [
    ...plan.map(({ title, based_on, done }, index): PlannedStep => {
      const its = own.get(index) ?? []
      // The commander can finish what a helper could not, but not while one still works on it.
      const over = done === true && !its.some(({ state }) => state === "running")
      return {
        number: index + 1, title, helpers: its, based: [...new Set(based_on)].sort((a, b) => a - b),
        state: over || (its.length > 0 && its.every(isDone)) ? "done" : its.length > 0 ? "open" : "ahead",
      }
    }),
    ...(own.get(-1) ?? []).map((helper): PlannedStep => ({ based: [], helpers: [helper], state: isDone(helper) ? "done" : "open" })),
  ]
}

/** Whether each number follows the one before it. */
export const isRun = (numbers: ReadonlyArray<number>) => numbers.every((number, index) => index === 0 || number === numbers[index - 1]! + 1)

/** Steps by their numbers: "step 1", "steps 1 and 3", "steps 1 to 4". */
export const stepNames = (numbers: ReadonlyArray<number>) =>
  numbers.length === 1 ? `step ${numbers[0]}`
    : "steps " + (numbers.length > 2 && isRun(numbers) ? `${numbers[0]} to ${numbers.at(-1)}` : `${numbers.slice(0, -1).join(", ")} and ${numbers.at(-1)}`)

/** The few goals that say where a helper is: the first it hasn't reached, what follows, and what it
 * reached last. */
export const goalsNow = (goals: ReadonlyArray<Goal>) => {
  const [now, ...next] = goals.flatMap(({ text, done }, index) => done === undefined ? [{ number: index + 1, text }] : [])
  const reached = goals.filter(({ done }) => done !== undefined)
  return { now, next: next.slice(0, 3), just: [...reached].sort((a, b) => b.done! - a.done!).slice(0, 2), count: reached.length }
}
