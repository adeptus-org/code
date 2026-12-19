import { Layer } from "effect"

// Server-only services. This module never reaches the browser.
// Built once for the server and released on shutdown: pools, clients, the app Logger.
export const appLayer = Layer.empty
// Built for each request over appLayer: a Layer, or a function from the current
// Request to a Layer (a session, a client for the current user).
export const services = Layer.empty
