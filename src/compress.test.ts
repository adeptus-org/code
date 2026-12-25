import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { gunzipSync } from "node:zlib"
import { Effect } from "effect"
import { expect, it } from "@effect/vitest"
import { compressed } from "../scripts/compress"

const ask = (path: string, encoding = "gzip, br") => new Request("http://localhost" + path, { headers: { "accept-encoding": encoding } })
const bytes = (response: Response | undefined) => Effect.promise(async () => Buffer.from(await response!.arrayBuffer()))

it.live("compresses what the stable copy sends, and holds nothing back", () => Effect.gen(function* () {
  const dir = yield* Effect.acquireRelease(Effect.promise(() => mkdtemp(join(tmpdir(), "client-"))), (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })))
  yield* Effect.promise(async () => {
    await mkdir(join(dir, "assets"))
    await writeFile(join(dir, "assets/index-1.js"), "let a = 1\n".repeat(500))
    await writeFile(join(dir, "secret.js"), "no")
  })
  let part: ReadableStreamDefaultController<Uint8Array>
  let left = false
  const types: Readonly<Record<string, string>> = { "/": "text/html; charset=utf-8", "/api/events": "text/event-stream", "/_data/log": "application/json" }
  const entry = compressed({
    render: () => new Response(new ReadableStream<Uint8Array>({ start: (controller) => { part = controller }, cancel: () => { left = true } }), { status: 404, headers: { "content-type": types["/"]!, "set-cookie": "a=1" } }),
    handleRequest: (request) => new Response("data: ".repeat(500), { headers: { "content-type": types[new URL(request.url).pathname]!, "content-length": "3000" } }),
  }, dir)
  const handle = (path: string, encoding?: string) => Effect.promise(async () => entry.handleRequest!(ask(path, encoding), async () => ""))

  const data = yield* handle("/_data/log")
  expect(data?.headers.get("content-length")).toBeNull()
  expect(gunzipSync(yield* bytes(data)).toString()).toBe("data: ".repeat(500))
  const plain = yield* handle("/_data/log", "br")
  expect([plain?.headers.get("content-encoding"), plain?.headers.get("vary")]).toEqual([null, "accept-encoding"])
  expect((yield* bytes(plain)).length).toBe(3000)
  expect((yield* handle("/api/events"))?.headers.get("content-encoding")).toBeNull()
  const script = yield* handle("/assets/index-1.js")
  expect(script?.headers.get("content-type")).toContain("javascript")
  expect(gunzipSync(yield* bytes(script)).length).toBe(5000)
  expect(yield* bytes(yield* handle("/assets/..%2Fsecret.js").pipe(Effect.map((response) => response ?? new Response("none"))))).toEqual(Buffer.from("none"))

  // A page is sent in parts, and what the reader has must be readable before the next one is there.
  const page = yield* Effect.promise(async () => entry.render(ask("/"), ""))
  expect([page.status, page.headers.getSetCookie()]).toEqual([404, ["a=1"]])
  const reader = page.body!.pipeThrough(new DecompressionStream("gzip") as ReadableWritablePair<Uint8Array, Uint8Array>).getReader()
  part!.enqueue(new TextEncoder().encode("<h1>First</h1>"))
  const first = yield* Effect.promise(() => reader.read()).pipe(Effect.timeout("5 seconds"))
  expect(new TextDecoder().decode(first.value)).toBe("<h1>First</h1>")
  yield* Effect.promise(() => reader.cancel())
  yield* Effect.sync(() => left).pipe(Effect.delay("10 millis"), Effect.repeat({ until: Boolean }), Effect.timeout("5 seconds"))
}))
