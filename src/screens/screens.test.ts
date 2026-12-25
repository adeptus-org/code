import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, normalize } from "node:path"
import { expect, it } from "@effect/vitest"

const files = readdirSync("src", { recursive: true, encoding: "utf8" }).map((name) => join("src", name))

// In a circle, one file reads what another hasn't made yet, and which one depends on where the loading starts.
it("has no files that import each other in a circle", () => {
  const code = new Set(files.filter((file) => file.endsWith(".ts") && !file.startsWith("src/.adeptus/")))
  const importsOf = (file: string) => Array.from(readFileSync(file, "utf8").matchAll(/^(?:(?:import|export)\b[^"']*?\bfrom|import) "(\.[^"]+)"/gm), ([, path]) => normalize(join(dirname(file), path!)))
    .flatMap((path) => [path + ".ts", path + "/index.ts"].filter((name) => code.has(name)))
  const done = new Set<string>()
  const circles: Array<string> = []
  const follow = (file: string, from: ReadonlyArray<string>) => {
    if (from.includes(file)) return void circles.push([...from.slice(from.indexOf(file)), file].join(" > "))
    if (done.has(file)) return
    for (const next of importsOf(file)) follow(next, [...from, file])
    done.add(file)
  }
  code.forEach((file) => follow(file, []))
  expect(importsOf("src/app.ts")).toContain("src/screens/shell/shell.ts")
  expect(circles).toEqual([])
})

it("gives every style sheet of a screen its place in the order", () => {
  const listed = Array.from(readFileSync("src/style.css", "utf8").matchAll(/^@import "\.\/(screens\/[^"]+)";/gm), ([, path]) => "src/" + path)
  expect(listed.toSorted()).toEqual(files.filter((file) => file.startsWith("src/screens/") && file.endsWith(".css")).toSorted())
})
