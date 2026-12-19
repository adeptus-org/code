import { threadServices } from "./threads.server"
import { Layer } from "effect"
import { WorkingTree } from "./tree.server"
import { Turns } from "./turns.server"

// Server-only services. This module never reaches the browser.
// Built once for the server and released on shutdown, which stops any running turn and the
// working tree's watcher.
export const appLayer = Layer.mergeAll(Turns.layer, WorkingTree.layer)
// Built for each request over appLayer: a Layer, or a function from the current
// Request to a Layer (a session, a client for the current user).
export const services = threadServices
// Extra HTTP endpoints, served by the generated entry under /api.
export { routes } from "./turns.server"
