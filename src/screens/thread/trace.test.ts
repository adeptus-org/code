import { Testing } from "@adeptus/core/testing"
import { App, Page } from "@adeptus/core/web"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import type { Status } from "../../model/turn"
import { Folds } from "../place/folds"
import { drawTrace } from "./trace"

const page = (status: Status) => Effect.gen(function* () {
  const home = Page.define({ path: "/", provides: Folds.layer, view: (_, ui) => drawTrace(ui, { pane: "main", thread: "a", turn: 1, part: 0 }, {
    steps: ["one", "two"].map((label, at) => ({ id: label, name: "Bash", kind: "Bash", label, at, state: "running" as const })),
    status, elapsed: 2, model: "m", mode: "plan",
  }, { pane: "main", href: (step) => "?step=" + step, open: undefined }) })
  const server = yield* Testing.server(App.define({ pages: [home] }))
  return yield* Effect.flatMap(server.fetch("/"), (response) => Effect.promise(() => response.text()))
})

it.effect("lists the steps of a turn that runs in the page itself, for a browser without JavaScript", () => Effect.gen(function* () {
  for (const status of [{ _tag: "Running", model: "m" }, { _tag: "Failed", reason: "Stopped." }] as const)
    expect((yield* page(status)).match(/class="step"/g)).toHaveLength(2)
}))
