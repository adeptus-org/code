import * as NodeServices from "@effect/platform-node/NodeServices"
import { it } from "@effect/vitest"
import { Effect, Exit, Layer, Scope } from "effect"
import { Git } from "../server/git/git.server"
import { crewsLayer } from "../server/turns/crews.server"

const services = Layer.mergeAll(Git.layer, crewsLayer()).pipe(Layer.provideMerge(NodeServices.layer))

/** A scope that a test closes itself, such as that of a server that it starts again. It ends with the test at the latest, or
 * the agents of one that failed first would go on for good. */
export const ownScope = Effect.acquireRelease(Scope.make(), (scope) => Scope.close(scope, Exit.void))

/** A test against the real clock, processes and files of this machine. The crews are only in memory, also when it starts the
 * turns again. */
export const live = <A, E>(name: string, test: () => Effect.Effect<A, E, Layer.Success<typeof services> | Scope.Scope>, timeout?: number) =>
  it.live(name, () => Effect.provide(test(), services), timeout)
