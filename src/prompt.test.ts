import { expect, it } from "@effect/vitest"
import { exchangesOf, readPrompt } from "./prompt"

const a = "11111111-0000-4000-8000-000000000000"
const b = "22222222-0000-4000-8000-000000000000"
const reply = "If asked to reply, use send_message with thread set to the sender ID."
const job = "Do this in your own thread. Your final reply returns to the sender when your turn ends."

it("shows only the words of a message that an older log keeps with its header", () => {
  // Two that waited for a busy thread went out as one prompt.
  const text = `Message from another agent. Sender ID:\n${a}\n${reply}\n\nWhat is it called?\n\nThe field, I mean.\n\nMessage from another agent. Sender ID:\n${b}\n${job}\n\nTest a reload.`
  expect(readPrompt({ text })).toEqual({ _tag: "Notes", notes: [
    { thread: a, text: "What is it called?\n\nThe field, I mean." },
    { thread: b, text: "Test a reload." },
  ] })
  const named = (name: string, id: string) => `A message from the agent of the thread "${name}" (id ${id}), sent with the send_message tool. If it asks, answer.\n\n`
  expect(readPrompt({ text: named('Say "hi"', a) + "Pong\n\n" + named("Right", b) + "Plum", forwarded: true }))
    .toEqual({ _tag: "Notes", notes: [{ thread: a, name: 'Say "hi"', text: "Pong" }, { thread: b, name: "Right", text: "Plum" }] })
  expect(readPrompt({ text: 'A message from the thread "Left", which is open beside this one:\n\nPear' })).toEqual({ _tag: "Notes", notes: [{ name: "Left", text: "Pear" }] })
})

it("never takes someone's own words for a message from another thread", () => {
  const pasted = `Message from another agent. Sender ID:\n${a}\n${reply}\n\nWhy do I see this?`
  expect(readPrompt({ text: pasted, forwarded: false })).toEqual({ _tag: "Words", text: pasted })
  // An agent that quotes the header, without the server's next line, doesn't start a second message.
  const quoted = `The header reads:\nMessage from another agent. Sender ID:\n${b}\nthen the text.`
  expect(readPrompt({ text: `Message from another agent. Sender ID:\n${a}\n${reply}\n\n${quoted}` })).toEqual({ _tag: "Notes", notes: [{ thread: a, text: quoted }] })
  // A recorded message is shown as it was recorded, whatever its text looks like.
  expect(readPrompt({ text: pasted, forwarded: true, from: [{ thread: b, turn: 2, at: 5, text: pasted }] })).toEqual({ _tag: "Notes", notes: [{ thread: b, turn: 2, at: 5, text: pasted }] })
})

it("pairs a question with the first message that its turn sent back", () => {
  const from = (thread: string, turn: number, at: number, text: string) => ({ thread, turn, at, text })
  const logs: Record<string, ReadonlyArray<{ parent?: string; from?: ReadonlyArray<ReturnType<typeof from>> }>> = {
    // Its first turn asks b and c. Then b answers, adds something, and later asks a question of its own.
    a: [{}, { from: [from("b", 2, 20, "theme"), from("b", 2, 25, "Also: dark")] }, { from: [from("b", 3, 40, "Which default?")] }],
    b: [{ parent: "lead", from: [from("lead", 1, 1, "Build it")] }, { from: [from("a", 1, 10, "What is it called?")] }, {}, { from: [from("a", 3, 50, "system")] }],
    // It never answered.
    c: [{ from: [from("a", 1, 11, "Are you there?")] }],
    // A job's result answers it, so this message is only a message.
    lead: [{}, { from: [from("b", 1, 5, "Started")] }],
  }
  const read = (id: string) => exchangesOf(id, (thread) => logs[thread] ?? [])
  expect(read("a")).toEqual([
    { thread: "b", at: 20, asked: "What is it called?", answered: "theme" },
    { thread: "b", at: 40, asked: "Which default?", answered: "system" },
  ])
  expect(read("b")).toEqual([
    { thread: "a", at: 10, asked: "What is it called?", answered: "theme" },
    { thread: "a", at: 50, asked: "Which default?", answered: "system" },
  ])
  expect(read("c")).toEqual([])
  expect(read("lead")).toEqual([])
})

it("doesn't take a reply to an answer for another answer", () => {
  const logs: Record<string, ReadonlyArray<{ from?: ReadonlyArray<{ thread: string; turn: number; at: number; text: string }> }>> = {
    a: [{}, { from: [{ thread: "b", turn: 1, at: 2, text: "Blue" }] }],
    b: [{ from: [{ thread: "a", turn: 1, at: 1, text: "Which color?" }] }, { from: [{ thread: "a", turn: 2, at: 3, text: "Thanks" }] }],
  }
  expect(exchangesOf("b", (id) => logs[id] ?? [])).toEqual([{ thread: "a", at: 1, asked: "Which color?", answered: "Blue" }])
})

it("leaves messages alone when their order doesn't say what answers what", () => {
  const between = (asked: ReadonlyArray<string>, back: string) => {
    const logs: Record<string, ReadonlyArray<{ from?: ReadonlyArray<{ thread: string; turn: number; at: number; text: string }> }>> = {
      a: [{}, { from: [{ thread: "b", turn: 1, at: 9, text: back }] }],
      b: [{ from: asked.map((text, index) => ({ thread: "a", turn: 1, at: index + 1, text })) }],
    }
    return [exchangesOf("a", (id) => logs[id] ?? []).length, exchangesOf("b", (id) => logs[id] ?? []).length]
  }
  expect(between(["Which size?"], "Size 4")).toEqual([1, 1])
  // Two questions read in one turn, news, and a question sent back.
  expect(between(["Which color?", "Which size?"], "Size 4")).toEqual([0, 0])
  expect(between(["I renamed config.ts."], "Thanks, I use the new name now.")).toEqual([0, 0])
  expect(between(["What is the field called?"], "Which field do you mean?")).toEqual([0, 0])
})
