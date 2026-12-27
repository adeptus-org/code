import { Match } from "effect"
import { Page } from "@adeptus/core/web"
import { holdOf, maxTries, resultFor, type Since, sinceOf } from "../../model/main"
import { icon, type IconName, notMerged, spacer } from "../../design"
import { withBack } from "../../model/limits"
import { markdown } from "../../model/markdown"
import type { Asked as Prompted, Due, LineNotice, Note, Notice as HealthNotice, Result, Stopped } from "../../model/prompt"
import type { Exchange as ReadExchange, Pane, ReadThread } from "../../model/turn"
import type { OpenThread, Passed, ThreadSummary } from "../../model/threads"
import { drawChip } from "../composer/composer"
import { modelName } from "../composer/models"
import { glyph } from "../parts/glyph"
import { goalCount, goalItem } from "../parts/goals"
import { landmark } from "../parts/landmarks"
import { threadHref } from "../parts/links"
import { sentAt } from "../parts/times"
import { plural, titleOf } from "../parts/words"
import { mergedInto } from "./merges"
import { panes, stateOf } from "./panes"

type Others = ReadonlyArray<ThreadSummary>
/** What an open thread knows about the threads that write to it. */
export type Known = Pick<OpenThread, "others" | "exchanges" | "crewed" | "passed" | "parent" | "goals"> & { /** Whether its helpers work for a conversation with a branch of its own. */ readonly branched: boolean; /** What came after the turn, for one before the newest. */ readonly since?: Since }
export const knownOf = ({ others, exchanges, crewed, passed, parent, goals, conversation }: OpenThread): Known => ({ others, exchanges, crewed, passed, parent, goals, branched: conversation !== undefined })

/** What the person wrote, with the helper it is about. */
const drawWords = (ui: Page.TemplateUI, { text, about }: { readonly text: string; readonly about?: string | undefined }, crewed: Known["crewed"]) =>
  ui.el("div", { class: "user-message" }, ...drawChip(ui, about, crewed), text)

const passedStates: Record<Passed["state"], readonly [string, IconName]> = {
  waiting: ["Waiting", "hourglass"],
  working: ["Working on it", "check"],
  done: ["Done", "check"],
  held: ["Not merged", "alert"],
  failed: ["Didn't finish", "alert"],
  stopped: ["Stopped", "squareFill"],
  lost: ["Never read", "alert"],
}
/** Which turn of a thread a message was read in, and whether that is over. */
export interface In { readonly turn: number; readonly over: boolean }
/** How far what the person wrote about a helper has come: to the commander, to the helper, and read by it. The check is only
 * for the last. `id` is the message's, unless it began the turn, and the commander `got` it at that time. */
const wayOf = ({ crewed, passed }: Known, { turn, over }: In, about: string | undefined, got: number | undefined, id?: string): readonly [IconName, string] | undefined => {
  if (about === undefined) return undefined
  const helper = crewed.find((helper) => helper.id === about)
  // Whether it read this went with its log.
  if (helper === undefined) return ["x", "The helper this was for is deleted"]
  const name = titleOf(helper.title)
  const passes = passed.filter(({ thread, of }) => thread === about && of.some((message) => message.turn === turn && message.id === id))
  const pass = passes.find(({ read }) => read !== undefined) ?? passes.at(-1)
  // The commander keeps a message for one that was stopped, also once another message has that go on.
  const kept = helper.state === "stopped" || (got !== undefined && helper.again !== undefined && got < helper.again)
  return Match.value({ pass, over, kept }).pipe(
    Match.withReturnType<readonly [IconName, string]>(),
    Match.when({ pass: { read: Match.number } }, ({ pass }) => ["check", `${name} read this at ${sentAt(pass.read)}`]),
    Match.when({ pass: { state: "waiting", cut: true } }, () => ["hourglass", `Stopping ${name} to read this`]),
    Match.when({ pass: { state: "waiting" } }, () => ["hourglass", `${name} reads this ${helper.waiting ? "when it starts" : "at its next step"}`]),
    Match.when({ pass: undefined, over: false, kept: false }, () => ["hourglass", "The commander passes this on at its next step"]),
    Match.orElse(() => ["alert", `${name} never read this`]),
  )
}
/** The line under a message of the person. */
const drawWay = (ui: Page.TemplateUI, [mark, words]: readonly [IconName, string]) =>
  ui.el("small", { ...(mark === "alert" && { "data-lost": "" }) }, icon(ui, mark, { size: 12 }), words)

/** What the commander told helpers in other words than the person, and what came of it, of what is `shown` in one place. */
const drawCards = (ui: Page.TemplateUI, { crewed, passed }: Known, shown: (note: Passed) => boolean) =>
  passed.filter((note) => note.changed && shown(note)).flatMap(({ thread, at, text, state }) => {
    const helper = crewed.find(({ id }) => id === thread)
    if (helper === undefined) return []
    const [said, mark] = passedStates[state]
    return [ui.el("section", { class: "note plain", key: `passed-${thread}-${at}`, "aria-label": "Passed on to " + titleOf(helper.title), ...(helper.state !== "running" && { "data-resting": "" }) },
      ui.el("a", { class: "note-head", href: threadHref(thread) },
        ui.el("small", {}, "Passed on to"), glyph(ui, helper, true), ui.el("strong", {}, titleOf(helper.title)), ui.el("small", {}, sentAt(at)), spacer(ui),
        ui.el("small", { class: "passed", "data-state": state }, icon(ui, mark, { size: 14 }), said)),
      ui.el("div", { class: "reply" }, ...markdown(ui, text)))]
  })

/** The cards for the message `id` of turn `turn`, right under it. One for several messages is under the last of them. */
const cardsUnder = (ui: Page.TemplateUI, known: Known, turn: number, id?: string) =>
  drawCards(ui, known, ({ of }) => of.length > 0 && of.at(-1)!.turn === turn && of.at(-1)!.id === id)
/** The cards of turn `turn` that belong to no message of the person. */
export const drawPassed = (ui: Page.TemplateUI, known: Known, turn: number) =>
  drawCards(ui, known, (note) => note.turn === turn && note.of.length === 0)

/** What the newest turn passed on that belongs to no message of the person. */
export const NewestPassed = Page.component(
  { uses: panes, follows: (turns, { pane, thread }: { readonly pane: Pane; readonly thread: ReadThread }) => ({ prompt: turns[pane].of(thread.log).prompt, history: turns[pane].of(thread.log).history }) },
  ({ thread }: { readonly pane: Pane; readonly thread: ReadThread }, _services, ui, { prompt, history }) =>
    ui.el("div", { class: "notes-in" }, ...drawPassed(ui, knownOf(thread), prompt === "" ? thread.turns : history.length + 1)),
)

/** What the person wrote for the next step of the agent at work, which hasn't read it. The conversation can know sooner
 * than `thread` that it has. What waits for the turn to end is on the message box: see `Later`. */
export const Queued = Page.component(
  { uses: panes, follows: (turns, { pane, thread }: { readonly pane: Pane; readonly thread: ReadThread }) => ({ said: turns[pane].of(thread.log).said }) },
  ({ thread }: { readonly pane: Pane; readonly thread: ReadThread }, _services, ui, { said }) => {
    const { queued, crewed, passed } = thread
    return ui.el("div", { class: "queued" }, ...queued.filter(({ id, soon, cut }) => (soon || cut) && !said.some((read) => read.id === id)).map((message) => {
      // The helper can have it before the commander reads it.
      const pass = passed.find(({ of }) => of.some(({ id }) => id === message.id))
      const words = message.cut ? "Stopping its step to read this"
        : `The ${crewed.length ? "commander" : "agent"} ${crewed.some(({ id, state }) => id === message.about && state !== "stopped") ? "passes this on" : "reads this"} at its next step`
      return ui.el("div", { key: message.id }, drawWords(ui, message, crewed),
        drawWay(ui, (pass && wayOf(knownOf(thread), { turn: pass.turn, over: false }, message.about, undefined, message.id)) ?? ["hourglass", words]))
    }))
  },
)

/** What the person, or a helper's commander, wrote in the middle of a turn that `began` then, once the agent has read it. */
export const drawSaid = (ui: Page.TemplateUI, said: ReadExchange["said"][number], known: Known, at: In, began: number | undefined) =>
  said.from ? ui.el("div", { class: "notes-in", key: said.id }, drawNote(ui, said.from, known)) : ui.el("div", { class: "said", key: said.id }, drawWords(ui, said, known.crewed),
    drawWay(ui, wayOf(known, at, said.about, began === undefined ? undefined : began + said.at * 1000, said.id) ?? ["check", ["Read", ...(began === undefined ? [] : ["at", sentAt(began + said.at * 1000)])].join(" ")]),
    ...cardsUnder(ui, known, at.turn, said.id))

/** The name of a thread that a message came from, as a link while it exists. */
const nameIn = (ui: Page.TemplateUI, thread: ThreadSummary | undefined, name = "A deleted thread") =>
  thread ? ui.el("a", { href: threadHref(thread.id) }, titleOf(thread.title)) : ui.el("strong", {}, titleOf(name))

/** A message from another thread: who wrote it, when, and only what they wrote. It shows with what
 * came back for it, in both threads. The link goes to the turn that wrote it. */
const drawNote = (ui: Page.TemplateUI, { thread: id, name, turn, at, text, yours }: Note, { others, exchanges, parent }: Known, began?: number) => {
  const thread = others.find((other) => other.id === id)
  const exchange = exchanges.find((exchange) => exchange.thread === id && exchange.at === at)
  const said = (text: string) => ui.el("div", { class: "reply" }, ...markdown(ui, text))
  // Why no answer came is written for the one that asked. In the other thread, "it" is that thread.
  const replied = exchange?.missed && exchange.sent === text ? exchange.replied.replace(/^It\b/, "This thread") : exchange?.replied ?? ""
  const lead = thread !== undefined && id === parent
  const title = lead ? "Commander" : titleOf(thread?.title ?? name ?? "A deleted thread")
  const head = [
    ...(thread ? [glyph(ui, thread, true)] : [ui.el("span", { class: "glyph" })]),
    ui.el("strong", {}, title),
    ui.el("small", {}, sentAt(at ?? began)),
    spacer(ui),
  ]
  return ui.el("section", { class: lead && !exchange ? "note plain" : "note", "aria-label": (exchange ? "Exchange with " : "Message from ") + title, ...(thread && thread.state !== "running" && { "data-resting": "" }) },
    thread ? ui.el("a", { class: "note-head", href: threadHref(thread.id, { turn }) }, ...head, ui.el("small", { class: yours ? "go passed" : "go" }, ...(yours ? ["From your message"] : lead && !exchange ? [] : ["Open", icon(ui, "chevronRight", { size: 12 })]))) : ui.el("div", { class: "note-head" }, ...head),
    ...(exchange === undefined ? [said(text)]
      : [ui.el("dl", {}, ui.el("dt", {}, exchange.asks ? "Asked" : "Sent"), ui.el("dd", {}, said(exchange.sent)), ui.el("dt", {}, exchange.missed ? "No answer" : exchange.asks ? "Answered" : "Replied"), ui.el("dd", {}, said(replied)))]))
}

/** What came of a helper's turn. A log from before that was kept says nothing. */
const resultEnd = (ui: Page.TemplateUI, { ok, cut, commit, held, verdict }: Result, branched: boolean) => {
  const end = (tone: "accent" | "fault" | "plain", mark: Page.TemplateNode | string, ...words: ReadonlyArray<Page.TemplateNode | string>) =>
    [ui.el("span", { class: "result-end", "data-tone": tone }, mark, ui.el("span", {}, ...words))]
  if (cut) return end("plain", icon(ui, "hourglass"), "Its plan ran out")
  if (ok === false) return end("fault", icon(ui, "alert"), "Didn't finish")
  if (verdict) return verdict.ok === undefined ? end("plain", "", "No verdict") : verdict.ok ? end("accent", icon(ui, "check"), "Passes") : end("fault", icon(ui, "alert"), "Doesn't pass")
  if (held !== undefined) return end("fault", notMerged(ui), branched ? "Not finished" : "Not merged")
  return commit === undefined ? [] : branched ? end("accent", icon(ui, "check"), "Finished") : end("accent", icon(ui, "gitMerge"), "Merged ", ui.el("code", {}, commit))
}

/** The results a commander got from its helpers, one row for each. A helper that reported twice shows
 * its last reply, and still what became of its work when the later turn had none to merge. */
const drawResults = (ui: Page.TemplateUI, all: ReadonlyArray<Result>, { others, branched }: Known) => {
  const results = [...Map.groupBy(all, ({ thread }) => thread).values()].map((turns) => {
    const work = turns.findLast(({ commit, held }) => commit !== undefined || held !== undefined)
    return { ...turns.at(-1)!, commit: work?.commit, held: work?.held }
  })
  const finished = results.filter(({ ok }) => ok).length
  const head = results.some(({ ok }) => ok === undefined) ? "Results from " + plural(results.length, "helper")
    : (finished === results.length ? "" : `${finished} of `) + plural(results.length, "helper") + " finished"
  return ui.el("section", { class: "results", "aria-label": "Helper results" },
    ui.el("strong", {}, head),
    ui.el("ul", {}, ...results.map((result) => {
      const thread = others.find(({ id }) => id === result.thread)
      return ui.el("li", { key: result.thread },
        thread ? glyph(ui, thread, true) : ui.el("span", { class: "glyph" }),
        ui.el("div", {}, nameIn(ui, thread), ...(result.verdict?.text ?? result.said ? [ui.el("p", {}, result.verdict?.text ?? result.said ?? "")] : [])),
        ...resultEnd(ui, result, branched))
    })))
}

/** The helpers whose trouble the server told their commander about. */
const drawNotices = (ui: Page.TemplateUI, notices: ReadonlyArray<HealthNotice>, others: Others) =>
  ui.el("section", { class: "results", "aria-label": "Helpers that need the commander" },
    ui.el("strong", {}, notices.length === 1 ? "A helper needs the commander" : `${notices.length} helpers need the commander`),
    ui.el("ul", {}, ...notices.map(({ thread: id, word, reason }) => {
      const thread = others.find((other) => other.id === id)
      return ui.el("li", { key: id }, thread ? glyph(ui, thread, true) : ui.el("span", { class: "glyph" }),
        ui.el("div", {}, nameIn(ui, thread), ui.el("p", {}, reason)),
        ui.el("span", { class: "result-end", "data-tone": word === "Running low" ? "plain" : "fault" }, word))
    })))

/** The helpers that the person stopped, as their commander was told. */
const drawStops = (ui: Page.TemplateUI, stops: ReadonlyArray<Stopped>, others: Others) =>
  ui.el("section", { class: "results stops", "aria-label": "Helpers you stopped" },
    ui.el("strong", {}, stops.length === 1 ? "You stopped a helper" : `You stopped ${stops.length} helpers`),
    ui.el("ul", {}, ...stops.map(({ thread: id, at }) => {
      const thread = others.find((other) => other.id === id)
      return ui.el("li", { key: id }, thread ? glyph(ui, thread, true) : ui.el("span", { class: "glyph" }),
        ui.el("div", {}, nameIn(ui, thread), ui.el("p", {}, "It stays stopped until you ask for it again.")),
        ui.el("span", { class: "result-end" }, "Stopped", ui.el("small", {}, sentAt(at))))
    })))

/** Why the conversation can't be merged yet, as the server told its commander, or why a builder got its work back. */
const drawCheck = (ui: Page.TemplateUI, { reason, tries }: { readonly reason: string; readonly tries: number }, helper: boolean) => {
  const { why, line } = holdOf(reason)
  return ui.el("section", { class: "results", "aria-label": helper ? "Checks of its work" : "Checks of the conversation" },
    ui.el("strong", {}, helper ? "This work isn't finished yet" : "This conversation can't be merged yet"),
    ui.el("ul", {}, ui.el("li", {}, ui.el("span", { class: "glyph" }, notMerged(ui)),
      ui.el("div", {}, ui.el("strong", {}, why), ...(line ? [ui.el("p", {}, line)] : [])),
      ui.el("span", { class: "result-end" }, ui.el("small", {}, `Try ${tries} of ${maxTries}`)))))
}

/** Why no helper can start, as the server told their commander. */
const drawLine = (ui: Page.TemplateUI, { thread: id, reason, until }: LineNotice, others: Others) => {
  const thread = others.find((other) => other.id === id)
  return ui.el("section", { class: "results", "aria-label": "Helpers that wait" },
    ui.el("strong", {}, "A helper can't start yet"),
    ui.el("ul", {}, ui.el("li", {}, thread ? glyph(ui, thread, true) : ui.el("span", { class: "glyph" }),
      ui.el("div", {}, nameIn(ui, thread), ui.el("p", {}, withBack(reason[0]!.toUpperCase() + reason.slice(1), { until }, Date.now()))),
      ui.el("span", { class: "result-end", "data-tone": "plain" }, "Waiting"))))
}

/** What had to pass next, as the server told the commander once it was due, and what came of it since. */
const drawDue = (ui: Page.TemplateUI, { moment, jobs }: Due, { others, since }: Known) => {
  const came = jobs.map((job) => ({ ...job, result: since && resultFor(job.id, since, others) }))
  const open = !since?.merged && came.some(({ result }) => result === undefined)
  return ui.el("section", { class: "results", "aria-label": open ? "What has to pass next" : "What had to pass" },
    ui.el("strong", {}, moment === "merge" ? open ? "The checks passed. One thing is left before you can merge" : "The checks passed" : "The builders are done"),
    ui.el("ul", {}, ...came.map(({ id, name, result }) => {
      const over = result !== undefined || since?.merged === true
      const ends = result ? resultEnd(ui, result, true) : []
      return ui.el("li", { key: id }, ui.el("span", { class: "glyph" }, icon(ui, over ? "check" : "hourglass", { size: 14 })),
        ui.el("div", {}, ui.el("strong", {}, name), ui.el("p", {}, moment === "merge" ? over ? "Looked at all of it before the merge" : "Looks at all of it before the merge" : over ? "Checked their work" : "Checks their work before it counts as done")),
        ...(ends.length ? ends : [ui.el("span", { class: "result-end", "data-tone": "plain" }, over ? "Over" : "Next")]))
    })))
}

/** What a turn was asked, without the text that is only for the agent. Another thread's agent may have asked for the first. */
export const drawPrompt = (ui: Page.TemplateUI, asked: Prompted, { turn, over, began, ...known }: Known & In & { readonly began: number | undefined }) =>
  Match.valueTags(asked, {
    Words: (words) => {
      const way = wayOf(known, { turn, over }, words.about, began)
      return way ? ui.el("div", { class: "said" }, drawWords(ui, words, known.crewed), drawWay(ui, way), ...cardsUnder(ui, known, turn)) : drawWords(ui, words, known.crewed)
    },
    Unready: (unready) => drawCheck(ui, unready, known.parent !== undefined),
    Line: (line) => drawLine(ui, line, known.others),
    Due: (due) => drawDue(ui, due, known),
    Resumes: ({ model, restart }) => ui.el("section", { class: "results", "aria-label": "It goes on" },
      ui.el("strong", {}, restart ? "It goes on after the server restarted" : model === undefined ? "It goes on after its plan ran out" : `It goes on with ${modelName(model)}`)),
    Decision: ({ command, approved, text }) => ui.el("div", { class: "user-message" }, approved ? "Approved" : text, ui.el("code", {}, command)),
    Results: ({ results }) => drawResults(ui, results, known),
    Notices: ({ notices }) => drawNotices(ui, notices, known.others),
    Stops: ({ stops }) => drawStops(ui, stops, known.others),
    Notes: ({ notes }) => {
      const [first] = notes
      const lead = known.others.find(({ id }) => id === first?.thread)
      const time = sentAt(first?.at ?? began)
      return turn === 1 && notes.length === 1
        ? ui.el("div", { class: "brief" },
          ui.el("p", { class: "started" }, "Started by ", nameIn(ui, lead, first?.name), ...(time ? [" at " + time] : [])),
          ui.el("div", { class: "reply" }, ...markdown(ui, first!.text)),
          ...(known.goals?.length ? [ui.el("section", { class: "all-goals", ref: landmark({ name: "goals" }), "aria-label": "Goals" }, ui.el("span", { class: "goals" }, ...goalCount(ui, known.goals)),
            ui.el("ol", {}, ...known.goals.map(({ text, done }) => goalItem(ui, text, done === undefined ? "next" : "done"))))] : []))
        : ui.el("div", { class: "notes-in" }, ...notes.map((note) => drawNote(ui, note, known, began)))
    },
  })

/** What the newest turn was asked: the server's answer first, then the log's. */
export const Asked = Page.component(
  { uses: panes, follows: (turns, { pane, thread }: { readonly pane: Pane; readonly thread: ReadThread }) => ({ prompt: turns[pane].of(thread.log).prompt, asked: turns[pane].of(thread.log).asked, history: turns[pane].of(thread.log).history, began: turns[pane].of(thread.log).began, status: turns[pane].of(thread.log).status }) },
  ({ thread }: { readonly thread: ReadThread; readonly pane: Pane }, _services, ui, { prompt, asked, history, began, status }) =>
    prompt ? drawPrompt(ui, asked, { ...knownOf(thread), turn: history.length + 1, over: stateOf(status) !== "running", began, since: sinceOf([], began, mergedInto(thread).merges) })
      : drawPrompt(ui, thread.asked, { ...knownOf(thread), turn: thread.turns, over: thread.state !== "running", began: thread.began, since: sinceOf([], thread.began, mergedInto(thread).merges) }),
)
