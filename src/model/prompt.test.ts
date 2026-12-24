import { expect, it } from "@effect/vitest"
import { exchangesOf, readPrompt, withOwnWords, withoutOwnWords } from "./prompt"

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

it("knows why a conversation can't be merged yet, also from a log that only has the text", () => {
  const reason = "`npm test` failed:\n\nerror TS1: No."
  expect(readPrompt({ text: "Whatever the server writes now", forwarded: true, unready: { reason, tries: 1 } })).toEqual({ _tag: "Unready", reason, tries: 1 })
  // Written out, not taken from `checkNote`: these logs don't change with it.
  const text = `Note from the server, not from the user: this conversation can't be merged into the main branch yet (try 2 of 3).\n\n${reason}\n\nFix this in your worktree, or send it to the helper that built it, and commit what you change. The server checks again once your turn is over and no helper works. After 3 failed tries it waits for the user.`
  expect(readPrompt({ text, forwarded: true })).toEqual({ _tag: "Unready", reason, tries: 2 })
  // A person who pastes it, or asks about it, wrote words.
  expect(readPrompt({ text, forwarded: false })).toEqual({ _tag: "Words", text })
  for (const words of ["Look: " + text, text + " What does this mean?"]) expect(readPrompt({ text: words, forwarded: true })).toEqual({ _tag: "Words", text: words })
})

it("pairs a message with the one that its turn sent back", () => {
  const from = (thread: string, turn: number, at: number, text: string) => ({ thread, turn, at, text })
  const logs: Record<string, ReadonlyArray<{ parent?: string; from?: ReadonlyArray<ReturnType<typeof from>> }>> = {
    // Its first turn asks b and c. Then b answers, and later asks a question of its own.
    a: [{}, { from: [from("b", 2, 20, "theme")] }, { from: [from("b", 3, 40, "Which default?")] }],
    b: [{ parent: "lead", from: [from("lead", 1, 1, "Build it")] }, { from: [from("a", 1, 10, "What is it called?")] }, {}, { from: [from("a", 3, 50, "system")] }],
    // It never answered.
    c: [{ from: [from("a", 1, 11, "Are you there?")] }],
    // A job's result answers it, so this message is only a message.
    lead: [{}, { from: [from("b", 1, 5, "Started")] }],
  }
  const read = (id: string) => exchangesOf(id, (thread) => logs[thread] ?? [])
  expect(read("a")).toEqual([
    { thread: "b", at: 20, sent: "What is it called?", replied: "theme" },
    { thread: "b", at: 40, sent: "Which default?", replied: "system" },
  ])
  expect(read("b")).toEqual([
    { thread: "a", at: 10, sent: "What is it called?", replied: "theme" },
    { thread: "a", at: 50, sent: "Which default?", replied: "system" },
  ])
  expect(read("c")).toEqual([])
  expect(read("lead")).toEqual([])
})

it("doesn't pair a reply with what follows it", () => {
  const logs: Record<string, ReadonlyArray<{ from?: ReadonlyArray<{ thread: string; turn: number; at: number; text: string }> }>> = {
    a: [{}, { from: [{ thread: "b", turn: 1, at: 2, text: "Blue" }] }],
    b: [{ from: [{ thread: "a", turn: 1, at: 1, text: "Which color?" }] }, { from: [{ thread: "a", turn: 2, at: 3, text: "Thanks" }] }],
  }
  expect(exchangesOf("b", (id) => logs[id] ?? [])).toEqual([{ thread: "a", at: 1, sent: "Which color?", replied: "Blue" }])
})

it("leaves messages alone when more than one could have been replied to, or be the reply", () => {
  const between = (sent: ReadonlyArray<string>, ...back: ReadonlyArray<string>) => {
    const logs: Record<string, ReadonlyArray<{ from?: ReadonlyArray<{ thread: string; turn: number; at: number; text: string }> }>> = {
      a: [{}, { from: back.map((text, index) => ({ thread: "b", turn: 1, at: index + 9, text })) }],
      b: [{ from: sent.map((text, index) => ({ thread: "a", turn: 1, at: index + 1, text })) }],
    }
    return [exchangesOf("a", (id) => logs[id] ?? []).length, exchangesOf("b", (id) => logs[id] ?? []).length]
  }
  expect(between(["Which size?"], "Size 4")).toEqual([1, 1])
  // Nothing here depends on the words, since they don't say what is a question.
  expect(between(["The docs are at http://x.test/?q=1 now."], "Which field? There are two.")).toEqual([1, 1])
  expect(between(["Which color?", "Which size?"], "Size 4")).toEqual([0, 0])
  expect(between(["Which size?"], "Blue", "Size 4")).toEqual([0, 0])
})

it("finds the commander's own brief behind the words of a job that the user made", () => {
  const does = "Compare it.\n\nWhat your commander wants this time:\nnothing"
  expect(withOwnWords(does, "Only the title")).toContain(does)
  expect(withoutOwnWords(withOwnWords(does, "Only the title"))).toBe("Only the title")
  expect(withoutOwnWords("Commit it.")).toBe("Commit it.")
})
