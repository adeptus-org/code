import { Effect } from "effect"
import { expect, it } from "@effect/vitest"
import { Testing } from "@adeptus/core/testing"
import { app } from "../../app"
import { options } from "../../app.server"
import { fakeThreads, thread } from "../../testing/threads.fake"
import { connectWords } from "./plans"

it.effect("asks on New thread only for a plan that isn't connected", () =>
  Effect.gen(function* () {
    expect(connectWords({})).toEqual([])
    expect(connectWords({ claude: "connected", codex: "connected" })).toEqual([])
    expect(connectWords({ claude: "connected", codex: "disconnected" })).toEqual(["Connect your ChatGPT plan"])
    expect(connectWords({ claude: "disconnected" })).toEqual(["Connect your Claude plan"])
    expect(connectWords({ claude: "disconnected", codex: "missing" })).toEqual(["Connect your Claude and ChatGPT plans"])
    for (const [plans, shows] of [[{}, false], [{ claude: "connected", codex: "connected" }, false], [{ claude: "connected", codex: "disconnected" }, true]] as const) {
      const server = yield* Testing.server(app, { ...options, services: fakeThreads(new Set(), thread, () => false, { layout: "sidebar", threads: [thread], plans }) })
      const html = yield* Effect.flatMap(server.fetch("/?new=1"), (response) => Effect.promise(() => response.text()))
      expect(html.includes("connect-button")).toBe(shows)
    }
  }))
