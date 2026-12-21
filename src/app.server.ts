import { threadServices } from "./threads.server"
import { Effect, Layer } from "effect"
import { messagingRoutes } from "./messages.server"
import { WorkingTree } from "./tree.server"
import { routes as turnRoutes, ServerOrigin, Turns } from "./turns.server"

// Server-only services. This module never reaches the browser.
// Built once for the server and released on shutdown, which stops any running turn and the
// working tree's watcher.
export const appLayer = threadServices.pipe(Layer.provideMerge(Layer.mergeAll(Turns.layer, WorkingTree.layer)))
// A turn gives its CLI the request's origin to reach the messaging tools. The first request also
// resumes work a restart left waiting. Any page can send that one, so only its port is trusted.
export const services = (request: Request) => {
  const { origin, port } = new URL(request.url)
  return Layer.effect(ServerOrigin, Effect.flatMap(Turns, (turns) => turns.resume).pipe(
    Effect.provideService(ServerOrigin, "http://localhost:" + port),
    Effect.as(origin),
  ))
}
// Extra HTTP endpoints, served by the generated entry under /api: the turns' events, and the
// messaging tools each turn's CLI calls.
export const routes = Layer.mergeAll(turnRoutes, messagingRoutes)
