import * as NodeServices from "@effect/platform-node/NodeServices"
import { it } from "@effect/vitest"
import { Effect, Layer, type Scope } from "effect"
import { Git } from "../server/git/git.server"

const services = Layer.provideMerge(Git.layer, NodeServices.layer)

/** A test against the real clock, processes and files of this machine. */
export const live = <A, E>(name: string, test: () => Effect.Effect<A, E, NodeServices.NodeServices | Git | Scope.Scope>, timeout?: number) =>
  it.live(name, () => Effect.provide(test(), services), timeout)
