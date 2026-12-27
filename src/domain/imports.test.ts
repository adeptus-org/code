import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "@effect/vitest"

const src = join(import.meta.dirname, "..")
/** What each file of the app imports, tests and their stand-ins aside. */
const imports = readdirSync(src, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".ts") && !/\.(test|fake)\.ts$/.test(file) && !file.startsWith(".adeptus"))
  .flatMap((file) => [...readFileSync(join(src, file), "utf8").matchAll(/^(?:import|export)\b[^"\n]* from "([^"]+)"/gm)].map(([, from]) => ({ file, from: from! })))

it("keeps the domain on the server, and out of everything but the model of the app", () => {
  const onServer = (file: string) => file.startsWith("server/") || file.startsWith("domain/") || file === "app.server.ts"
  expect(imports.filter(({ file, from }) => !onServer(file) && /alchemy|(^|\/)domain\//.test(from))).toEqual([])
  const inDomain = imports.filter(({ file }) => file.startsWith("domain/"))
  expect(inDomain.length).toBeGreaterThan(20)
  expect(inDomain.filter(({ from }) => !/^(@alchemy\.run\/domain|effect)(\/|$)|^(\.\.\/)+model\/|^\.\.?\/(?!\.\.)/.test(from))).toEqual([])
})
