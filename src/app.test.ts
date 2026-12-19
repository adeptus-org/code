import { Effect } from "effect"
import { expect, it } from "@effect/vitest"
import { Testing } from "@adeptus/core/testing"
import { app } from "./app"

// The router runs without a browser: in-memory history, no session, no cache and
// nothing drawing the screens. Pages that read a service get it from
// `Testing.router(app, { services })`, a Layer of the test's own. `it.effect` gives
// the test a Scope and a TestClock: move time with `TestClock.adjust`.
it.effect("opens a trail from the list", () =>
  Effect.gen(function* () {
    const router = yield* Testing.router(app)
    yield* router.navigate("/trails/Calima")
    expect((yield* router.state).screen).toMatchObject({
      _tag: "Ready",
      href: "/trails/Calima",
      data: "Notes for Calima",
    })
  }),
)
