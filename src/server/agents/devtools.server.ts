import { Effect, FileSystem } from "effect"
import { McpClient, McpProtocol } from "effect/ai"
import { FetchHttpClient } from "effect/http"
import { join } from "node:path"

// A project made with Adeptus has DevTools, which its dev server answers for as an MCP server. An agent
// starts that dev server in the middle of its turn. Claude Code connects to it whenever it comes up, also
// after a restart. Codex only tries when the turn starts, so it gets a tool of this server that asks for it.

const registered = /\/\/(localhost|127\.0\.0\.1):(\d+)\/__adeptus\/mcp/

/** Where the DevTools of the project in `folder` answer, if it has them: on `port`, or else on the one in its `.mcp.json`. */
export const devtoolsOf = Effect.fn("devtoolsOf")(function* (folder: string, port?: number) {
  const files = yield* FileSystem.FileSystem
  const [, host, written] = registered.exec(yield* Effect.orElseSucceed(files.readFileString(join(folder, ".mcp.json")), () => "")) ?? []
  return host === undefined ? undefined : `http://${host}:${port ?? written}/__adeptus/mcp`
})

/** The DevTools at `url` as Claude Code's flags. They win over the project's own entry of that name. */
export const claudeDevtools = (url: string): ReadonlyArray<string> => [
  "--mcp-config", JSON.stringify({ mcpServers: { adeptus: { type: "http", url } } }),
  "--allowedTools", "mcp__adeptus",
]

/** Calls `tool` of the DevTools at `url`, or lists their tools without one. Each call connects anew, since the
 * agent may have started its dev server again. */
export const askDevtools = (url: string, tool?: string, input: Readonly<Record<string, unknown>> = {}) => Effect.gen(function* () {
  const client = yield* McpClient.McpClient
  const tools = yield* client.listTools()
  if (tool === undefined) return JSON.stringify(tools.map(({ name, description, inputSchema }) => ({ name, description, arguments: inputSchema })))
  const found = tools.find(({ name }) => name === tool)
  if (found === undefined) return yield* Effect.fail(`The DevTools have no tool "${tool}". They have ${tools.map(({ name }) => name).join(", ")}.`)
  const { content, isError } = yield* client.callTool({ tool: found, arguments: input }, { timeout: "90 seconds" })
  const said = content.flatMap((block) => block.type === "text" ? [block.text] : []).join("\n")
  return yield* isError ? Effect.fail(said) : Effect.succeed(said)
}).pipe(
  Effect.provide(McpClient.layerHttp({ name: "adeptus-code", version: "1.0.0", url, protocol: McpProtocol.v2025_06_18, timeout: "10 seconds" })),
  Effect.provide(FetchHttpClient.layer),
  Effect.catchTag("McpClientError", ({ message, cause }) => Effect.fail(
    // An error with a code is their answer, such as one about the arguments.
    (cause._tag === "ProtocolError" || cause._tag === "HttpError") && cause.code !== undefined ? cause.description ?? message
      : `The DevTools at ${url} didn't answer: ${message}. Is your dev server running on that port?`)),
)
