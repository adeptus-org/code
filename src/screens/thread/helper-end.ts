import { Match } from "effect"
import { Page } from "@adeptus/core/web"
import { icon } from "../../design"
import { doingNow } from "../../model/step"
import { backgroundCommands, type Pane, type ReadThread } from "../../model/turn"
import type { ThreadSummary } from "../../model/threads"
import { landedCard, mergeSteps } from "../dock/merging"
import { dockHead } from "../dock/requests"
import { glyph } from "../parts/glyph"
import { failureOf, leadOf, lineStill, lineWords } from "../parts/standing"
import { sentAt } from "../parts/times"
import { linked } from "../parts/words"
import { panes, stateOf } from "./panes"

const haltedWords = (stopped: ThreadSummary["stopped"]) => stopped === undefined ? "Stopped"
  : Match.value(stopped.by).pipe(
    Match.when("person", () => "You stopped this helper at "),
    Match.when("crew", () => "You stopped this helper with its crew at "),
    Match.when("commander", () => "The commander stopped this helper at "),
    Match.exhaustive,
  ) + sentAt(stopped.at)

/** The end of a helper's thread: what it does now, or what became of its work. Its dock says neither.
 * The page stops reading the log when the turn ends, so the server says how the merge after it went. */
export const HelperEnd = Page.component(
  { uses: panes, follows: (turns, { pane, thread }: { readonly pane: Pane; readonly thread: ReadThread }) => ({ prompt: turns[pane].of(thread.log).prompt, status: turns[pane].of(thread.log).status, steps: turns[pane].of(thread.log).steps, elapsed: turns[pane].of(thread.log).elapsed, history: turns[pane].of(thread.log).history }) },
  ({ thread }: { readonly pane: Pane; readonly thread: ReadThread }, _services, ui, { prompt, status, steps, elapsed, history }) => {
    const { worktree, mode } = thread
    const merging = worktree?.state === "merging"
    const early = prompt === ""
    const lead = leadOf(thread)
    const running = (early ? thread.state : stateOf(status)) === "running" && !merging
    const step = steps.at(-1)
    const waiting = status._tag === "Running" && status.waiting ? "Waiting for " + backgroundCommands(status.waiting) : ""
    const worked = early ? thread.worked && thread.worked / 1000 : elapsed
    // What it asks the person shows in the commander's thread.
    const health = thread.pulse?.health
    const waitsFor = thread.state === "done" && thread.ask === undefined && health?.word === "Waiting" ? "Waiting " + health.reason[0]!.toLowerCase() + health.reason.slice(1)
      : health?.word === "Built" ? health.reason : ""
    return ui.el("div", { class: "helper-end" },
      ...(running ? [ui.el("p", { class: "now", key: "now" }, glyph(ui, { ...thread, state: "running", waiting: waiting !== "" || thread.inLine !== undefined }), waiting || lineWords(thread) || (step?.state === "running" ? doingNow(step) : "Working")),
        ...(lead ? [lineStill(ui, { lead, helpers: thread.line })] : [])]
        : merging ? [ui.el("section", { class: "merge-card", key: "checking", "aria-label": worktree.shared ? "Checks" : "Merge" }, dockHead(ui, "checking", worktree.shared ? "Checking its work" : "Checking and merging", ""), mergeSteps(ui, { ...worktree, worked }, true))]
        : [
          ...(early && thread.failure ? [ui.el("p", { class: "outcome", key: "failure" }, ...linked(ui, failureOf(thread)))] : []),
          // Work from an earlier turn has its card there. A turn that was stopped or failed has none of its own.
          ...(worktree?.state === "held" && mode !== "plan" && ((early ? thread.state : stateOf(status)) === "done" || !history.some(({ landed }) => landed?.ok === false && landed.reason === worktree.detail)) ? landedCard(ui, { ok: false, reason: worktree.detail, checks: worktree.checks }, { ...worktree, worked })
            : worktree?.state === "merged" && !history.some(({ landed }) => landed?.commit === worktree.detail) ? landedCard(ui, { ok: true, commit: worktree.detail }, { ...worktree, worked }) : []),
          ...(thread.aside ? [ui.el("p", { class: "halted", key: "aside" }, icon(ui, "squareFill"), "The commander set its work aside at " + sentAt(thread.aside.at))]
            : (early ? thread.state : stateOf(status)) === "stopped" || thread.stopped ? [ui.el("p", { class: "halted", key: "stopped" }, icon(ui, "squareFill"), haltedWords(thread.stopped))]
            : thread.stuck ? [ui.el("p", { class: "now", key: "stuck" }, icon(ui, "hourglass"), thread.limit ? "The helpers behind it wait until its plan is back, or it goes on with another model" : "The helpers behind it wait until this is fixed or set aside")]
            : waitsFor ? [ui.el("p", { class: "now", key: "waits" }, icon(ui, "hourglass"), waitsFor)] : [])]))
  },
)
