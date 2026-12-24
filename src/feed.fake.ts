import { Context, Effect, Exit, Layer, Scope, Stream } from "effect"
import { Store } from "@adeptus/core/advanced"
import { Testing } from "@adeptus/core/testing"
import { app } from "./app"
import type { fakeThreads } from "./threads.fake"
import { Thread } from "./threads"
import { LiveFeed, Logs, showing, type OpenedPage } from "./turn"

const routerOver = (services: ReturnType<typeof fakeThreads>) => Testing.router(app, { services })
type Router = Effect.Success<ReturnType<typeof routerOver>>

/** `services` with the app's feed over them. No page is drawn in a router's test, so `feed` tells it what the router
 * shows, as the page's root would. For a thread's page, start it once the router has read one. */
export const feeding = (services: ReturnType<typeof fakeThreads>) => Effect.gen(function* () {
  // The feed and the pages have to know the same of each thread, and the router makes its own.
  let logs = Context.get(yield* Layer.build(Logs.layer), Logs)
  const read = Context.get(yield* Layer.build(services), Thread)
  const shared = Layer.succeed(Thread, (args, fetch) => Effect.andThen(Effect.map(Effect.serviceOption(Logs), (own) => { if (own._tag === "Some") logs = own.value }), read(args, fetch)))
  return {
    services: Layer.merge(services, shared),
    feed: (router: Router) => Effect.gen(function* () {
      const own = logs
      const known = Layer.succeed(Logs, own)
      const feed = Context.get(yield* Layer.build(LiveFeed.layer.pipe(Layer.provide(Layer.merge(services, known)))).pipe(Store.provide(router.store)), LiveFeed)
      let shown = yield* Scope.make()
      let last = ""
      yield* Stream.runForEach(router.changes, ({ screen }) => Effect.gen(function* () {
        const at = screen._tag + screen.href
        if (at === last) return
        last = at
        yield* Scope.close(shown, Exit.void)
        shown = yield* Scope.make()
        const url = new URL(screen.href, "http://localhost")
        if (screen._tag !== "Ready" || !url.pathname.startsWith("/t/")) return
        if (own !== logs) return yield* Effect.die("The feed started before the router had read a thread.")
        yield* showing({ id: url.pathname.slice(3), with: url.searchParams.get("with") ?? undefined }, screen.data as OpenedPage).pipe(
          Scope.provide(shown), Effect.provide(known), Effect.provideService(LiveFeed, feed))
      })).pipe(Effect.forkScoped)
      return feed
    }),
  }
})
