import { Effect, Match } from "effect"
import { withBack } from "../../model/limits"
import { backgroundCommands, type Pane, SideTurn, type Status, Turn, type TurnReader } from "../../model/turn"
import type { ThreadState } from "../../model/threads"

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

export const turnIn = (pane: Pane): Effect.Effect<TurnReader, never, Turn | SideTurn> => panes[pane]
