import { expect, it } from "@effect/vitest"
import { firstSentence, lastSentence, previewLine } from "./markdown"

it("previews prose rather than code blocks or Markdown decorations", () => {
  expect(previewLine("```ts\nconst x = 2\n```\n`────────`\n**Read** `src/app.ts` and [docs](https://example.com).\nMore")).toBe("Read src/app.ts and docs.")
  expect(previewLine("```\nunfinished")).toBeUndefined()
})

it("gives how a reply ends in one sentence, past code and list marks", () => {
  expect(lastSentence("I read `src/app.ts`. First.\n\n- Built it\n- Tests pass. **Nothing** is left in `a.b.ts`.\n\n```\nnpm test\n```")).toBe("Nothing is left in a.b.ts.")
  expect(lastSentence("")).toBeUndefined()
})

it("names a job by its first sentence", () => {
  expect(firstSentence("\nFix `src/app.ts`, version 1.2. Then test it.\nMore")).toBe("Fix `src/app.ts`, version 1.2")
  expect(firstSentence("Do these:\n- One")).toBe("Do these")
  expect(firstSentence("")).toBe("")
})
