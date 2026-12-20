import { expect, it } from "@effect/vitest"
import { previewLine } from "./markdown"

it("previews prose rather than code blocks or Markdown decorations", () => {
  expect(previewLine("```ts\nconst x = 2\n```\n`────────`\n**Read** `src/app.ts` and [docs](https://example.com).\nMore")).toBe("Read src/app.ts and docs.")
  expect(previewLine("```\nunfinished")).toBeUndefined()
})
