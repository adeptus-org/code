import { Match } from "effect"
import { Page } from "@adeptus/core/web"
import { type Line, type Mark, railOf, type Row, tallyOf } from "../../model/events"
import { icon, type IconName, unseen } from "../../design"
import { LiveFeed } from "../../model/turn"
import type { CrewEvent, CrewView } from "../../model/threads"
import { followFocus } from "../parts/focus"
import { threadHref } from "../parts/links"
import { markAt, markBeside } from "../parts/marks"
import { crewLine } from "../parts/standing"
import { ageOf, sentAt } from "../parts/times"
import { titleOf } from "../parts/words"
import { keepPlace } from "../place/back"
import { type CrewTabs, crewTabs } from "./tabs"

/** Whether anyone in the crew does something that the panel shows as it changes. */
const isBusy = ({ lead, helpers }: CrewView) => [lead, ...helpers].some(({ state }) => state === "running")

/** From a row such as what a helper does now to the newest row of the same thread. */
const keepRow = () => followFocus((rows, last) => {
  const by = last.closest("li")?.dataset.by
  return (by === undefined ? undefined : rows.all().find((row) => row.closest("li")?.dataset.by === by)) ?? rows.find()
})

/** What the crew does now, then what happened in it, newest first. Beside it, each helper has a line
 * that leaves the commander's where it was started. With `tabs` it takes the conversation's place. A
 * phone's sheet has its own. */
export const CrewHistory = Page.component({ uses: { feed: LiveFeed }, state: keepRow }, ({ crew, tabs, part, leadHref }: { readonly crew: CrewView; readonly tabs?: CrewTabs; /** Beside the commander, whose turns then open where it is. */ readonly part?: boolean; readonly leadHref?: string }, _services, ui) => {
  const { lead, helpers, events, now } = crew
  const threads = new Map([lead, ...helpers].map((thread) => [thread.id, thread]))
  const nameOf = (id: string | undefined) => id === undefined ? "You" : id === lead.id ? "Commander" : titleOf(threads.get(id)?.title ?? "A deleted thread")
  // Whoever works now is above the rest. The commander's own work shows in the dock.
  const standing = [lead, ...helpers].flatMap(({ id, state, began, waiting, inLine, worktree, ask, pulse }) => {
    const waits = waiting === true || inLine !== undefined || worktree?.state === "merging" || ask !== undefined || pulse?.health.word === "Waiting"
    return waits || state === "running" ? [{ id, waits, began }] : []
  }).sort((a, b) => (b.began ?? 0) - (a.began ?? 0))
  const { rows, columns, live } = railOf(events, lead.id, standing)
  const tally = tallyOf(events, lead.id, standing)
  // Many helpers side by side stand closer together, but leave room for an arrow from the commander.
  // A phone has less room for them.
  const [apart, end] = tabs || part ? [22, 26] : [18, 22]
  const pitch = Math.max(7, Math.min(apart, apart * 4 / Math.max(1, columns - 2)))
  const x = (column: number) => column === 0 ? 10 : 10 + apart + (column - 1) * pitch
  // Close together, a mark leaves the next line in view.
  const size = Math.min(tabs || part ? 1 : 0.94, (pitch - 1) / 8.5)
  const stretch = (kind: Line, ...drawn: ReadonlyArray<Page.TemplateNode>) => ui.svg("g", { "data-line": kind }, ...drawn)
  // Rows are as high as their words, so what goes to a row's end is a line with its end in percent.
  const upright = (at: number, y1: string, y2: string) => ui.svg("line", { x1: String(at), x2: String(at), y1, y2 })
  const drawing = (...drawn: ReadonlyArray<Page.TemplateNode>) => ui.svg("svg", { class: "rail", "aria-hidden": "true", width: String(x(columns - 1) + 12), height: "100%" }, ...drawn)
  // What is over lies under the rest, and the commander's line under that.
  const depth = (kind: Line | undefined) => kind === "lead" ? 0 : kind === "ended" ? 1 : 2
  const rail = ({ cells, arrow }: Row) => drawing(
    ...cells.flatMap(({ column, up, down, leaves, returns }) => {
      const at = x(column)
      return [
        // From the middle up, so that the dots of a line that waits go on evenly from row to row.
        ...(up ? [{ kind: up, drawn: [...(leaves ? [ui.svg("path", { d: `M10 18H${at - 7}Q${at} 18 ${at} 11` })] : []), upright(at, leaves ? "11" : "18", "0")] }] : []),
        ...(down ? [{ kind: down, drawn: [upright(at, "18", "100%")] }] : []),
        ...(returns ? [{ kind: "ended" as const, drawn: [ui.svg("path", { d: `M10 18H${at}` })] }] : []),
      ]
    }).sort((a, b) => depth(a.kind) - depth(b.kind)).map(({ kind, drawn }) => stretch(kind, ...drawn)),
    ...(arrow === undefined ? [] : [ui.svg("path", { class: "arrow", d: `M10 18H${x(arrow) - 7}M${x(arrow) - 11} 14L${x(arrow) - 6} 18L${x(arrow) - 11} 22` })]),
    ...cells.flatMap(({ column, mark }) => mark === undefined ? [] : [markAt(ui, mark, x(column), 18, column === 0 ? 1 : size)]))
  /** The name of the rows below it, beside the lines that go on from `below`, the row under it. */
  const group = (name: string, below: Row, top: string) => ui.el("li", { key: name, role: "presentation", class: "group-name" },
    drawing(...below.cells.flatMap(({ column, up }) => up ? [stretch(up, upright(x(column), "100%", top))] : [])), name)
  const crowded = columns > 7
  const row = (key: string, by: string | undefined, href: string, name: string, before: ReadonlyArray<Page.TemplateNode>, said: ReadonlyArray<Page.TemplateNode | string>, { took = "", when = "", quote, fault }: { readonly took?: string; /** Missing for what goes on now. */ readonly when?: string; readonly quote?: string | undefined; readonly fault?: boolean }, drawn: Row) => {
    const mark = drawn.cells.find(({ thread }) => thread === by)?.mark
    return ui.el("li", { key, ...(by && { "data-by": by }), ...(by === lead.id && { "data-lead": "" }), ...(when === "" && { "data-now": "" }) }, rail(drawn), ui.el("a", { href, ref: ui.state.value.parts.ref() },
      ui.el("b", { class: "title" }, name),
      // Without the lines, their mark stands here.
      ui.el("span", { class: "said", ...(fault && { "data-tone": "fault" }) }, ...(crowded && mark && mark !== "point" ? [markBeside(ui, mark)] : []), ...before, ui.el("span", {}, ...said)),
      ui.el("small", { class: "took" }, took), ui.el("small", { class: "when" }, when),
      ...(quote ? [ui.el("q", {}, quote)] : [])))
  }
  const told = ({ kind, by, to, at, open, text, took, more, commit, times = 1 }: CrewEvent, drawn: Row) => {
    const names = to.map(nameOf)
    const other = names[0] === "Commander" ? "the commander" : names[0] ?? ""
    const all = names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
    const lower = (text: string) => text[0]!.toLowerCase() + text.slice(1)
    const mark = (name: IconName) => [icon(ui, name, { size: 14 })]
    // How the work ended, or that it waits, is a mark on its line.
    const [before, said, quote] = Match.value(kind).pipe(
      Match.withReturnType<readonly [ReadonlyArray<Page.TemplateNode>, ReadonlyArray<Page.TemplateNode | string>, string?]>(),
      Match.when("asked", () => [[], [to[0] === lead.id ? "Asked the commander" : "Wrote about " + other], text]),
      Match.when("approved", () => [mark("check"), [`Approved a command of ${other}`], text]),
      Match.when("refused", () => [mark("x"), [`Didn't approve a command of ${other}`], text]),
      Match.when("started", () => [mark("gitBranch"), ["Started " + all]]),
      Match.when("question", () => [mark("question"), ["Asked " + other], text]),
      Match.whenOr("answered", "reply", () => [mark("comment"), ["Answered " + other], text]),
      Match.when("missed", () => [mark("x"), ["Didn't answer " + other], text]),
      Match.when("wrote", () => [mark("comment"), ["Wrote to " + other], text]),
      Match.when("back", () => [mark("reply"), [`Sent ${other} back`], text]),
      Match.when("aside", () => [mark("reply"), [`Set the work of ${other} aside`, ...(commit ? [" ", ui.el("code", {}, commit)] : [])]]),
      Match.when("passed", () => [mark("reply"), ["Passed on your message to " + other], text]),
      Match.when("asks", () => [[], ["Waiting for your answer"], text]),
      Match.when("wants", () => [[], ["Waiting for your approval"], text]),
      Match.when("held", () => [[], [(lead.conversation ? "Not finished, " : "Not merged, ") + lower(text ?? "") + (times > 1 ? `, ${times} times in a row` : "")]]),
      Match.when("merged", () => [[], [by === lead.id && lead.conversation ? `Merged into ${lead.conversation.target ?? "main"} ` : "Merged ", ui.el("code", {}, commit ?? "")]]),
      Match.when("finished", () => [[], ["Finished"], text]),
      Match.when("failed", () => [[], ["Didn't finish"], text]),
      Match.when("stopped", () => [[], ["Stopped" + (text ? " " + text : "")]]),
      Match.exhaustive,
    )
    return row(`${at} ${kind} ${by} ${to.join()}`, by, leadHref !== undefined && open.thread === lead.id ? `${leadHref}#turn-${open.turn}` : threadHref(open.thread, { turn: open.turn }), nameOf(by), before,
      // The ring says this to the eye. The same words stay once the wait is over.
      drawn.cells.some(({ thread, mark }) => thread === by && mark === "waits") ? [...said, unseen(ui, kind === "question" ? ", still waiting for the answer" : ", still open")] : said,
      { took: took === undefined ? "" : more ? `after ${ageOf(took).replace(" ", " more ")}` : "after " + ageOf(took), when: sentAt(at), quote, fault: kind === "failed" || kind === "held" }, drawn)
  }
  /** What a helper does now, or what it waits for when no event says so. */
  const going = live.map(({ id, waits }, index) => {
    const thread = threads.get(id)!
    const { word, reason = "" } = thread.pulse?.health ?? {}
    const says = waits && word === "Waiting" && reason && thread.worktree?.state !== "merging" ? "Waiting " + reason[0]!.toLowerCase() + reason.slice(1) : crewLine(thread, crew.doing[id])
    return row("now " + id, id, threadHref(id), titleOf(thread.title), [], [says],
      { took: thread.began === undefined ? "" : ageOf(now - thread.began) + " so far", ...(waits && { when: "Now" }) }, rows[events.length + index]!)
  })
  const past = [...events.map((event, index) => told(event, rows[index]!)), ...going.slice(0, live.length - tally.works)]
  const working = going.slice(live.length - tally.works)
  const key = (mark: Mark, count: number, word: string, more = "") => count === 0 ? [] : [ui.el("li", {}, markBeside(ui, mark), ui.el("span", {}, `${count} ${word}`, ...(more ? [ui.el("span", { class: "more" }, " " + more)] : [])))]
  return ui.el("section", { class: tabs || part ? "crew-history" : "crew-history panel-body", "aria-label": "Crew history", ref: keepPlace({ at: "history " + lead.id, busy: isBusy(crew) }) },
    ...(tabs ? [ui.el("header", {}, ui.el("h2", {}, "History"), crewTabs(ui, "history", tabs))] : []),
    ...(rows.length === 0 ? [ui.el("p", {}, "This crew worked before the app kept times, so it has no history.")] : []),
    ui.el("ul", { class: "state-key", "aria-label": "How the helpers stand" },
      ...key("works", tally.works, "working"), ...key("waits", tally.waits, "waiting"), ...key("done", tally.done, "done"),
      ...key("fault", tally.fault, "failed", tally.checks ? tally.fault === 1 ? "check" : "checks" : ""), ...key("stopped", tally.stopped, "stopped")),
    ui.el("ol", { "aria-label": "What happened, newest first", ...ui.state.value.around, ...(crowded && { "data-crowded": "" }), style: `--rail: ${x(columns - 1) + end}px` },
      ...(working.length ? [group("Working", rows.at(-1)!, "8"), ...working.reverse()] : []),
      ...(working.length && past.length ? [group("Earlier", rows[past.length - 1]!, "0")] : []),
      ...past.reverse()))
})
