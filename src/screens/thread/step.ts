import { Effect } from "effect"
import { Navigator, Page } from "@adeptus/core/web"
import { codeBlock, Drawer, panelHead } from "../../design"
import { describeStep, isRefused } from "../../model/step"
import { type CallTexts, LiveFeed, type ReadThread, SideTurn, Turn } from "../../model/turn"
import { closeTo } from "../parts/links"
import { seconds } from "../parts/times"

interface StepProps {
  readonly open: string | undefined
  readonly closed: string
  readonly main: string
  readonly side?: string
  readonly log: ReadThread["log"]
  readonly sideLog: ReadThread["log"]
  /** What the open step's input and result were when the page was loaded. */
  readonly texts: typeof CallTexts.definition.success.Type
}
/** Reads the open step once it is there, if its address was opened before, and again once it is over, if it still
 * ran when it was read. */
const readTexts = Page.ref<HTMLElement, { readonly lacks: "all" | "result" | undefined }>()((_, { lacks }) =>
  Effect.flatMap(LiveFeed, ({ readCall }) => lacks ? readCall : Effect.void))
/** One step's full input and result, in a drawer opened by the page's `?step=`. */
export const StepInspector = Page.component(
  {
    uses: { turn: Turn, beside: SideTurn, nav: Navigator },
    // A step may be either pane's: their ids come from separate turns, so they don't collide.
    follows: ({ turn, beside }, { log, sideLog }: StepProps) => {
      const [main, side] = [turn.of(log), beside.of(sideLog)]
      return { history: main.history, steps: main.steps, status: main.status, sideHistory: side.history, sideSteps: side.steps, sideStatus: side.status }
    },
  },
  (
    props: StepProps,
    { nav },
    ui,
    { history, steps, status, sideHistory, sideSteps, sideStatus },
  ) => {
    const main = history.flatMap(exchange => exchange.steps).concat(steps).find(s => s.id === props.open)
    const step = main ?? sideHistory.flatMap(exchange => exchange.steps).concat(sideSteps).find(s => s.id === props.open)
    const { texts } = props
    const info = step && describeStep({ name: step.name, state: step.state, detail: texts?.detail ?? step.label, input: texts?.input ?? "", output: texts?.output })
    // A turn that runs can still come to a step that isn't found yet.
    const reading = [status, ...(props.side === undefined ? [] : [sideStatus])].some(({ _tag }) => _tag === "Connecting" || _tag === "Running")
    return Drawer(ui, {
      id: "step-inspector", title: info?.title ?? "Step", titled: true, look: "wide", open: props.open !== undefined,
      onOpenChange: (next) => (next ? Effect.void : closeTo(nav, props.closed)),
      host: { class: "inspector-host" },
      content: ({ heading, close }) => [
        panelHead(ui, [heading], close("Close step")),
        step === undefined ? ui.el("p", { class: "inspector-body inspector-note" }, reading ? "Reading this thread…" : "This thread has no such step.")
          : ui.el("div", { class: "inspector-body", ref: readTexts({ lacks: texts === null ? "all" : step.state !== "running" && !texts.over ? "result" : undefined }) },
            ui.el("p", { class: "inspector-meta" }, `${step.name} · ${main ? props.main : props.side}`),
            ui.el("p", { class: "inspector-meta", "data-state": step.state },
              step.state === "running" ? `Running, started at ${seconds(step.at)}`
                : isRefused(step) ? `Refused, at ${seconds(step.at)} into the turn` : step.state === "cut" ? `Cut short after ${seconds((step.ended ?? step.at) - step.at)}, at ${seconds(step.at)} into the turn` : `${step.state === "failed" ? "Failed" : "Done"} in ${seconds((step.ended ?? step.at) - step.at)}, at ${seconds(step.at)} into the turn`),
            ui.el("h3", {}, "Input"),
            codeBlock(ui, texts === null ? "Reading this step…" : texts.input || "Not recorded for this step."),
            ui.el("h3", {}, isRefused(step) ? "Why it was refused" : step.state === "failed" ? "Error" : "Result"),
            // Logs from before results were kept read as empty, and the CLI words a tool's
            // empty answer itself, so an empty result was never recorded.
            codeBlock(ui, texts === null ? "Reading this step…" : !texts.over ? "The tool hasn't answered yet." : info?.output || (step.state === "cut" ? "It was cut short before it answered." : "Not recorded for this step."), { failed: step.state === "failed" })),
      ],
    })
  },
)
