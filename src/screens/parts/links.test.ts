import { expect, it } from "@effect/vitest"
import { app } from "../../app"
import { threadPage } from "../thread/thread"
import { pairHref, threadHref } from "./links"

// The links have a tree of their own, so that they don't need the app that draws them.
it("links to a thread where the app has its page", () => {
  const search = { write: "1", about: "a b", panel: "crew", step: "s/1" } as const
  expect(threadHref("a/ é")).toBe(app.href(threadPage, { id: "a/ é" }))
  expect(threadHref("a1", { ...search, turn: 2 })).toBe(app.href(threadPage, { id: "a1" }, { search }) + "#turn-2")
  expect(pairHref("a1", "b 2")).toBe(app.href(threadPage, { id: "a1" }, { search: { with: "b 2" } }))
})
