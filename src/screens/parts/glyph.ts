import type { Page } from "@adeptus/core/web"
import { providerOf, type ThreadSummary } from "../../model/threads"

const gear = Array.from({ length: 7 }, (_, tooth) =>
  [6, 8.6, 8.6, 6].map((r, i) => {
    const angle = (tooth + [0, .14, .46, .6][i]!) * 2 * Math.PI / 7
    return `${(r * Math.cos(angle)).toFixed(2)},${(r * Math.sin(angle)).toFixed(2)}`
  }).join(" "),
).join(" ")

/** A gear for a thread a person started, goggles for a helper another thread created. It moves while
 * the thread works, unless `still`. */
export const glyph = (ui: Page.TemplateUI, thread: Pick<ThreadSummary, "model" | "state"> & Partial<Pick<ThreadSummary, "parent" | "waiting" | "inLine">>, still = false) => {
  const provider = providerOf(thread.model)
  const helper = thread.parent !== undefined
  const working = thread.state === "running" && !thread.waiting && !thread.inLine
  const moving = working && !still
  return ui.el("span", { class: "glyph", role: "img", "aria-label": (provider === "claude" ? "Claude" : "Codex") + (working ? ", working" : ""), "data-provider": provider, ...(moving && { "data-moving": "" }) },
    ui.el("span", { class: helper ? "goggles" : "gear" },
      ui.svg("svg", { viewBox: "-10 -10 20 20", width: "16", height: "16", fill: "none", stroke: "currentColor", "stroke-width": "1.625", "stroke-linejoin": "round", "stroke-linecap": "round" },
        ...(helper
          ? [ui.svg("circle", { cx: "-4.8", r: "4" }), ui.svg("circle", { cx: "4.8", r: "4" }), ui.svg("path", { d: "M-8.8 0C-8 -8 8 -8 8.8 0" })]
          : [ui.svg("polygon", { points: gear }), ui.svg("circle", { r: "2.8" })]))),
  )
}
