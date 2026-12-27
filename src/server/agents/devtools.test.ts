import { createServer } from "node:http"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import * as NodeServices from "@effect/platform-node/NodeServices"
import { Effect } from "effect"
import { expect, it } from "@effect/vitest"
import { askDevtools, devtoolsOf } from "./devtools.server"

/** A server like the DevTools' own: it wants a session, and has none that it didn't start. */
const devServer = (label: string, port = 0) => Effect.acquireRelease(
  Effect.callback<{ url: string; port: number; close: () => void }>((resume) => {
    const sessions = new Set<string>()
    const server = createServer(async (request, response) => {
      let body = ""
      for await (const chunk of request) body += chunk
      const session = String(request.headers["mcp-session-id"] ?? "")
      const { id, method, params } = body === "" ? { id: undefined, method: "", params: undefined } : JSON.parse(body)
      const answer = (status: number, message: object, headers = {}) =>
        response.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify({ jsonrpc: "2.0", id, ...message }))
      if (request.method !== "POST") return response.writeHead(405).end()
      if (method === "initialize") {
        const made = label + sessions.size
        sessions.add(made)
        return answer(200, { result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "adeptus-devtools", version: "1" } } }, { "mcp-session-id": made })
      }
      if (!sessions.has(session)) return answer(404, { error: { code: -32600, message: "Unknown session" } })
      if (id === undefined) return response.writeHead(202).end()
      if (method === "tools/list") return answer(200, { result: { tools: [{ name: "navigate", description: "Go to a page", inputSchema: { type: "object", properties: { href: { type: "string" } } } }] } })
      const { href } = params.arguments
      if (href === undefined) return answer(200, { error: { code: -32602, message: "Missing key at href" } })
      answer(200, { result: { content: [{ type: "text", text: href === "/none" ? "No such page" : `${label} opened ${href}` }], isError: href === "/none" } })
    })
    server.listen(port, "localhost", () => {
      const { port } = server.address() as AddressInfo
      resume(Effect.succeed({ url: `http://localhost:${port}/__adeptus/mcp`, port, close: () => { server.closeAllConnections(); server.close() } }))
    })
  }),
  ({ close }) => Effect.sync(close),
)

it.live("reaches the DevTools of a dev server that starts and restarts during a turn", () => Effect.gen(function* () {
  const first = yield* devServer("first")
  expect(yield* askDevtools(first.url)).toContain("Go to a page")
  expect(yield* askDevtools(first.url, "navigate", { href: "/inbox" })).toBe("first opened /inbox")
  // Neither sounds as if the dev server were down.
  expect((yield* Effect.flip(askDevtools(first.url, "navigate"))).message).toBe("Missing key at href")
  expect((yield* Effect.flip(askDevtools(first.url, "navigate", { href: "/none" }))).message).toBe("No such page")
  expect((yield* Effect.flip(askDevtools(first.url, "navigte"))).message).toContain("They have navigate.")
  first.close()
  expect((yield* Effect.flip(askDevtools(first.url, "navigate", { href: "/" }))).message).toContain("Is your dev server running")
  yield* devServer("second", first.port)
  expect(yield* askDevtools(first.url, "navigate", { href: "/" })).toBe("second opened /")
}))

it.live("finds the DevTools that a project registers, and only on this computer", () => Effect.gen(function* () {
  const folder = yield* Effect.acquireRelease(Effect.promise(() => mkdtemp(join(tmpdir(), "devtools-"))), (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })))
  const registers = (url: string) => Effect.promise(() => writeFile(join(folder, ".mcp.json"), JSON.stringify({ mcpServers: { adeptus: { type: "http", url } } })))
  expect(yield* devtoolsOf(folder, 5300)).toBeUndefined()
  yield* registers("https://example.com/__adeptus/mcp")
  expect(yield* devtoolsOf(folder, 5300)).toBeUndefined()
  yield* registers("http://localhost:5173/__adeptus/mcp")
  expect(yield* devtoolsOf(folder)).toBe("http://localhost:5173/__adeptus/mcp")
  expect(yield* devtoolsOf(folder, 5300)).toBe("http://localhost:5300/__adeptus/mcp")
  yield* registers("http://127.0.0.1:5173/__adeptus/mcp")
  expect(yield* devtoolsOf(folder, 5300)).toBe("http://127.0.0.1:5300/__adeptus/mcp")
}).pipe(Effect.provide(NodeServices.layer)))
