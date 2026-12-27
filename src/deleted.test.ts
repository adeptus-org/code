import { Effect } from "effect"
import { expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { drawing, find, hold, paneOf, run, textOf, type Drawn } from "./testing/page.fake"
import type { Layout } from "./model/threads"
import { fakeThreads, panes, thread } from "./testing/threads.fake"

for (const layout of ["sidebar", "sides"] satisfies ReadonlyArray<Layout>) {
  it.effect(`keeps saying that a thread was deleted, and catches the focus it had, in the layout "${layout}"`, () =>
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => vi.stubGlobal("EventSource", class extends EventTarget { close() {} }).stubGlobal("sessionStorage", { getItem: () => null })),
        () => Effect.sync(() => vi.unstubAllGlobals()),
      )
      const removed = new Set<string>()
      const draw = yield* drawing(fakeThreads(removed, thread, () => false, { layout, threads: [thread] }))
      const said = (page: Drawn, name: string) => textOf(find(paneOf(page, name), (node) => node.attributes.role === "status")!)
      const noticeOf = (page: Drawn, name: string) => find(paneOf(page, name), (node) => node.attributes.class === "conversation")!

      const pair = "/t/a1?with=b2"
      for (const [name, id] of [["main", "a1"], ["side", "b2"]] as const) {
        removed.clear()
        const open = yield* draw(pair)
        const [body, box, focus, mounted] = [{}, { isConnected: true, closest: () => null }, vi.fn(), new AbortController()]
        const doc = Object.assign(new EventTarget(), { body, activeElement: box as object })
        yield* run(paneOf(open, name), Object.assign(new EventTarget(), { ownerDocument: doc, contains: (node: unknown) => node === box }), mounted.signal)

        // The message box goes with the focus in it, and the page draws the missing pane.
        removed.add(id)
        box.isConnected = false
        doc.activeElement = body
        mounted.abort()
        const gone = yield* draw(pair, open)
        expect(find(paneOf(gone, name), (node) => /^h[12]$/.test(node.tag))).toMatchObject({ attributes: { tabindex: "-1" } })
        const missing = new AbortController()
        yield* hold(find(paneOf(gone, name), (node) => /^h[12]$/.test(node.tag))!, { isConnected: true, focus }, missing.signal)
        yield* run(noticeOf(gone, name), { ownerDocument: doc }, missing.signal)
        expect(focus).toHaveBeenCalledTimes(1)

        let page = gone
        for (let redraw = 0; redraw < 3; redraw++) {
          page = yield* draw(pair, page)
          expect(said(page, name)).toBe("This thread was deleted.")
        }
      }

      // Nobody saw this one, so the page can't know that it was deleted.
      const link = "/t/a1?with=never"
      removed.clear()
      const wrong = yield* draw(link)
      yield* run(noticeOf(wrong, "side"), { ownerDocument: { body: {} } }, new AbortController().signal)
      expect(said(yield* draw(link, wrong), "side")).toBe("This thread was deleted or the link is incorrect.")
    }).pipe(Effect.provide(panes)),
  )
}
