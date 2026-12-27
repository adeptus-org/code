import { Effect, Schema } from "effect"
import { HttpRouter } from "effect/http"
import { expect, it } from "@effect/vitest"
import { messagingRoutes } from "./messages.server"
import { messagingPath, Turns } from "./turns.server"

const Listed = Schema.Struct({ result: Schema.Struct({ tools: Schema.Array(Schema.Struct({ name: Schema.String, inputSchema: Schema.Record(Schema.String, Schema.Unknown) })) }) })

/** The tools as an agent's CLI gets them at `path`. */
const toolsAt = Effect.fnUntraced(function* (path: string) {
  const { handler } = yield* Effect.acquireRelease(
    // Nothing here calls a tool, so none asks for what the server gives each request.
    Effect.sync(() => HttpRouter.toWebHandler(messagingRoutes, { disableLogger: true })),
    ({ dispose }) => Effect.promise(dispose),
  )
  const ask = (method: string, params: object, session?: string) => Effect.promise(() => handler(new Request("http://localhost" + path, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(session !== undefined && { "mcp-session-id": session, "mcp-protocol-version": "2025-06-18" }) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  }), Turns.context({} as Turns["Service"])))
  const opened = yield* ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } })
  const listed = yield* ask("tools/list", {}, opened.headers.get("mcp-session-id") ?? "")
  const text = yield* Effect.promise(() => listed.text())
  return (yield* Schema.decodeEffect(Schema.fromJsonString(Listed))(text.startsWith("{") ? text : /^data: ?(.*)$/m.exec(text)![1]!)).result.tools
})

interface Shape { readonly type?: string; readonly description?: string; readonly properties?: Readonly<Record<string, Shape>>; readonly items?: Shape; readonly anyOf?: ReadonlyArray<Shape> }
/** Each number in `shape`, by its path, with what explains it: its own words, or those of the list it is in. */
const numbersIn = (shape: Shape, at: string, words?: string): ReadonlyArray<readonly [at: string, type: string, words: string | undefined]> => [
  ...(shape.type === "number" || shape.type === "integer" ? [[at, shape.type, shape.description ?? words] as const] : []),
  ...Object.entries(shape.properties ?? {}).flatMap(([name, inside]) => numbersIn(inside, `${at}.${name}`)),
  ...(shape.items ? numbersIn(shape.items, at + "[]", shape.description) : []),
  ...(shape.anyOf ?? []).flatMap((one) => numbersIn(one, at, shape.description)),
]

it.effect("tells an agent of each number of its tools that it is a whole one, and what it is for", () =>
  Effect.gen(function* () {
    for (const path of [messagingPath(false), messagingPath(true)]) {
      const tools = yield* toolsAt(path)
      expect(tools.length).toBeGreaterThan(10)
      // `Schema.Number` would offer these as words, and lose the explanation.
      expect(JSON.stringify(tools)).not.toMatch(/NaN|Infinity/)
      const numbers = tools.flatMap(({ name, inputSchema }) => numbersIn(inputSchema, name))
      expect(numbers.map(([at]) => at).sort()).toEqual(["create_thread.step", "goal_done.goal", "reopen_goal.goal", "send_message.passes_on[]", "set_plan.steps[].based_on[]"])
      for (const [at, type, words] of numbers) expect([at, type, words]).toEqual([at, "integer", expect.stringMatching(/number/i)])
    }
  }))
