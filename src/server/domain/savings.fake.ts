import * as Domain from "@alchemy.run/domain"
import { Effect, Layer, Schema } from "effect"

// A small model for the tests of the host: jars of coins. Each coin in a jar also puts one into the jar "tithe".
export const JarId = Schema.String.pipe(Schema.brand("JarId"))
export const jar = (id: string) => JarId.make(id)

export class CoinsDropped extends Domain.Event("CoinsDropped", { coins: Schema.Number }) {}
export class JarEmptied extends Domain.Event("JarEmptied", {}) {}
export class JarFull extends Domain.Rejection("JarFull", { room: Schema.Number }) {}
export class DropCoins extends Domain.Command("DropCoins", { input: { jar: JarId, coins: Schema.Number }, events: [CoinsDropped], rejects: [JarFull] }) {}
export class EmptyJar extends Domain.Command("EmptyJar", { input: { jar: JarId }, events: [JarEmptied] }) {}

const State = Schema.Struct({ coins: Schema.Number })
type State = typeof State.Type
const evolve = {
  CoinsDropped: ({ coins }: State, event: CoinsDropped) => ({ coins: coins + event.coins }),
  JarEmptied: () => ({ coins: 0 }),
}

export class Jar extends Domain.Aggregate("Jar", {
  id: JarId, state: State, initial: { coins: 0 }, commands: [DropCoins, EmptyJar], keyOf: (command) => command.jar,
  decide: {
    DropCoins: ({ coins }, command) => coins + command.coins > 1000 ? new JarFull({ room: 1000 - coins }) : [new CoinsDropped({ coins: command.coins })],
    EmptyJar: ({ coins }) => coins === 0 ? [] : [new JarEmptied({})],
  },
  evolve,
}) {}

/** One jar. Its history has one source for each key. */
export class JarCoins extends Domain.View("JarCoins", { from: [Jar], key: Jar, state: State, initial: { coins: 0 }, evolve }) {}

/** All jars together. Its history comes from every jar, through the objects that scan them. */
export class EveryDrop extends Domain.View("EveryDrop", {
  from: [Jar], key: Schema.String, keyOf: { Jar: () => "all" }, state: State, initial: { coins: 0 },
  evolve: { CoinsDropped: evolve.CoinsDropped, JarEmptied: (state: State) => state },
}) {}

export class Tithe extends Domain.Policy("Tithe", { from: Jar, on: [CoinsDropped] }) {}
/** `first` runs before each reaction. */
export const tithe = (first: Effect.Effect<void> = Effect.void) => Tithe.toLayer(Effect.gen(function* () {
  const jars = yield* Jar
  return Effect.fn(function* ({ source, envelope }) {
    if (source.id === "tithe") return
    yield* first
    yield* jars.send(new DropCoins({ jar: jar("tithe"), coins: 1 }), { commandId: `tithe:${source.id}:${envelope.seq}` }).pipe(Effect.catchTag("JarFull", () => Effect.void), Effect.orDie)
  })
}))

export class Savings extends Domain.Model("Savings", { aggregates: [Jar], views: [JarCoins, EveryDrop], policies: [Tithe] }) {}
export class SavingsApi extends Domain.Api("SavingsApi", { model: Savings, commands: ["DropCoins", "EmptyJar"], views: ["JarCoins", "EveryDrop"] }) {}
export const savings = (first?: Effect.Effect<void>) => Savings.layer(tithe(first))

/** The same domain before it had a view or a policy. */
const Early = Domain.Model("Savings", { aggregates: [Jar] })
export const early = Early.layer(Layer.empty)

/** The same domain, once its view of every drop reads tins instead of jars, with its version left as it was. */
class Tin extends Domain.Aggregate("Tin", { id: JarId, state: State, initial: { coins: 0 }, events: [CoinsDropped], evolve: { CoinsDropped: evolve.CoinsDropped } }) {}
class TinDrops extends Domain.View("EveryDrop", { from: [Tin], key: Schema.String, keyOf: { Tin: () => "all" }, state: State, initial: { coins: 0 }, evolve: { CoinsDropped: evolve.CoinsDropped } }) {}
export const changed = Domain.Model("Savings", { aggregates: [Jar, Tin], views: [TinDrops] }).layer(Layer.empty)
