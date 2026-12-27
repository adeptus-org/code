import * as NodeServices from "@effect/platform-node/NodeServices"
import { it } from "@effect/vitest"
import { Effect, Layer, type Scope } from "effect"
import { Git } from "../server/git/git.server"
import { crewsLayer } from "../server/turns/crews.server"

const services = Layer.mergeAll(Git.layer, crewsLayer()).pipe(Layer.provideMerge(NodeServices.layer))

/** A test against the real clock, processes and files of this machine. The crews are only in memory, also when it starts the
 * turns again. */
export const live = <A, E>(name: string, test: () => Effect.Effect<A, E, Layer.Success<typeof services> | Scope.Scope>, timeout?: number) =>
  it.live(name, () => Effect.provide(test(), services), timeout)
