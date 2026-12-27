import { Testing } from "@adeptus/core/testing"
import { App, Page } from "@adeptus/core/web"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { vi } from "vitest"
import { Folds, turnFold } from "./folds"

/** What a tab keeps, also when its page loads again. */
const tab = Effect.acquireRelease(
  Effect.sync(() => {
    const kept = new Map<string, string>()
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
    })
    return kept
  }),
  () => Effect.sync(() => vi.unstubAllGlobals()),
)
/** The folds as a page knows them that has just loaded. */
const loaded = Effect.provide(Folds.use(Effect.succeed), Folds.layer)
const steps = { turn: 2, name: "steps0" }

it.effect("keeps what a reader unfolded for as long as the tab is open, apart for each thread and each side", () => Effect.gen(function* () {
  const kept = yield* tab
  const open = Effect.map(loaded, (folds) => [folds.of("main", "a"), folds.of("side", "a"), folds.of("main", "b")].map(({ isOpen }) => isOpen(steps)))
  const folds = yield* loaded
  folds.of("main", "a").keep(steps, true)
  expect(folds.of("main", "a").isOpen(steps)).toBe(true)
  expect(yield* open).toEqual([true, false, false])
  const later = yield* loaded
  later.of("main", "a").keep(steps, false)
  expect(yield* open).toEqual([false, false, false])
  expect(kept.size).toBe(0)
}))

it.effect("tells once that the reader opened or closed one, so that their place is kept with it", () => Effect.gen(function* () {
  yield* tab
  const folds = yield* loaded
  const unfolded = folds.of("main", "a")
  expect(unfolded.changed()).toBe(false)
  unfolded.keep(steps, true)
  expect([unfolded.changed(), unfolded.changed()]).toEqual([true, false])
}))

it.effect("draws a fold as its reader left it from the first time on, under an id that no other has", () => Effect.gen(function* () {
  yield* tab
  const before = yield* loaded
  before.of("side", "a").keep({ turn: 1, name: "notes1" }, true)
  // The same turn on both sides, so that only the side tells their folds apart.
  const places = (["main", "side"] as const).flatMap((pane) => [0, 1].flatMap((part) => (["steps", "edits", "notes"] as const).map((kind) => ({ at: { pane, thread: "a", turn: 1, part }, kind }))))
  const page = Page.define({ path: "/", provides: Folds.layer, view: (_, ui) => ui.el("div", {}, ...places.map(({ at, kind }) => turnFold(ui, { at, kind, class: kind, words: [kind], content: () => [ui.el("p", {}, "In it")] }))) })
  const server = yield* Testing.server(App.define({ pages: [page] }))
  const html = yield* Effect.flatMap(server.fetch("/"), (response) => Effect.promise(() => response.text()))
  const lines = Array.from(html.matchAll(/<button[^>]* id="([^"]+)-trigger"[^>]* aria-expanded="([^"]+)"/g), ([, id, open]) => ({ id, open: open === "true" }))
  expect(lines.filter(({ open }) => open).map(({ id }) => id)).toEqual(["side-1-notes1"])
  expect(new Set(lines.map(({ id }) => id)).size).toBe(places.length)
}))
