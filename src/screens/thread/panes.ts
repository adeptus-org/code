import { Effect, Match } from "effect"
import { withBack } from "../../model/limits"
import { backgroundCommands, type Exchange, type Pane, type ReadThread, SideTurn, type Status, Turn, type TurnReader } from "../../model/turn"
import type { ThreadState } from "../../model/threads"
import type { TurnPart } from "../place/folds"

/** A thread page's two turns: its own, and the one opened beside it. A component follows
 * the one its `pane` prop names. */
export const panes = { main: Turn, side: SideTurn }

/** Why a turn didn't end well, which its trace shows. */
export const problem = (status: Status): string =>
  Match.value(status).pipe(
    Match.tag("Done", ({ ok, left }) => (!ok ? "Ended with an error" : left ? `Stopped ${backgroundCommands(left)} that ran too long` : "")),
    Match.tag("Failed", ({ reason, limit }) => withBack(reason, limit, Date.now())),
    Match.orElse(() => ""),
  )

/** How a turn stands. One that a person stopped didn't fail. */
export const stateOf = (status: Status): ThreadState =>
  Match.value(status).pipe(
    Match.tag("Done", ({ ok }): ThreadState => (ok ? "done" : "failed")),
    Match.tag("Failed", ({ reason }): ThreadState => (reason.startsWith("Stopped") ? "stopped" : "failed")),
    Match.orElse((): ThreadState => "running"),
  )

/** What a turn did between the messages that its agent read: up to the first, up to the next, and since the last. `said` is
 * the message that each of them follows, and `from` and `to` are when it was, in seconds since the turn started. The first
 * words after a message are the `answer` to it, wherever they came. */
export const legsOf = ({ steps, reply, said }: Pick<Exchange, "steps" | "reply" | "said">) =>
  [...said, undefined].map((next, index) => {
    const before = said[index - 1]
    const words = reply.slice(before?.parts ?? 0, next?.parts)
    return { said: before, from: before?.at ?? 0, to: next?.at, steps: steps.slice(before?.steps ?? 0, next?.steps), ...(before ? { answer: words[0], reply: words.slice(1) } : { answer: undefined, reply: words }) }
  })

/** Where the last part of the newest turn stands. */
export const newestPart = (pane: Pane, log: ReadThread["log"], history: ReadonlyArray<Exchange>, said: Exchange["said"]): TurnPart =>
  ({ pane, thread: log?.id ?? "", turn: history.length + 1, part: said.length })

export const turnIn = (pane: Pane): Effect.Effect<TurnReader, never, Turn | SideTurn> => panes[pane]
