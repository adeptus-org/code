import { Effect, Match } from "effect"
import { Route } from "@adeptus/core"
import { Page, RouterStatus } from "@adeptus/core/web"
import type { Mark } from "../../model/events"
import { type Above, againText, type Arrival, clock, firstOf, mainView, placed, type Places, unpushedWords } from "../../model/main"
import { actions, Button, buttonLink, disclosure, type Held, icon, notice, Press } from "../../design"
import { LiveFeed } from "../../model/turn"
import { type Conversation, type FileChange, merge, type Place, putAway, type ThreadSummary, Workspace } from "../../model/threads"
import { MergeForm, mergeRun } from "../changes/branch"
import { committed, MainCommit } from "../changes/commit"
import { fileList } from "../changes/files"
import { commit, type Intent } from "../parts/actions"
import { changeCount, counted } from "../parts/files"
import { focusHere, followFocus } from "../parts/focus"
import { refusalOf } from "../parts/forms"
import { threadHref } from "../parts/links"
import { markBeside, stateTile } from "../parts/marks"
import { plural, titleOf } from "../parts/words"
import { newest } from "../pulse/pulse"
import { everyThread } from "../sidebar/threads"

/** A little larger than beside a line of History. */
const mainMark = (ui: Page.TemplateUI, mark: Mark) => markBeside(ui, mark, 0.93)
/** From a row that goes to another group, to the headline that counts them. In a row that stays, what was pressed
 * gives way to the button that says how it goes, and that to the row's title. */
const keepHeadline = () => followFocus((parts, last) => {
  const form = last.closest("form")
  // An item of a row's menu gives the focus back to the menu's button, which is in no form.
  const thread = form ? new FormData(form).get("thread") : last.getAttribute("data-thread")
  return (typeof thread === "string" ? parts.find("merge " + thread) ?? parts.find("title " + thread) : undefined) ?? parts.find("headline")
})
const lineCounts = (ui: Page.TemplateUI, { added, removed }: { readonly added: number; readonly removed: number }) => ui.el("span", { class: "counts" }, ...counted(ui, added, removed))

/** Puts a conversation away, or takes it back. */
const awayForm = (ui: Page.TemplateUI, id: string, thread: string, to: "away" | "back", intent: Intent<"putAway">, button: Page.TemplateNode) =>
  ui.el("form", { method: "post", key: id },
    ui.el("input", { type: "hidden", name: "thread", value: thread }), ui.el("input", { type: "hidden", name: "to", value: to }), button)

/** A conversation that isn't on the main branch. */
const AboveRow = Page.component(
  { uses: { status: RouterStatus }, follows: ({ status }) => ({ run: status.form(merge) }), state: () => undefined as Conversation | undefined },
  ({ parts, row: { thread, mark, about, state, why, fault, lines, action, again, asks, awayable }, merge: intent, putAway }: { readonly parts: Held; readonly row: Above; readonly merge: Intent<"merge">; readonly putAway: Intent<"putAway"> }, _services, ui, { run }) => {
    const { id, conversation } = thread
    const title = titleOf(thread.title)
    const { said, busy } = conversation ? mergeRun(run, id, conversation, ui.state.value) : { said: "", busy: false }
    const href = action === "answer" && asks !== undefined ? threadHref(asks) : threadHref(id)
    return ui.el("li", { class: "main-row" },
      ui.el("span", { class: "mark" }, mark === "question" || mark === "approval" ? stateTile(ui, mark) : mainMark(ui, mark === "ready" ? "waits" : mark)),
      ui.el("div", { class: "words" }, ui.el("a", { class: "title", href, ref: parts.ref("title " + id) }, title), ui.el("small", {}, about)),
      ui.el("div", { class: "words" }, ui.el("span", { class: "state", ...(fault && { "data-tone": "fault" }), title: state }, state),
        ui.el("small", { role: "status", ...(said && { "data-tone": "fault" }), title: said || why }, said || why)),
      lineCounts(ui, lines),
      ui.el("div", { class: "does" },
        ...(!awayable || busy ? [] : [actions(ui, { id: "more-" + id, label: "More for " + title, icon: "kebab", attrs: { "data-thread": id } },
          ...(again && conversation?.head !== undefined ? [ui.el("form", { method: "post", key: "again-" + id, on: { submit: () => ui.state.set(conversation) } },
            ui.el("input", { type: "hidden", name: "thread", value: id }), ui.el("input", { type: "hidden", name: "head", value: conversation.head }),
            Press(ui, { id: "again-" + id, submit: true, content: [againText(conversation)], attrs: { ...intent } }))] : []),
          awayForm(ui, "away-" + id, id, "away", putAway, Press(ui, { id: "put-away-" + id, submit: true, content: ["Put away"], attrs: { ...putAway } })))]),
        // With a key, since the menu before it goes meanwhile: made anew, it would forget that it was pressed.
        // At once, so that the press is seen and what had the focus has a place to give it to.
        Match.value(busy ? "merge" : action).pipe(
          Match.when("merge", () => conversation ? MergeForm(ui, { key: "merge", held: parts.ref("merge " + id), id: "merge-" + id, thread: id, conversation, pressed: ui.state.value === conversation ? conversation : undefined, intent, text: "Merge", label: "Merge " + title }) : ""),
          Match.when("answer", () => buttonLink(ui, { href, text: "Answer", attrs: { "aria-label": "Answer " + title } })),
          Match.when("pick", () => buttonLink(ui, { href: threadHref(id, { write: "1" }), text: "Pick up", attrs: { "aria-label": "Pick up " + title } })),
          Match.orElse(() => ""))))
  },
)

const landedRow = (ui: Page.TemplateUI, { thread, words, commit, at, ...lines }: Arrival) =>
  ui.el("li", { class: "main-row landed", key: thread.id + commit },
    ui.el("span", { class: "mark" }, mainMark(ui, "done")),
    ui.el("a", { class: "title", href: threadHref(thread.id) }, titleOf(thread.title)),
    ui.el("span", { class: "pieces" }, words),
    lineCounts(ui, lines),
    ui.el("span", { class: "does" }, ui.el("code", {}, commit), ui.el("time", {}, at ? clock(at) : "")))

/** What the person changed in the main folder, which belongs to no conversation. Its form opens below it. */
const OwnRow = Page.component(
  { uses: { status: RouterStatus }, follows: ({ status }) => ({ run: status.form(commit) }), state: () => followFocus() },
  ({ files, checkout, intent }: { readonly files: ReadonlyArray<FileChange>; readonly checkout: Place; readonly intent: Intent<"commit"> }, _services, ui, { run }) =>
    ui.el("section", { class: "main-own", ...ui.state.value.around },
      files.length ? disclosure(ui, { id: "main-own-files", key: "files", class: "own-files", head: "main-row", open: run._tag !== "Idle" && run._tag !== "Succeeded", words: [
          ui.el("span", { class: "words" }, ui.el("span", { class: "title" }, "Your changes in the main folder"), ui.el("small", {}, plural(files.length, "file"))),
          ui.el("span", { class: "words" }, ui.el("span", { class: "state" }, "Not committed"), ui.el("small", {}, checkout.branch === undefined ? "On no branch" : "On " + checkout.branch)),
          ui.el("span", { class: "counts" }, ...changeCount(ui, files)),
          ui.el("span", { class: "does" }, ui.el("span", { class: "button" }, ui.el("span", { class: "tx" }, "Commit")))] },
        fileList(ui, "main", files), MainCommit(ui, { intent, checkout, files: files.length }))
      : run._tag === "Succeeded" ? ui.el("p", { key: "said", ref: ui.state.value.parts.ref(), class: "notice", role: "status", "data-tone": "ok", tabindex: "-1" }, committed(run.result, checkout)) : ""),
)

const MainScreen = Page.component(
  { uses: { feed: LiveFeed, status: RouterStatus }, follows: ({ feed, status }) => ({ live: feed.pulses, run: status.form(putAway) }), state: () => ({ places: undefined as Places | undefined, focus: keepHeadline() }) },
  ({ data, threads, commit, merge, away }: { readonly data: Effect.Success<ReturnType<typeof Workspace.get>>; readonly threads: ReadonlyArray<ThreadSummary>; readonly commit: Intent<"commit">; readonly merge: Intent<"merge">; readonly away: Intent<"putAway"> }, _services, ui, { live, run }) => {
    const { focus } = ui.state.value
    const main = data.main?.name ?? "main"
    if (!data.main?.read) return ui.el("div", { class: "main-view" }, ui.el("h1", focusHere, `Reading what is on ${main}…`))
    const view = mainView({ threads, builders: data.builders, main, now: Date.now(), own: data.files.length > 0, healthOf: (thread) => newest(thread, live)?.health.word })
    const { waiting, going } = placed(view, ui.state.value.places, threads, main)
    const group = (title: string, count: number, rows: ReadonlyArray<Above>, name: string) => rows.length === 0 ? [] : [ui.el("section", { key: name, class: "main-group", "data-group": name, "aria-labelledby": "main-" + name },
      ui.el("h2", { id: "main-" + name }, title, " ", ui.el("small", {}, String(count))),
      ui.el("ul", {}, ...rows.map((row) => AboveRow(ui, { key: row.thread.id, parts: focus.parts, row, merge, putAway: away }))))]
    const landedRows = (rows: ReadonlyArray<Arrival>) => ui.el("ul", {}, ...rows.map((row) => landedRow(ui, row)))
    const unpushed = unpushedWords(data.main)
    return ui.el("div", { class: "main-view", ...focus.around },
      ui.el("div", { role: "status" }, ui.el("h1", { ...focusHere, ref: focus.parts.ref("headline") }, view.headline)),
      notice(ui, refusalOf(run)),
      ...(data.layout === "sidebar" && data.threads.length >= 50 ? [ui.el("p", { class: "main-note" }, "This layout knows only the newest 50 threads. Older ones aren't counted.")] : []),
      ...(threads.length > 0 && threads.every(({ conversation }) => conversation === undefined) ? [ui.el("p", { class: "main-note" }, "No conversation has a branch of its own. They work in the main folder, so this lists only what their helpers still have to merge.")] : []),
      ui.el("div", { on: {
        pointerenter: () => ui.state.update((s) => s.places ? s : { ...s, places: { waiting, going } }),
        // A finger leaves with every tap, and comes back for the next one.
        pointerleave: ({ pointerType }) => pointerType === "touch" ? Effect.void : ui.state.update((s) => ({ ...s, places: undefined })),
      } },
        ...group(`Not on ${main}, and waiting for you`, view.waiting.length, waiting, "waiting"),
        ...group("On its way", view.going.length, going, "going")),
      OwnRow(ui, { key: "own", files: data.files, checkout: data.checkout, intent: commit }),
      ui.el("div", { class: "main-line" }, ui.el("span", { class: "main-name" }, icon(ui, "gitBranch", { size: 14 }), main), ui.el("span", { class: "rule" }), ...(unpushed ? [ui.el("span", { class: "unpushed", title: "As of the last fetch or push" }, unpushed)] : [])),
      ...(view.today.length === 0 ? [] : [ui.el("section", { key: "today", class: "main-group", "aria-labelledby": "main-today" },
        ui.el("h2", { id: "main-today" }, `On ${main} today `, ui.el("small", {}, String(view.today.length))), landedRows(view.today))]),
      ui.el("div", { class: "main-folds" },
        ...view.days.map(({ name, words, rows }) => disclosure(ui, { id: "main-day-" + name.replaceAll(" ", "-"), key: name, words: [name, ui.el("small", {}, words)] }, landedRows(rows))),
        ...(view.none.length === 0 ? [] : [disclosure(ui, { id: "main-none", key: "none", words: ["Finished without changes", ui.el("small", {}, firstOf(view.none))] },
          ui.el("ul", {}, ...view.none.map(({ id, title }) => ui.el("li", { key: id, class: "main-row landed" }, ui.el("span", { class: "mark" }, mainMark(ui, "done")), ui.el("a", { class: "title", href: threadHref(id) }, titleOf(title))))))]),
        ...(view.away.length === 0 ? [] : [disclosure(ui, { id: "main-away", key: "away", words: [`${view.away.length} put away`] },
          ui.el("ul", {}, ...view.away.map(({ thread: { id, title, conversation }, lines }) => ui.el("li", { key: id, class: "main-row landed" }, ui.el("span", { class: "mark" }, mainMark(ui, "point")),
            ui.el("a", { class: "title", href: threadHref(id) }, titleOf(title)), ui.el("span", { class: "pieces" }, conversation?.branch ?? ""), lineCounts(ui, lines),
            ui.el("span", { class: "does" }, awayForm(ui, "back-" + id, id, "back", away, Button(ui, { id: "take-back-" + id, submit: true, look: "flat", text: "Take back", attrs: { ...away, "aria-label": "Take back " + titleOf(title) } })))))))])))
  },
)

/** Which conversations are on the main branch, and which aren't. */
export const mainPage = Page.define({
  path: "/main",
  query: () => Route.query(Workspace, {}),
  head: () => ({ title: "What is on main · Adeptus Code" }),
  view: (page, ui) => ui.el("div", { class: "thread main-page" },
    MainScreen(ui, { data: page.data, threads: everyThread(page.data), commit: { name: "intent", value: "commit" }, merge: { name: "intent", value: "merge" }, away: { name: "intent", value: "putAway" } })),
})
