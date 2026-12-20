import { expect, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import { Prompt } from "effect/ai"
import { continuation } from "./history.server"
import type { Entry, TurnEvent } from "./turn"

const log = (...events: TurnEvent[]): Entry[] => events.map((event) => ({ at: 0, event }))
const ask = (text: string): TurnEvent => ({ _tag: "prompt", text, mode: "plan", model: "default" })
const claude = { _tag: "start", provider: "claude", session: "c1", model: "opus" } as const
const codex = { _tag: "start", provider: "codex", session: "g1", model: "gpt" } as const
const done = { _tag: "done", ok: true, ms: 25, turns: 1 } as const
const first = log(ask("alpha"), claude, { _tag: "text", text: "one" }, done)

it("hands each session only the turns since its latest successful reply", () => {
  expect(continuation([], "claude", "alpha")).toEqual({ session: Option.none(), input: "alpha" })
  const cold = continuation(first, "codex", "beta")
  expect(cold.session).toEqual(Option.none())
  const history = Schema.decodeSync(Schema.fromJsonString(Prompt.Prompt))(cold.input.split("\n")[1]!)
  expect(history.content).toMatchObject([
    { role: "user", content: [{ type: "text", text: "alpha" }] },
    { role: "assistant", content: [{ type: "text", text: "one" }] },
  ])
  const second = [...first, ...log(ask("beta"), codex, { _tag: "text", text: "TWO" }, done, { _tag: "title", text: "rename" })]
  const back = continuation(second, "claude", "gamma")
  expect(back.session).toEqual(Option.some("c1"))
  expect(back.input).not.toMatch(/alpha|rename/)
  expect(back.input.match(/beta|TWO|gamma/g)).toEqual(["beta", "TWO", "gamma"])
  const third = [...second, ...log(ask("gamma"), claude, done)]
  expect(continuation(third, "claude", "next")).toEqual({ session: Option.some("c1"), input: "next" })
  const again = continuation(third, "codex", "review")
  expect(again.session).toEqual(Option.some("g1"))
  expect(again.input.match(/alpha|beta|gamma|review/g)).toEqual(["gamma", "review"])
})

it("rebuilds interrupted sessions with visible text and status only", () => {
  const partial = log(ask("beta API_KEY=hidden"), codex,
    { _tag: "text", text: "partial sk-" }, { _tag: "text", text: "hidden" },
    { _tag: "tool", name: "Bash", id: "tool1", input: "hidden", detail: "hidden" },
    { _tag: "tool-done", id: "tool1", output: "hidden", ok: false },
    { _tag: "failed", reason: "hidden" })
  const { session, input } = continuation([...first, ...partial], "codex", "retry")
  expect(session).toEqual(Option.none())
  expect(input).not.toMatch(/hidden|Bash|tool1|tool-call|g1/)
  expect(input.match(/alpha|beta|partial|Tool failed|Turn interrupted|retry/g))
    .toEqual(["alpha", "beta", "partial", "Tool failed", "Turn interrupted", "retry"])
})
