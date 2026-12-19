import { threadServices } from "./threads.server"
import { Layer } from "effect"
import { messagingRoutes } from "./messages.server"
import { WorkingTree } from "./tree.server"
import { routes as turnRoutes, ServerOrigin, Turns } from "./turns.server"

// Server-only services. This module never reaches the browser.
// Built once for the server and released on shutdown, which stops any running turn and the
// working tree's watcher.
export const appLayer = Layer.mergeAll(Turns.layer, WorkingTree.layer)
// Built for each request over appLayer: the threads' reads, and the address the request came
// to, which a turn it starts gives its CLI to reach the messaging tools.
export const services = (request: Request) =>
  Layer.merge(threadServices, Layer.succeed(ServerOrigin, new URL(request.url).origin))
// Extra HTTP endpoints, served by the generated entry under /api: the turns' events, and the
// messaging tools each turn's CLI calls.
export const routes = Layer.mergeAll(turnRoutes, messagingRoutes)
