import * as NodeServices from "@effect/platform-node/NodeServices"
import { it } from "@effect/vitest"
import { Effect, type Scope } from "effect"

/** A test against the real clock, processes and files of this machine. */
export const live = <A, E>(name: string, test: () => Effect.Effect<A, E, NodeServices.NodeServices | Scope.Scope>, timeout?: number) =>
  it.live(name, () => Effect.provide(test(), NodeServices.layer), timeout)
