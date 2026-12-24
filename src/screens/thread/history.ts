import { Page } from "@adeptus/core/web"
import { sinceOf } from "../../model/main"
import type { Pane, ReadThread } from "../../model/turn"
import type { Worktree } from "../../model/threads"
import { landedCard } from "../dock/merging"
import { drawMerges, type MergedInto } from "./merges"
import { drawPassed, drawPrompt, type Known } from "./messages"
import { panes } from "./panes"
import { drawReply } from "./reply"
import { drawTrace, type StepLinks } from "./trace"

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
          ui.el("div", { class: "agent-message" },
            drawTrace(ui, exchange, links), drawReply(ui, exchange.reply, false)),
          ...drawPassed(ui, known, index + 1),
          ...(exchange.landed ? landedCard(ui, exchange.landed, { target, helps, shared, worked: exchange.elapsed }) : []),
          ...drawMerges(ui, into, exchange.began, history[index + 1]?.began ?? began),
        ),
      ),
    ),
)
