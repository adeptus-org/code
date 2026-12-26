import { Page } from "@adeptus/core/web"
import { sinceOf } from "../../model/main"
import type { Exchange, Pane, ReadThread } from "../../model/turn"
import type { Worktree } from "../../model/threads"
import { landedCard } from "../dock/merging"
import { drawMerges, type MergedInto } from "./merges"
import { drawPassed, drawPrompt, drawSaid, type Known } from "./messages"
import { legsOf, panes } from "./panes"
import { drawAnswer, drawReply } from "./reply"
import { drawTrace, type StepLinks } from "./trace"

/** What a turn did, with what its agent read in the middle of it where that came. Without its `last` part, it ends with the
 * newest of those messages. */
const drawLegs = (ui: Page.TemplateUI, turn: Omit<Exchange, "asked" | "landed">, known: Known, links: StepLinks, last = true) => {
  const legs = legsOf(turn)
  return legs.flatMap(({ said, from, to, answer, steps, reply }, index) => {
    const goesOn = index < legs.length - 1
    return [
      ...(said ? [drawSaid(ui, said, known, turn.began)] : []),
      ...(goesOn ? steps.length + reply.length === 0 && answer === undefined : !last) ? []
        : [ui.el("div", { class: "agent-message", key: index }, drawAnswer(ui, answer), drawTrace(ui, { ...turn, steps }, links, undefined, { from, to }), drawReply(ui, reply, false, goesOn && said !== undefined))],
    ]
  })
}

/** The part of the newest turn up to the last message that its agent read in the middle of it. */
export const Earlier = Page.component(
  { uses: panes, follows: (turns, { pane, log }: { readonly pane: Pane; readonly log: ReadThread["log"] }) => {
    const { began, steps, reply, said, status, model, mode, effort, elapsed } = turns[pane].of(log)
    return { began, steps, reply, said, status, model, mode, effort, elapsed }
  } },
  ({ known, log: _, ...links }: StepLinks & { readonly log: ReadThread["log"]; readonly known: Known }, _services, ui, turn) =>
    ui.el("div", { class: "earlier" }, ...(turn.said.length === 0 ? [] : drawLegs(ui, turn, known, links, false))),
)

/** The turns before the newest, drawn once each as they end. */
export const History = Page.component(
  { uses: panes, follows: (turns, { pane, log }: { readonly pane: Pane; readonly log: ReadThread["log"] }) => ({ history: turns[pane].of(log).history, began: turns[pane].of(log).began, newest: turns[pane].of(log).asked }) },
  ({ known, target, helps, shared, into, log: _, ...links }: StepLinks & { readonly log: ReadThread["log"] } & { readonly known: Known; readonly into: MergedInto } & Pick<Worktree, "target" | "helps" | "shared">, _services, ui, { history, began, newest }) =>
    ui.el(
      "div",
      { class: "history" },
      ...history.map((exchange, index) =>
        ui.el(
          "div",
          { key: index, class: "exchange" },
          drawPrompt(ui, exchange.asked, { ...known, starts: index === 0, began: exchange.began,
            ...(exchange.asked._tag === "Due" && { since: sinceOf([...history.slice(index + 1).map(({ asked }) => asked), newest], exchange.began, into.merges) }) }),
          ...drawLegs(ui, exchange, known, links),
          ...drawPassed(ui, known, index + 1),
          ...(exchange.landed ? landedCard(ui, exchange.landed, { target, helps, shared, worked: exchange.elapsed }) : []),
          ...drawMerges(ui, into, exchange.began, history[index + 1]?.began ?? began),
        ),
      ),
    ),
)
