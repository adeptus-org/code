import { Effect } from "effect"
import { expect, it } from "@effect/vitest"
import { Testing } from "@adeptus/core/testing"
import { app } from "./app"

// The server answers in process, as the built server entry does, without a port.
// Give it the action groups of `src/**/*.actions.server.ts` with `actions`, and the
// services of `src/app.server.ts` with `services` (built once) or `requestLayer`.
it.effect("renders a trail on the server", () =>
  Effect.gen(function* () {
    const server = yield* Testing.server(app)
    const response = yield* server.fetch("/trails/Calima")
    expect(response.status).toBe(200)
    expect(yield* Effect.promise(() => response.text())).toContain("Notes for Calima")
  }),
)
