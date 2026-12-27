import { Page } from "@adeptus/core/web"
import { sinceOf } from "../../model/main"
import type { Exchange, Pane, ReadThread } from "../../model/turn"
import type { Worktree } from "../../model/threads"
import { landedCard } from "../dock/merging"
import { type Landmark, Landmarks } from "../parts/landmarks"
import { drawMerges, type MergedInto } from "./merges"
import { drawPassed, drawPrompt, drawSaid, type In, type Known } from "./messages"
import { legsOf, panes, stateOf } from "./panes"
import { drawAnswer, drawReply } from "./reply"
import { drawCut, drawTrace, type StepLinks } from "./trace"

/** What a turn did, with what its agent read in the middle of it where that came. Without its `last` part, it ends with the
 * newest of those messages. */
const drawLegs = (ui: Page.TemplateUI, thread: string, turn: Omit<Exchange, "asked" | "landed">, known: Known, at: In, links: StepLinks, last = true) => {
  const legs = legsOf(turn)
  return legs.flatMap(({ said, from, to, answer, steps, reply }, index) => {
    const goesOn = index < legs.length - 1
    const part = { pane: links.pane, thread, turn: at.turn, part: index }
    return [
      ...(said ? [drawSaid(ui, said, known, at, turn.began)] : []),
      ...(goesOn ? steps.length + reply.length === 0 && answer === undefined : !last) ? []
        : [ui.el("div", { class: "agent-message", key: index }, drawAnswer(ui, answer), drawTrace(ui, part, { ...turn, steps }, links, undefined, { from, to }), drawReply(ui, part, reply, false, goesOn && said !== undefined), ...drawCut(ui, steps))],
    ]
  })
}

/** The part of the newest turn up to the last message that its agent read in the middle of it. */
export const Earlier = Page.component(
  { uses: panes, follows: (turns, { pane, log }: { readonly pane: Pane; readonly log: ReadThread["log"] }) => {
    const { history, began, steps, reply, said, status, model, mode, effort, elapsed } = turns[pane].of(log)
    return { history, began, steps, reply, said, status, model, mode, effort, elapsed }
  } },
  ({ known, log, ...links }: StepLinks & { readonly log: ReadThread["log"]; readonly known: Known }, _services, ui, { history, ...turn }) =>
    ui.el("div", { class: "earlier" }, ...(turn.said.length === 0 ? [] : drawLegs(ui, log?.id ?? "", turn, known, { turn: history.length + 1, over: stateOf(turn.status) !== "running" }, links, false))),
)

/** The turns before the newest, drawn once each as they end. */
export const History = Page.component(
  { uses: { ...panes, landmarks: Landmarks }, follows: (turns, { pane, log }: { readonly pane: Pane; readonly log: ReadThread["log"] }) => ({ history: turns[pane].of(log).history, began: turns[pane].of(log).began, newest: turns[pane].of(log).asked }) },
  ({ known, target, helps, shared, into, log, ...links }: StepLinks & { readonly log: ReadThread["log"] } & { readonly known: Known; readonly into: MergedInto } & Pick<Worktree, "target" | "helps" | "shared">, { landmarks }, ui, { history, began, newest }) =>
    ui.el(
      "div",
      { class: "history", ref: landmarks.ref(`history ${links.pane}` satisfies Landmark) },
      ...history.map((exchange, index) =>
        ui.el(
          "div",
          { key: index, class: "exchange" },
          drawPrompt(ui, exchange.asked, { ...known, turn: index + 1, over: true, began: exchange.began,
            ...(exchange.asked._tag === "Due" && { since: sinceOf([...history.slice(index + 1).map(({ asked }) => asked), newest], exchange.began, into.merges) }) }),
          ...drawLegs(ui, log?.id ?? "", exchange, known, { turn: index + 1, over: true }, links),
          ...drawPassed(ui, known, index + 1),
          ...(exchange.landed ? landedCard(ui, exchange.landed, { target, helps, shared, worked: exchange.elapsed }) : []),
          ...drawMerges(ui, into, exchange.began, history[index + 1]?.began ?? began),
        ),
      ),
    ),
)
