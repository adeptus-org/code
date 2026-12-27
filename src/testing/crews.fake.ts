import { Context, Effect, Layer } from "effect"
import * as Domain from "@alchemy.run/domain"
import { PersonApi } from "../domain/PersonApi.api"
import { ofConversation } from "../server/turns/person.server"
import { Turns } from "../server/turns/turns.server"

/** What the forms and pages send to the crews of `turns`, for as long as the test runs. */
export const personOf = (turns: Turns["Service"]) => Effect.map(Layer.build(PersonApi.layerClientInProcess.pipe(
  Layer.provide(ofConversation), Layer.provide(Layer.succeed(Turns, turns)), Layer.provide(Layer.succeed(Domain.DefaultConsistency, "strong")),
)), Context.get(PersonApi.Client))
