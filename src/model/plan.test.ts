import { expect, it } from "@effect/vitest"
import { goalsNow, stepNames, stepsOf } from "./plan"
import type { ThreadSummary } from "./threads"
import { thread } from "../testing/threads.fake"

const helper = (id: string, step?: string, state: ThreadSummary["state"] = "done"): ThreadSummary => ({ ...thread, id, state, step })

it("puts each helper on its step, also after the plan was put in another order", () => {
  const plan = [
    { title: "Build the form", based_on: [] },
    { title: "Save it", based_on: [1] },
    { title: "Test it", based_on: [2, 1, 2] },
    { title: "Check it all", based_on: [1, 2, 3], done: true },
    { title: "Write it down", based_on: [4] },
  ]
  const helpers = [helper("form", "Build the form"), helper("save", " save it", "running"), helper("again", "Save it"), helper("lost", "A step that is gone"), helper("old")]
  const drawn = (steps: ReturnType<typeof stepsOf>) => steps.map(({ number, state, helpers }) => `${number ?? "-"} ${state} ${helpers.map(({ id }) => id).join()}`)
  const isDone = ({ state }: ThreadSummary) => state === "done"
  expect(drawn(stepsOf(plan, helpers, isDone))).toEqual(["1 done form", "2 open save,again", "3 ahead ", "4 done ", "5 ahead ", "- done lost", "- done old"])
  expect(stepsOf(plan, helpers, isDone)[2]!.based).toEqual([1, 2])
  // The commander can take over from a helper that failed, but not from one that still works.
  const taken = [{ title: "Save it", based_on: [], done: true }]
  expect(drawn(stepsOf(taken, [helper("save", "Save it", "failed")], isDone))).toEqual(["1 done save"])
  expect(drawn(stepsOf(taken, [helper("save", "Save it", "running")], isDone))).toEqual(["1 open save"])
})

it("names steps by their numbers", () => {
  expect([[2], [1, 2], [1, 3, 4], [2, 3, 4]].map(stepNames)).toEqual(["step 2", "steps 1 and 2", "steps 1, 3 and 4", "steps 2 to 4"])
})

it("shows the goals around the one that comes now", () => {
  const goals = [{ text: "a", done: 5 }, { text: "b" }, { text: "c", done: 9 }, { text: "d", done: 7 }, { text: "e" }, { text: "f" }, { text: "g" }, { text: "h" }]
  const { now, next, just, count } = goalsNow(goals)
  expect([now, next.map(({ text }) => text), just.map(({ text }) => text), count]).toEqual([{ number: 2, text: "b" }, ["e", "f", "g"], ["c", "d"], 3])
  expect(goalsNow([{ text: "a", done: 1 }])).toMatchObject({ now: undefined, next: [], count: 1 })
})
