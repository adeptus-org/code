import { readdirSync, readFileSync } from "node:fs"
import { expect, it } from "@effect/vitest"

it("keeps every color value in the token file", () => {
  const colors = /#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\b|\b(?:rgba?|hsla?|oklch|lch|lab)\(/i
  const views = readdirSync("src").filter((name) => /\.(css|ts)$/.test(name) && !/^tokens\.|\.(server|test|fake)\.ts$/.test(name))
  const found = views.flatMap((name) => readFileSync("src/" + name, "utf8").split("\n").flatMap((line, index) => colors.test(line) ? [`${name}:${index + 1} ${line.trim()}`] : []))
  expect(views).toContain("style.css")
  expect(found).toEqual([])
})
