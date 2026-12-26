import { Context, Effect, Layer, Queue, type Scope } from "effect"
import type { TurnEvent } from "../../model/turn"

/** A message for an agent at work: what to report once it has read it, and what it gets. */
export interface Letter {
  readonly event: Extract<TurnEvent, { _tag: "read" | "heard" }>
  readonly input: string
}

const makeMail = Effect.gen(function* () {
  const letters = yield* Queue.unbounded<Letter>()
  const posted = new Set<string>()
  /** What the agent's CLI took and the agent hasn't read. */
  const taken = new Map<string, Letter["event"]>()
  return {
    /** Leaves `letter` for the agent, once. */
    post: (letter: Letter) => Effect.suspend(() => {
      if (posted.has(letter.event.id)) return Effect.void
      posted.add(letter.event.id)
      return Effect.asVoid(Queue.offer(letters, letter))
    }),
    isPosted: (id: string) => posted.has(id),
    /** Hands each letter to the agent's CLI for as long as the scope lasts. `give` says whether the CLI takes it. One that
     * comes too late stays unread. */
    handOver: (give: (letter: Letter) => boolean): Effect.Effect<void, never, Scope.Scope> => Queue.take(letters).pipe(
      Effect.tap((letter) => Effect.sync(() => { if (give(letter)) taken.set(letter.event.id, letter.event) })),
      Effect.forever,
      Effect.forkScoped,
      Effect.asVoid,
    ),
    /** The CLI says that the agent read message `id`: what to report, the first time and only of a letter. */
    read: (id: string) => {
      const event = taken.get(id)
      taken.delete(id)
      return event
    },
    /** Whether the CLI has a message that the agent hasn't read, so that it isn't done after a result. */
    isPending: () => taken.size > 0,
  }
})

/** What reaches an agent in the middle of its turn. Each provider's CLI takes messages its own way, and says so its own way
 * once the agent reads one. All the rest is the same, and is here. */
export class Mail extends Context.Service<Mail, Effect.Success<typeof makeMail>>()("harness/Mail") {
  /** For one turn: no two turns may share it. */
  static readonly make = makeMail
  static readonly layer = Layer.effect(Mail, makeMail)
}
