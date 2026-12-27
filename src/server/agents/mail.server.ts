import { Clock, Context, Effect, Layer, Queue, type Scope } from "effect"
import { shellCommand } from "../../model/step"
import type { TurnEvent } from "../../model/turn"

/** A message for an agent at work: what to report once it has read it, and what it gets. With `now`, its step is cut for it. */
export interface Letter {
  readonly event: Extract<TurnEvent, { _tag: "read" | "heard" }>
  readonly input: string
  readonly now?: boolean
}

/** How a provider's CLI takes messages. */
export interface Taker {
  /** Hands over a letter, and says whether the CLI takes it. One that comes too late stays unread. */
  readonly give: (letter: Letter) => Effect.Effect<boolean>
  /** Ends what the agent does now, with the commands that it waits for, and says whether it did anything. The turn goes on with
   * the next letter. */
  readonly cut: Effect.Effect<boolean>
  readonly report: (event: TurnEvent) => void
}

/** The tools that save a file. One is never cut, or nobody would know whether the file is whole. */
export const saves = new Set(["Edit", "Write", "NotebookEdit"])
/** For how long a message waits for a file to be saved, or for the CLI to say that it cut the step. After that the agent reads
 * it at its next step. */
export const cutPatience = "10 seconds"

/** A call in a few words: a command as it is, and any other with its tool. */
export const whatOf = ({ name, detail }: { readonly name: string; readonly detail: string }) => name === "Bash" ? shellCommand(detail) : `${name} ${detail}`.trim()

/** What an agent is told of the step that was cut for a message. */
export const cutNote = (what: string | undefined, after: number) => "Note from the server: the user cut your step short to have you read this at once. " +
  (what === undefined ? "No command was cut." : `Cut short: \`${what}\`, after ${after} s. It was ended, with all that it started, except what runs in the background. What it did before that is kept.`) +
  " This doesn't end your work: take the message into account, and go on with what is left."

const makeMail = Effect.gen(function* () {
  const letters = yield* Queue.unbounded<Letter>()
  const clock = yield* Clock.Clock
  const posted = new Set<string>()
  /** What the agent's CLI took and the agent hasn't read. */
  const taken = new Map<string, Letter["event"]>()
  /** The calls that run now, and since when. */
  const running = new Map<string, { readonly name: string; readonly what: string; readonly since: number }>()
  /** The calls that were cut. A CLI can tell of their end later. */
  const ended = new Set<string>()
  let cutting = false

  /** Cuts the step for `letter`, and gives it with a note on what was cut. */
  const cutFor = Effect.fnUntraced(function* (letter: Letter, { cut, report }: Taker) {
    yield* Effect.sleep("20 millis").pipe(Effect.repeat({ while: () => [...running.values()].some(({ name }) => saves.has(name)) }), Effect.timeoutOption(cutPatience))
    cutting = true
    const steps = [...running]
    const at = clock.currentTimeMillisUnsafe()
    const did = yield* cut.pipe(Effect.timeoutOrElse({ duration: cutPatience, orElse: () => Effect.succeed(false) }), Effect.ensuring(Effect.sync(() => { cutting = false })))
    if (!did) return letter
    const [first] = steps
    const what = first?.[1].what
    const after = first === undefined ? 0 : Math.floor((at - first[1].since) / 1000)
    for (const [id] of steps) {
      running.delete(id)
      ended.add(id)
    }
    report({ _tag: "cut", id: letter.event.id, steps: steps.map(([id]) => id), ...(what !== undefined && { what, after }) })
    return { ...letter, input: [cutNote(what, after), letter.input].join("\n\n") }
  })
  return {
    /** Leaves `letter` for the agent, once. */
    post: (letter: Letter) => Effect.suspend(() => {
      if (posted.has(letter.event.id)) return Effect.void
      posted.add(letter.event.id)
      return Effect.asVoid(Queue.offer(letters, letter))
    }),
    isPosted: (id: string) => posted.has(id),
    /** Hands each letter to the agent's CLI for as long as the scope lasts. */
    handOver: (taker: Taker): Effect.Effect<void, never, Scope.Scope> => Queue.take(letters).pipe(
      Effect.flatMap((letter) => letter.now ? cutFor(letter, taker) : Effect.succeed(letter)),
      Effect.tap((letter) => Effect.map(taker.give(letter), (took) => { if (took) taken.set(letter.event.id, letter.event) })),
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
    /** Follows what the agent does, and says whether to report it: a call that is being cut ends with the cut, not as failed. */
    follow: (event: TurnEvent) => {
      if (event._tag === "tool") running.set(event.id, { name: event.name, what: whatOf(event), since: clock.currentTimeMillisUnsafe() })
      if (event._tag !== "tool-done") return true
      if (ended.has(event.id) || (cutting && !event.ok && running.has(event.id))) return false
      running.delete(event.id)
      return true
    },
    /** The agent left call `id` running and does something else, so a cut leaves it alone. */
    leave: (id: string) => { running.delete(id) },
    /** Whether a message is on its way that the agent hasn't read, so that it isn't done after a result. */
    isPending: () => cutting || taken.size > 0,
  }
})

/** What reaches an agent in the middle of its turn. Each provider's CLI takes messages its own way, and says so its own way
 * once the agent reads one. All the rest is the same, and is here. */
export class Mail extends Context.Service<Mail, Effect.Success<typeof makeMail>>()("harness/Mail") {
  /** For one turn: no two turns may share it. */
  static readonly make = makeMail
  static readonly layer = Layer.effect(Mail, makeMail)
}
