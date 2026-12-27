import { Page } from "@adeptus/core/web"
import { byHealth, foldedOf } from "../../model/groups"
import { disclosure } from "../../design"
import { LiveFeed } from "../../model/turn"
import type { CrewView, ThreadSummary } from "../../model/threads"
import { glyph } from "../parts/glyph"
import { goalsLine } from "../parts/goals"
import { threadHref } from "../parts/links"
import { spentLine } from "../parts/spent"
import { isResting, lineStill } from "../parts/standing"
import { sentAt } from "../parts/times"
import { titleOf } from "../parts/words"
import { keepPlace } from "../place/back"
import { healthWords, holding, newest, PulseBars, stripOf } from "../pulse/pulse"

/** What the commander last told the person about its crew. */
export const reportOf = (ui: Page.TemplateUI, { lead, report }: CrewView, level: "h2" | "p") => report === undefined ? [] : [
  ui.el("p", { class: "report-head" }, glyph(ui, lead, level === "p"), "Commander's report, " + sentAt(report.at)),
  ui.el(level, { class: "report" }, report.text)]

/** A row per helper: how it is doing and what it did. `panel` keeps the crew open behind a link. In a
 * drawer, which covers the page, a link closes it. */
export const CrewPanel = Page.component(
  { uses: { feed: LiveFeed }, follows: ({ feed }) => ({ live: feed.pulses }), state: () => ({ held: undefined as string | undefined }) },
  ({ crew, shown, panel }: { readonly crew: CrewView; readonly shown: string; readonly panel?: "crew" }, _services, ui, { live }) => {
    const { listed, done } = foldedOf(crew.helpers, (helper) => newest(helper, live)?.health.word, ({ id }) => id === ui.state.value.held)
    const row = (helper: ThreadSummary) => {
      const pulse = newest(helper, live)
      const facts = [...goalsLine(ui, helper), ...spentLine(ui, [[helper, pulse]], { read: crew.now })]
      return ui.el("li", { key: helper.id, "data-helper": helper.id }, ui.el("div", { class: "crew-row" }, ui.el("a", { class: "crew-top", href: threadHref(helper.id, { panel }), ...(isResting(helper) && { "data-resting": "" }), ...(helper.id === shown && { "aria-current": "page" as const }) },
        glyph(ui, helper), ui.el("span", { class: "title" }, titleOf(helper.title)), ...(pulse ? [healthWords(ui, pulse)] : [])),
        ...(pulse && stripOf(pulse, "panel").slots ? [PulseBars(ui, { key: "pulse", id: helper.id, title: titleOf(helper.title), pulse, size: "panel" })] : []), ...(facts.length ? [ui.el("div", { class: "progress" }, ...facts)] : [])))
    }
    const total = spentLine(ui, crew.helpers.map((helper) => [helper, newest(helper, live)] as const), { read: crew.now, look: "crew" })
    return ui.el("div", { class: "panel-body", ref: keepPlace({ at: "crew " + crew.lead.id, busy: false }), on: holding((held) => ui.state.update((s) => ({ ...s, held }))) },
      ...(crew.report || total.length ? [ui.el("div", { class: "crew-report" }, ...reportOf(ui, crew, "p"), ...total)] : []),
      lineStill(ui, crew),
      ui.el("ul", { class: "crew-list", "aria-label": "Helpers" }, ...byHealth(listed, (helper) => newest(helper, live)?.health.word).map(row)),
      ...(done.length ? [disclosure(ui, { id: panel ? "crew-panel-done" : "crew-drawer-done", key: "done", look: "row", words: [`${done.length} done`], open: done.some(({ id }) => id === shown) },
        ui.el("ul", { class: "crew-list", "aria-label": "Helpers that are done" }, ...done.map(row)))] : []))
  },
)
