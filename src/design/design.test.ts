import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, normalize } from "node:path"
import { expect, it } from "@effect/vitest"

const files = (dir: string) => readdirSync(dir, { recursive: true, encoding: "utf8" })
  .filter((name) => /\.(css|ts)$/.test(name) && !/^\.adeptus|\.(server|test|fake)\.ts$/.test(name)).map((name) => join(dir, name))
/** What a file imports from this repository. Packages are left out. */
const imports = (file: string) => Array.from(readFileSync(file, "utf8").matchAll(/(?:\bfrom|\bimport|@import)\s*\(?\s*(?:url\(\s*)?["']([^"']+)["']/g), ([, path]) => path!)
  .filter((path) => path.startsWith(".") || path.startsWith("/")).map((path) => normalize(join(dirname(file), path)))

it("keeps every color value in the token file", () => {
  const colors = /#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\b|\b(?:rgba?|hsla?|oklch|lch|lab)\(/i
  const views = files("src").filter((name) => name !== "src/design/tokens.css")
  const found = views.flatMap((name) => readFileSync(name, "utf8").split("\n").flatMap((line, index) => colors.test(line) ? [`${name}:${index + 1} ${line.trim()}`] : []))
  expect(views).toEqual(expect.arrayContaining(["src/style.css", "src/design/index.ts"]))
  expect(found).toEqual([])
})

it("knows nothing about the app", () => {
  const outside = files("src/design").flatMap((file) => imports(file).filter((path) => !path.startsWith("src/design/")).map((path) => `${file} imports ${path}`))
  expect(outside).toEqual([])
})

it("is used only through its entry", () => {
  const around = files("src").filter((file) => !file.startsWith("src/design/"))
    .flatMap((file) => imports(file).filter((path) => path.startsWith("src/design/") && path !== "src/design/index.css").map((path) => `${file} imports ${path}`))
  expect(around).toEqual([])
})
