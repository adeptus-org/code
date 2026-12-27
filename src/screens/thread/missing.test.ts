import { Effect } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { Turn } from "../../model/turn"
import { mounting } from "../../testing/page.fake"
import { panes, thread } from "../../testing/threads.fake"
import { paneFocus } from "./focus"
import { noticeFor } from "./missing"

it.effect("recovers a deleted pane's draft and moves only the focus its removal lost", () =>
  Effect.gen(function* () {
    const turn = yield* Turn
    class Source extends EventTarget { close() {} }
    const saved = JSON.stringify({ ...thread, text: "Keep this draft" })
    yield* Effect.acquireRelease(
      Effect.sync(() => vi.stubGlobal("EventSource", Source).stubGlobal("sessionStorage", {
        getItem: (key: string) => key === "adeptus-code:draft:a1" ? saved : null,
      })),
      () => Effect.sync(() => vi.unstubAllGlobals()),
    )
    yield* turn.watch("a1", 1)
    yield* TestClock.adjust(0)
    for (const location of ["composer", "elsewhere", "other pane", "blurred"]) {
      const focus = vi.fn()
      const field = { isConnected: true, closest: () => null }
      const body = {}
      const doc = Object.assign(new EventTarget(), { body, activeElement: location === "elsewhere" ? body : field })
      const pane = Object.assign(new EventTarget(), {
        ownerDocument: doc,
        contains: (node: unknown) => node === field,
      }) as unknown as HTMLElement
      const mounted = yield* mounting
      const { on, track } = paneFocus()
      for (const [name, hears] of Object.entries(on)) pane.addEventListener(name, hears as (event: Event) => void)
      track(pane, turn, mounted.signal)
      doc.activeElement = location === "other pane" ? {} : body
      pane.dispatchEvent(new Event("focusout"))
      if (location === "blurred") yield* Effect.yieldNow
      field.isConnected = false
      yield* mounted.left
      expect(yield* noticeFor(turn, "a1", doc as unknown as Document, () => ({ focus }))).toEqual({ deleted: true, draft: "Keep this draft" })
      expect(focus).toHaveBeenCalledTimes(location === "composer" ? 1 : 0)
    }
  }).pipe(Effect.provide(panes)),
)
