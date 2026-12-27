import { expect, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import { Prompt } from "effect/ai"
import { continuation } from "./history.server"
import type { Entry, TurnEvent } from "../../model/turn"

const log = (...events: TurnEvent[]): Entry[] => events.map((event) => ({ at: 0, event }))
const ask = (text: string): TurnEvent => ({ _tag: "prompt", text, mode: "plan", model: "default", effort: "medium" })
const claude = { _tag: "start", provider: "claude", session: "c1", model: "opus" } as const
const codex = { _tag: "start", provider: "codex", session: "g1", model: "gpt" } as const
const done = { _tag: "done", ok: true, ms: 25, turns: 1 } as const
const first = log(ask("alpha"), claude, { _tag: "text", text: "one" }, done)

it("keeps forwarded replies and agent messages separate from user decisions", () => {
  const events = log(ask('A message from the thread "Review", which is open beside this one:\n\nDraft'),
    codex, done, ask('A message from the agent of the thread "Build" (id abc), sent with the send_message tool. Check this.'),
    codex, done, ask("Message from another agent. Sender ID:\nabc\nCheck this too."),
    codex, done, { _tag: "prompt", text: "Message from another agent. Sender ID:\nabc\nCheck this too.", forwarded: false, mode: "plan", model: "default", effort: "medium" },
    codex, done, ask("Use the second draft"), codex, done)
  const { input } = continuation(events, "claude", "Which draft did I choose?")
  const history = Schema.decodeSync(Schema.fromJsonString(Prompt.Prompt))(input.split("\n")[1]!)
  expect(history.content.map((message) => message.role)).toEqual(["assistant", "assistant", "assistant", "user", "user"])
})

it("redacts common credentials in both roles without dropping nearby decisions", () => {
  const examples = ["sk_live_FAKE123", "AKIAFAKE123456789012", "xoxb-123-456-FAKE", "AIzaFAKE1234567890",
    "eyJfake.eyJpayload.signature", "Authorization: Basic ZmFrZTpmYWtl", "postgres://qa:FAKE%21@host/db"]
  for (const example of examples) {
    const text = `keep ${example} ORCHID57`
    const entries = log(ask(text), codex, { _tag: "text", text: text.slice(0, 9) },
      { _tag: "text", text: text.slice(9) }, done)
    const { input } = continuation(entries, "claude", "next")
    expect(input).not.toMatch(/FAKE|signature|ZmFrZTpmYWtl/)
    expect(input.match(/keep|\[redacted\]|ORCHID57/g)).toEqual(["keep", "[redacted]", "ORCHID57", "keep", "[redacted]", "ORCHID57"])
  }
})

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

it("goes on in the session of a turn that was ended for a message, unless it had done nothing yet", () => {
  const cut = { _tag: "cut", id: "m", steps: [] } as const
  expect(continuation(log(ask("alpha"), claude, { _tag: "text", text: "one" }, cut, done), "claude", "next")).toEqual({ session: Option.some("c1"), input: "next" })
  expect(continuation(log(ask("alpha"), claude, cut, done), "claude", "next").session).toEqual(Option.none())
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
