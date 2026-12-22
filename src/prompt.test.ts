import { expect, it } from "@effect/vitest"
import { readPrompt } from "./prompt"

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
  expect(readPrompt({ text: pasted, forwarded: true, from: [{ thread: b, turn: 2, at: 5, text: pasted }] })).toEqual({ _tag: "Notes", notes: [{ thread: b, at: 5, text: pasted }] })
})
