import { Effect, Layer, Option, Schema } from "effect"
import { expect, it } from "@effect/vitest"
import { ServerActions } from "@adeptus/core/server"
import { Testing } from "@adeptus/core/testing"
import { Accounts } from "./server/agents/accounts.server"
import { options } from "./app.server"
import { App, Page } from "@adeptus/core/web"
import { PersonApi } from "./domain/PersonApi.api"
import { builtInJobs } from "./model/crew"
import { app } from "./app"
import { newThread } from "./screens/new-thread/new-thread"
import { stop, stopBeside } from "./screens/parts/actions"
import { missingContent } from "./screens/thread/missing"
import { Posted, threadPage } from "./screens/thread/thread"
import { checkout, fakeThreads, thread } from "./testing/threads.fake"
import { dropJob, keepCrew, saveJob, setJob, Thread, Workspace, type CrewEvent, type Jobs, type Passed, type Pulse, type ThreadSummary } from "./model/threads"
import { Log, readOn, unread, type Entry, type TurnEvent } from "./model/turn"
import { WorkingTree } from "./server/git/tree.server"
import { Refused } from "./server/refused.server"
import actions from "./server/turns/turn.actions.server"
import { Turns } from "./server/turns/turns.server"

it.effect("keeps the first words after a message right under it, and the steps with what came before each below them", () =>
  Effect.gen(function* () {
    const says = (text: string): ReadonlyArray<TurnEvent> => [{ _tag: "text-start" }, { _tag: "text", text }]
    const tool = (id: string, file: string): ReadonlyArray<TurnEvent> => [{ _tag: "tool", id, name: "Read", detail: file, input: "{}" }, { _tag: "tool-done", id, ok: true, output: "x" }]
    const events: ReadonlyArray<TurnEvent> = [
      { _tag: "prompt", text: "Build it", mode: "build", model: "sonnet", effort: "high" }, ...tool("1", "one.ts"),
      { _tag: "tool", id: "slow", name: "Bash", detail: "npm test", input: "{}" }, { _tag: "cut", id: "m", steps: ["slow"], what: "npm test", after: 1 }, { _tag: "read", id: "m", text: "Mind the tests" },
      ...tool("2", "two.ts"), ...says("I will mind them."), ...tool("3", "three.ts"), ...says("A remark on the way, " + "which is long. ".repeat(8)), ...tool("4", "four.ts"), ...says("All of it is done. " + "It works. ".repeat(20)), { _tag: "done", ok: true, ms: 9000 },
    ]
    const services = Layer.merge(fakeThreads(), Log.toLayer(() => Effect.succeed(events.map((event, at): Entry => ({ at, event })).reduce(readOn, unread("a1")))))
    const server = yield* Testing.server(app, { ...options, services })
    const html = yield* Effect.flatMap(server.fetch("/t/a1"), (response) => Effect.promise(() => response.text()))
    const conversation = html.slice(html.indexOf('class="conversation"'), html.indexOf('class="composer-area"'))
    const places = ["Read 1 file<", "one.ts", "npm test", "Cut short: ", "npm test", ", after 1 s", "Mind the tests", "I will mind them.", "two.ts", "I will mind them.", "three.ts", "A remark on the way", "four.ts", "1 note while working", "All of it is done."]
      .reduce<ReadonlyArray<number>>((found, words) => [...found, conversation.indexOf(words, (found.at(-1) ?? -1) + 1)], [])
    expect(places).not.toContain(-1)
  }),
)

it.effect("follows a message about a helper until that has read it, with a card only for other words", () =>
  Effect.gen(function* () {
    const ran = { mode: "build", model: "sonnet", effort: "high" } as const
    const read = (id: string, about: string): TurnEvent => ({ _tag: "read", id, text: "Message " + id, about })
    const events: ReadonlyArray<TurnEvent> = [
      { _tag: "prompt", text: "Message one", about: "theme", ...ran }, { _tag: "done", ok: true, ms: 1000 },
      { _tag: "prompt", text: "Go on", ...ran }, read("two", "theme"), read("three", "line"), read("four", "theme"), read("five", "theme"), read("six", "halted"), { _tag: "read", id: "own", text: "Message own" }, { _tag: "done", ok: true, ms: 1000 },
      { _tag: "prompt", text: "Message seven", about: "theme", ...ran }, read("eight", "halted"), read("nine", "gone"), read("ten", "again"),
    ]
    const names = [{ id: "theme", title: "Theme switch", state: "running" }, { id: "line", title: "Settings tests", state: "running", waiting: true }, { id: "halted", title: "Docs", state: "stopped" }, { id: "again", title: "Icons", state: "running", again: 60_000 }] as const
    const pass = (turn: number, id: string | undefined, state: Passed["state"], more: Partial<Passed> = {}): Passed => ({ turn, thread: "theme", at: turn, text: "Words for " + (id ?? "one"), of: [{ turn, id }], changed: false, state, ...more })
    // The one that was lost was passed on once more, and read then.
    const passed = [pass(1, undefined, "lost"), pass(1, undefined, "working", { read: 1000 }), pass(2, "two", "waiting"), pass(2, "three", "waiting", { thread: "line" }), pass(2, "four", "lost", { changed: true }), pass(3, "q4", "waiting", { cut: true })]
    let state: "running" | "done" = "running"
    const page = Thread.toLayer(() => Effect.sync(() => ({ layout: "sidebar" as const, project: "demo", providers: { claude: true, codex: false }, beside: null, crew: null, ...thread, turns: 3, state, place: checkout, asked: { _tag: "Words" as const, text: "Message seven", about: "theme" },
      others: [], exchanges: [], asking: [], crewed: names.map((helper) => ({ ...helper, model: "sonnet" as const, parent: "a1" })), line: [], passed, latest: "",
      queued: [{ id: "q1", text: "Queued one", about: "theme", done: true }, { id: "q2", text: "Queued two" },
        { id: "q3", text: "Message eleven", cut: true, soon: true }, { id: "q4", text: "Message twelve", about: "theme", cut: true, soon: true }] })))
    const log = Log.toLayer(() => Effect.sync(() => [...events, ...(state === "done" ? [{ _tag: "done", ok: true, ms: 1000 } as const] : [])].map((event, at): Entry => ({ at, event, ...(event._tag === "prompt" && { began: 0 }) })).reduce(readOn, unread("a1"))))
    const server = yield* Testing.server(app, { ...options, services: Layer.mergeAll(fakeThreads(), page, log) })
    const html = yield* Effect.flatMap(server.fetch("/t/a1"), (response) => Effect.promise(() => response.text()))
    const conversation = html.slice(html.indexOf('class="conversation"'), html.indexOf('class="composer-area"'))
    const lines = [...conversation.matchAll(/Message (\w+)<\/div><small[^>]*>(.*?)<\/small>/gs)].map(([, id, line]) => [id, line!.replace(/<!--.*?-->|<svg.*?<\/svg>|<[^>]*>/gs, "").replace(/ at \d.*/, " at …")])
    expect(lines).toEqual([
      ["one", "Theme switch read this at …"], ["two", "Theme switch reads this at its next step"], ["three", "Settings tests reads this when it starts"], ["four", "Theme switch never read this"],
      ["five", "Theme switch never read this"], ["six", "Docs never read this"], ["own", "Read at …"], ["seven", "The commander passes this on at its next step"],
      // It was stopped before, so the commander keeps the message.
      ["eight", "Docs never read this"], ["nine", "The helper this was for is deleted"],
      // It was kept while that helper was stopped, and another message had the helper go on.
      ["ten", "Icons never read this"],
      ["eleven", "Stopping its step to read this"], ["twelve", "Stopping Theme switch to read this"],
    ])
    // What waits for a helper at work lets the other go first.
    expect(html.slice(html.indexOf('class="disclosure later"')).match(/Queued \w+/g)!.slice(0, 2)).toEqual(["Queued two", "Queued one"])
    // The card is under its own message, not at the end of the turn.
    expect(conversation.match(/Words for four|Message (?:four|five)/g)).toEqual(["Message four", "Words for four", "Message five"])
    expect(conversation.match(/Words for \w+/g)).toEqual(["Words for four"])
    // While a helper that is named has work, the choices of Send are about that. Else they are about the commander's.
    const menu = (about: string) => Effect.map(Effect.flatMap(server.fetch("/t/a1?about=" + about), (response) => Effect.promise(() => response.text())), (html) => {
      const choices = html.slice(html.indexOf('class="send-when"'))
      return html.includes('class="send-when"') ? [...choices.slice(0, choices.indexOf('class="voice-button')).matchAll(/ id="when-(cut|now|after|done)".*?<\/button>/gs)].map(([label, value]) => [value, label.replace(/^[^>]*>/, "").replace(/<!--.*?-->|<svg.*?<\/svg>/gs, "").replace(/<[^>]*>/g, "|").replace(/\|+/g, "|")]) : []
    })
    expect(yield* menu("theme")).toEqual([["cut", "|Now|Theme switch stops its step and reads this first.|"], ["now", "|At the next step|Theme switch reads it while it works and goes on with both.|"], ["done", "|When it's done|Theme switch reads it after its work.|"]])
    expect((yield* menu("line"))[0]).toEqual(["now", "|At the next step|Settings tests reads it when it starts, with its work.|"])
    expect(yield* menu("halted")).toEqual([["cut", "|Now|Stops its step and reads this first.|"], ["now", "|At the next step|The commander reads it while it works and goes on with both.|"], ["after", "|When this turn ends|It starts the next turn.|"]])
    // While the commander rests, only a helper with work has them.
    const theme = yield* menu("theme")
    state = "done"
    expect(yield* menu("theme")).toEqual(theme)
    expect(yield* menu("halted")).toEqual([])
  }),
)

it.effect("says why a Stop was refused, above the message box of the pane it was pressed in", () =>
  Effect.gen(function* () {
    let gone = true
    const answer = (reason: string) => Effect.suspend(() => (gone ? Effect.fail(reason) : Effect.void))
    const current = { ...thread }
    current.state = "running"
    const removed = new Set<string>()
    const server = yield* Testing.server(app, {
      ...options,
      services: fakeThreads(removed, current),
      actions: [
        ServerActions.bind(threadPage, "stop", stop, () => answer("The main turn is gone."), { fields: ["turns"] }),
        ServerActions.bind(threadPage, "stopBeside", stopBeside, () => answer("The turn beside is gone."), { fields: ["thread", "turns"] }),
      ],
    })
    const pair = "/t/a1?with=b2"
    // What stands above each pane's message box, the main pane's first.
    const said = (response: Response) =>
      Effect.map(Effect.promise(() => response.text()), (html) =>
        [...html.matchAll(/<section[^>]*data-pane="(?:main|side)".*?<\/section>/gs)].map(([pane]) =>
          [...pane.matchAll(/class="notice" role="status"[^>]*>([^<]+)</g)].map(([, text]) => text)))
    const main = yield* server.submit(pair, "stop", {})
    expect(main.status).toBe(422)
    expect(yield* said(main)).toEqual([["Not stopped: The main turn is gone."], []])
    const beside = yield* server.submit(pair, "stopBeside", { thread: "b2" })
    expect(beside.status).toBe(422)
    expect(yield* said(beside)).toEqual([[], ["Not stopped: The turn beside is gone."]])
    // A refusal for a thread that was beside before isn't shown on the one there now.
    expect(yield* said(yield* server.submit(pair, "stopBeside", { thread: "c3" }))).toEqual([[], []])
    // Either thread can disappear while the same pair is open. Only the survivor has a Stop.
    removed.add("a1")
    expect(yield* said(yield* server.submit(pair, "stopBeside", { thread: "b2" }))).toEqual([[], ["Not stopped: The turn beside is gone."]])
    removed.clear()
    removed.add("b2")
    expect(yield* said(yield* server.submit(pair, "stop", {}))).toEqual([["Not stopped: The main turn is gone."], []])
    removed.clear()
    // A delayed refusal must not follow a finished turn or its successor.
    current.state = "stopped"
    expect(yield* said(yield* server.submit(pair, "stop", { turns: "1" }))).toEqual([[], []])
    current.state = "running"
    current.turns++
    expect(yield* said(yield* server.submit(pair, "stopBeside", { thread: "b2", turns: "1" }))).toEqual([[], []])
    expect(yield* said(yield* server.submit(pair, "stopBeside", { thread: "b2", turns: "2" }))).toEqual([[], ["Not stopped: The turn beside is gone."]])
    // A Stop that works leaves nothing said.
    gone = false
    expect((yield* server.submit(pair, "stop", {})).status).toBe(303)
    expect(yield* said(yield* server.fetch(pair))).toEqual([[], []])
  }),
)

/** The queries whose answers a document has with it. */
const Shipped = Schema.fromJsonString(Schema.Struct({ entries: Schema.Array(Schema.Struct({ query: Schema.String })) }))

// The server answers in process, as the built server entry does, without a port.
it.effect("renders a thread with its sidebar on the server, and a 404 for a missing one", () =>
  Effect.gen(function* () {
    const server = yield* Testing.server(app, { ...options, services: fakeThreads() })
    const response = yield* server.fetch("/t/a1")
    expect(response.status).toBe(200)
    const html = yield* Effect.promise(() => response.text())
    // The header shows the prompt's first line, the message shows all of it.
    expect(html).toContain("<h1")
    expect(html).toContain("What does src/app.ts do?</h1>")
    expect(html).toContain("Keep it short.")
    expect(html).toContain('title="main">demo')
    expect(html).toContain('aria-label="Claude"')
    expect(html).not.toContain('value="commit"')
    // The link in the toolbar opens the Changes panel. It and its commit form are in the first HTML,
    // not a template only JavaScript moves into place, so they work without it.
    expect(html).toContain('href="/t/a1?panel=changes"')
    const changes = yield* Effect.flatMap(server.fetch("/t/a1?panel=changes"), (r) => Effect.promise(() => r.text()))
    expect(changes).not.toContain("<template")
    expect(changes).toContain('aria-label="Diff of src/app.ts"')
    expect(changes).toMatch(/name="intent" value="commit"/)
    // The page's own links keep it open, and those to other threads don't.
    expect(changes.match(/href="\/t\/a1\?([^"]*)">Rename</)?.[1]?.split("&amp;").sort()).toEqual(["manage=rename", "panel=changes"])
    expect(html).toContain('aria-current="page"')
    // A follow-up starts from the newest turn's mode, model and effort, even before the page hydrates.
    expect(html.match(/name="mode" value="[a-z]+" checked/g)).toEqual(['name="mode" value="build" checked'])
    expect(html.match(/name="model" value="[a-z0-9.-]+" checked/g)).toEqual(['name="model" value="sonnet" checked'])
    expect(html.match(/name="effort" value="[a-z]+" checked/g)).toEqual(['name="effort" value="high" checked'])
    expect(html).toMatch(/<button[^>]* id="model-menu-trigger"[^>]* class="picker"[^>]*>.*?Sonnet 5\.5.*?<\/button>/s)
    // `?manage=` draws its dialog in the first HTML, posting to the thread, so it works without JavaScript.
    expect(html).not.toContain('class="dialog"')
    const text = (path: string) => Effect.flatMap(server.fetch(path), (r) => Effect.promise(() => r.text()))
    const renaming = yield* text("/t/a1?manage=rename")
    expect(renaming).toMatch(/<form method="post" action="\/t\/a1" class="dialog-form"/)
    expect(renaming).toMatch(/<input[^>]*name="title"[^>]*value="What does src\/app.ts do\?"/)
    const deleting = yield* text("/t/a1?manage=delete")
    expect(deleting).toMatch(/<form method="post" action="\/t\/a1" class="dialog-form">.*name="intent" value="remove"/s)
    // A thread beside that is gone still splits the page, and says so in its own pane.
    expect(html).not.toContain("data-split")
    expect(html).not.toContain('class="beside"')
    const split = yield* text("/t/a1?with=gone")
    expect(split).toMatch(/class="panes" data-split=""/)
    expect(split).toMatch(/data-pane="side"[^>]*>.*Thread not found/s)
    expect(split).not.toContain('value="sendBeside"')
    expect(split).not.toContain("Swap threads")
    expect(split).toMatch(/<h2[^>]*tabindex="-1"[^>]*>Thread not found/)
    expect(split).toContain("This thread was deleted")
    expect(split).toContain('value="reply"')
    expect(split).not.toContain('value="replyBeside"')
    const missingMain = yield* text("/t/gone?with=b2")
    expect(missingMain).toContain("This thread was deleted")
    expect(missingMain).not.toContain('value="reply"')
    expect(missingMain).not.toContain('value="sendBack"')
    expect(missingMain).toContain('value="replyBeside"')
    const pair = yield* text("/t/a1?with=b2&panel=changes")
    // Chromium inspects the server HTML before Field can wire up its nested controls.
    const labels = [...pair.matchAll(/<label\b[^>]*>/g)]
    // Those of both message boxes and of the commit message.
    expect(labels.length).toBeGreaterThanOrEqual(3)
    for (const [label] of labels) {
      const target = label.match(/\bfor="([^"]+)"/)?.[1]
      expect(target).toBeDefined()
      expect(pair.match(new RegExp(`<(?:textarea|button|input)\\b[^>]* id="${target}"`, "g"))).toHaveLength(1)
    }
    // A menu goes by the ids of its parts, and both threads have the same ones.
    const ids = [...pair.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id)
    expect(ids).toEqual(expect.arrayContaining(["main", "side"].map((pane) => pane + "-menu-trigger")))
    expect(ids).toEqual(expect.arrayContaining(["", "side-"].flatMap((at) => ["model", "mode"].map((menu) => `${at}${menu}-menu-trigger`))))
    expect(ids.filter((id, at) => ids.indexOf(id) !== at)).toEqual([])
    expect(pair).toMatch(/href="\/t\/b2\?with=a1"/)
    expect(pair).toContain('value="sendBeside"')
    expect(pair).toContain('value="sendBack"')
    expect(pair.match(/name="turns" value="1"/g)).toHaveLength(2)
    expect((yield* server.fetch("/t/gone")).status).toBe(404)
  }),
)

it.effect("sends what each page was drawn from along with it, without which the browser would draw it all again", () =>
  Effect.gen(function* () {
    const server = yield* Testing.server(app, { ...options, services: fakeThreads() })
    const sent = Effect.fnUntraced(function* (path: string) {
      const html = yield* Effect.flatMap(server.fetch(path), (response) => Effect.promise(() => response.text()))
      const { entries } = yield* Schema.decodeUnknownEffect(Shipped)(html.match(/id="router-state"[^>]*>(.*?)<\/script>/s)?.[1])
      return entries.map(({ query }) => query)
    })
    // The shell and each of the first three read the same, which is answered at once.
    for (const path of ["/", "/inbox", "/main"]) expect([path, yield* sent(path)]).toEqual([path, ["harness/Workspace"]])
    expect(yield* sent("/connect")).toEqual(["harness/Workspace", "harness/Plans"])
    expect(yield* sent("/t/a1")).toEqual(["harness/Workspace", "harness/Opened"])
  }),
)

it.effect("draws a confirmed deletion and its draft together on every render", () =>
  Effect.gen(function* () {
    const notice = Page.define({
      path: "/",
      view: (_, ui) => missingContent(ui, { deleted: true, draft: "Keep <this> text" }),
    })
    const server = yield* Testing.server(App.define({ pages: [notice] }))
    for (let draw = 0; draw < 2; draw++) {
      const response = yield* server.fetch("/")
      const html = yield* Effect.promise(() => response.text())
      expect(html.match(/role="status"/g)).toHaveLength(1)
      expect(html).toContain('role="status">This thread was deleted. Your unsent draft is below.</p>')
      expect(html).toContain("Unsent draft\n\nKeep &lt;this&gt; text")
      expect(html).not.toContain("link is incorrect")
    }
  }),
)

it.effect("leads a helper to its commander without a sidebar, but never a form posted to it", () =>
  Effect.gen(function* () {
    const helper = { ...thread, id: "b2", parent: "a1" }
    const services = fakeThreads(new Set(), helper, () => false, { layout: "sides", threads: [thread, helper] })
    const stopped: string[] = []
    const actions = [ServerActions.bind(threadPage, "stop", stop, ({ params }) => Effect.sync(() => void stopped.push(params.id)), { fields: ["turns"] })]
    const opened = yield* Effect.flatMap(Testing.server(app, { ...options, services, actions }), (server) => server.fetch("/t/b2"))
    expect([opened.status, opened.headers.get("location")]).toEqual([302, expect.stringContaining("/t/a1?with=b2")])
    // What app.server.ts says of a POST.
    const posting = yield* Testing.server(app, { ...options, services: Layer.merge(services, Layer.succeed(Posted, true)), actions })
    yield* posting.submit("/t/b2", "stop", {})
    expect(stopped).toEqual(["b2"])
  }),
)

it.effect("merges a conversation and puts it away and back, from whichever page the person is on", () =>
  Effect.gen(function* () {
    const asked: Array<ReadonlyArray<unknown>> = []
    const server = yield* Testing.server(app, {
      ...options,
      services: Layer.mergeAll(
        fakeThreads(),
        Layer.mock(Turns, {
          merge: (id, head) => head === "old" ? Effect.fail(new Refused({ message: "It has changed since." })) : Effect.sync(() => { asked.push(["merge", id, head]); return "abc1234" }),
          putAway: (id, away) => Effect.sync(() => void asked.push(["putAway", id, away])),
          closeTabs: (ids, to) => Effect.sync(() => void asked.push(["closeTabs", ...ids, to])),
          read: Option.none, soFar: Option.none, get: Option.none, open: Option.none,
        }),
        Layer.mock(PersonApi.Client, { CrewJobs: {} as never, UsualJobs: {} as never }),
        Layer.mock(Accounts, {}),
        Layer.mock(WorkingTree, { edited: () => 0, place: () => undefined }),
      ),
      actions,
    })
    for (const page of ["/", "/t/b2", "/inbox"]) {
      expect((yield* server.submit(page, "merge", { thread: "a1", head: "new" })).status).toBe(303)
      expect((yield* server.submit(page, "putAway", { thread: "a1", to: "away" })).status).toBe(303)
      expect((yield* server.submit(page, "putAway", { thread: "a1", to: "back" })).status).toBe(303)
      expect((yield* server.submit(page, "closeTabs", { threads: "a1 b2", to: "over" })).status).toBe(303)
      expect(asked.splice(0)).toEqual([["merge", "a1", "new"], ["putAway", "a1", true], ["putAway", "a1", false], ["closeTabs", "a1", "b2", "over"]])
    }
    expect((yield* server.submit("/", "merge", { thread: "a1", head: "old" })).status).toBe(422)
    // What the page has to say is there, or nothing happens.
    expect((yield* server.submit("/", "merge", { thread: "a1" })).status).toBe(422)
    expect((yield* server.submit("/", "putAway", { thread: "a1", to: "elsewhere" })).status).toBe(422)
    expect(asked).toEqual([])
  }),
)

it.effect("draws what each helper and all of them worked and used, by the server's clock", () =>
  Effect.gen(function* () {
    const now = 10_000_000
    const pulse = (more: Partial<Pulse> = {}): Pulse => ({ now, bars: "r", count: 1, health: { word: "Steady", reason: "Last action" }, ...more })
    const helper = (id: string, more: Partial<ThreadSummary>): ThreadSummary => ({ ...thread, id, title: id, parent: "a1", pulse: pulse(), ...more })
    const helpers = [
      // Its pulse has read more of its log than the list has.
      helper("works", { state: "running", worked: 60_000, workingSince: now - 41 * 60_000, tokens: 5, cached: 5, pulse: pulse({ tokens: 1_200_000, cached: 1_100_000 }) }),
      helper("old", { worked: 9000, tokens: 940 }),
      helper("fresh", { worked: 30_000, tokens: 2000, cached: 0 }),
      helper("queued", { state: "running", worked: 0, tokens: 0 }),
    ]
    const crew = { now, lead: { ...thread, worked: 9e9, tokens: 9e9 }, helpers, doing: {}, events: [], plan: [] }
    const { layout, project, providers } = { layout: "sidebar" as const, project: "demo", providers: { claude: true, codex: false } }
    const read = Thread.toLayer(() => Effect.succeed({ layout, project, providers, beside: null, crew, ...thread, place: checkout, asked: { _tag: "Words" as const, text: "" }, others: [], exchanges: [], asking: [], crewed: [], line: [], passed: [], latest: "", queued: [] }))
    const server = yield* Testing.server(app, { ...options, services: Layer.merge(fakeThreads(), read) })
    for (const panel of ["now", "crew"]) {
      const html = yield* Effect.flatMap(server.fetch("/t/a1?panel=" + panel), (response) => Effect.promise(() => response.text()))
      const said = [...html.matchAll(/class="spent".*?class="visually-hidden">([^<]*)</gs)].map(([, words]) => words)
      // The commander's own work isn't in it, and the helper that waits to start has no line.
      expect(said.sort()).toEqual(["30 seconds of work, 2 thousand tokens", "42 minutes of work, 1.2 million tokens", "9 seconds of work, 940 tokens", "Helpers: 42 minutes of work, 1.2 million tokens"])
      expect(html).not.toContain("from the cache")
    }
  }),
)

it.effect("draws a tab for every conversation in the first page, which can be closed unless it needs the person", () =>
  Effect.gen(function* () {
    const ask = { question: "Which one?", recommended: "A", others: [] }
    const threads: ReadonlyArray<ThreadSummary> = [{ ...thread, id: "d4", title: "Fourth", created: 4, ask }, { ...thread, created: 2 }, { ...thread, id: "b2", parent: "a1", created: 3 }]
    // What the list leaves out has a tab too, and a crew.
    const older: ReadonlyArray<ThreadSummary> = [{ ...thread, id: "c3", title: "Third", created: 1 }, { ...thread, id: "e5", title: "Helper of Third", parent: "c3", created: 2 }]
    const read = (path: string, layout: "sides" | "sidebar" = "sides") => Effect.gen(function* () {
      const read = Workspace.toLayer(() => Effect.succeed({
        project: "demo", providers: { claude: true, codex: false }, layout, ...(layout === "sides" && { older }), versions: { threads: 0, tree: 0, accounts: 0, places: 0 }, checkout, plans: {}, threads, paths: [], builders: [], read: true, files: [] }))
      const server = yield* Testing.server(app, { ...options, services: Layer.merge(fakeThreads(new Set(), thread, () => false, { layout, threads }), read) })
      return yield* Effect.flatMap(server.fetch(path), (response) => Effect.map(Effect.promise(() => response.text()), (html) => ({ html, to: response.headers.get("location") })))
    })
    const tabsAt = (path: string, layout?: "sidebar") => Effect.map(read(path, layout), ({ html }) => {
      const strip = /<ul class="tab-strip".*?<\/ul>/s.exec(html)?.[0] ?? ""
      return [...strip.matchAll(/<li.*?<\/li>/gs)].map(([tab]) => [/data-thread="(\w+)"/.exec(tab)?.[1] ?? "new", tab.includes('aria-current="page"') ? "open" : "", tab.includes("tab-close") ? "closes" : "", tab.includes('class="tile"') ? "needs" : "", /class="tab-link"[^>]*tabindex="-1"/.test(tab) ? "" : "stops"].filter(Boolean).join(" "))
    })
    expect(yield* tabsAt("/t/a1")).toEqual(["c3 closes", "a1 open closes stops", "d4 needs"])
    // A helper opens beside its commander, whose tab is the open one.
    expect(yield* tabsAt("/t/a1?with=b2")).toEqual(["c3 closes", "a1 open closes stops", "d4 needs"])
    expect((yield* read("/t/e5")).to).toContain("/t/c3?with=e5")
    expect(yield* tabsAt("/?new=1")).toEqual(["c3 closes", "a1 closes", "d4 needs", "new open closes stops"])
    // The page of the open one says what it needs.
    expect(yield* tabsAt("/t/d4")).toEqual(["c3 closes", "a1 closes", "d4 open stops"])
    // Without an open one the Tab key stops at the newest.
    expect(yield* tabsAt("/connect")).toEqual(["c3 closes", "a1 closes", "d4 needs stops"])
    expect(yield* tabsAt("/t/a1", "sidebar")).toEqual([])
    // The title is plain, on every screen, and the bar leads to the plans.
    for (const path of ["/t/a1", "/t/gone", "/?new=1", "/connect", "/inbox"]) {
      const { html } = yield* read(path)
      expect(html).not.toMatch(/(?<!crew-|router-key=")jobs|<h1[^>]*>(?:(?!<\/h1>).)*<button/s)
      expect(html).toMatch(/<a [^>]*href="\/connect"[^>]*class="picker plans-link"/)
    }
  }),
)

it.effect("loads the font of the tabs before the first paint, only where there are tabs", () =>
  Effect.gen(function* () {
    const fontsIn = (layout: "sides" | "sidebar") => Effect.gen(function* () {
      const server = yield* Testing.server(app, { ...options, services: fakeThreads(new Set(), thread, () => false, { layout, threads: [thread] }) })
      const html = yield* Effect.flatMap(server.fetch("/t/a1"), (response) => Effect.promise(() => response.text()))
      return [...html.matchAll(/<link rel="preload" as="font"[^>]*href="([^"]+)"/g)].map(([, href]) => href)
    })
    expect(yield* fontsIn("sides")).toEqual(["/fonts/allo/Allo-Regular.woff2", "/fonts/allo/Allo-Medium.woff2"])
    expect(yield* fontsIn("sidebar")).toEqual([])
  }),
)

it.effect("has a Crew tab without a sidebar, where a form sets each job and none that isn't the person's to set", () =>
  Effect.gen(function* () {
    const helper = (id: string, job: string, more: Partial<ThreadSummary> = {}): ThreadSummary => ({ ...thread, id, title: id, parent: "a1", job: { id: job, name: job }, ...more })
    const crewed = [helper("form", "builder", { state: "running", model: "haiku" }), helper("next", "builder", { inLine: { place: 1, thread: "form", name: "form", why: "works" } }), helper("tests", "tester")]
    const changed: Array<unknown> = []
    const actions = [
      ServerActions.bind(threadPage, "setJob", setJob, ({ input }) => Effect.sync(() => void changed.push(input)), { fields: ["thread", "job"] }),
      ServerActions.bind(threadPage, "keepCrew", keepCrew, ({ input }) => Effect.sync(() => void changed.push(input)), { fields: ["thread"] }),
    ]
    const opened = Effect.fnUntraced(function* (helpers: ReadonlyArray<ThreadSummary>, jobs: { readonly list: Jobs; readonly usual: boolean }, layout: "sides" | "sidebar" = "sides") {
      const read = Thread.toLayer(() => Effect.succeed({ layout, project: "demo", providers: { claude: true, codex: false }, beside: null, jobs, crew: helpers.length ? { now: 0, lead: thread, helpers, doing: {}, events: [], plan: [] } : null, ...thread, place: checkout, asked: { _tag: "Words" as const, text: "" }, others: [], exchanges: [], asking: [], crewed: [], line: [], passed: [], latest: "", queued: [] }))
      const server = yield* Testing.server(app, { ...options, services: Layer.merge(fakeThreads(new Set(), thread, () => false, { layout, threads: [thread] }), read), actions })
      return { server, html: yield* Effect.flatMap(server.fetch("/t/a1?panel=crew"), (response) => Effect.promise(() => response.text())) }
    })
    const jobs = builtInJobs.map((job) => job.id === "builder" ? { ...job, runs: { model: "sonnet" as const, effort: "high" as const } } : job)
    const { server, html } = yield* opened(crewed, { list: jobs, usual: false })
    const rows = new Map([...html.matchAll(/<li class="job"[^>]*data-job="(\w+)".*?(?=<li class="job"|<\/section>)/gs)].map(([row, id]) => [id!, row]))
    expect([...rows.keys()]).toEqual(["commander", "builder", "tester", "reviewer"])
    expect([...rows].map(([id, row]) => [id, /role="switch"[^>]*aria-checked="(\w+)"/.exec(row)?.[1], row.includes("Commander decides")]))
      .toEqual([["commander", undefined, false], ["builder", "true", true], ["tester", "true", false], ["reviewer", "false", true]])
    // Its first form sends the model and the effort that its closed menu says.
    const sends = (id: string) => [...rows.get(id)!.matchAll(/<input[^>]* name="(intent|job|model|effort)" value="([^"]*)"[^>]*>/g)].filter(([input]) => !input.includes('type="radio"') || / checked/.test(input)).map(([, name, value]) => `${name}=${value}`)
    expect(sends("builder").slice(0, 4)).toEqual(["job=builder", "intent=setJob", "model=sonnet", "effort=high"])
    expect(sends("tester").slice(0, 4)).toEqual(["job=tester", "intent=setJob", "model=claude-sonnet-5-6", "effort=medium"])
    // One that the commander decides has no effort of its own.
    expect(sends("reviewer").slice(0, 4)).toEqual(["job=reviewer", "intent=setJob", "model=commander", "job=reviewer"])
    const words = (id: string) => rows.get(id)!.replace(/<[^>]*>/g, "")
    expect(words("builder")).toMatch(/form, still on Haiku.*next, waiting/)
    expect(words("tester")).toContain("tests")
    expect(html).toContain("Keep for new conversations")
    expect((yield* server.submit("/t/a1?panel=crew", "setJob", { thread: "a1", job: "tester", on: "off" })).status).toBe(303)
    expect((yield* server.submit("/t/a1?panel=crew", "keepCrew", { thread: "a1" })).status).toBe(303)
    expect(changed).toEqual([{ thread: "a1", job: "tester", on: "off" }, { thread: "a1" }])

    const alone = yield* opened([], { list: builtInJobs, usual: true })
    expect(alone.html).toContain("The commander works alone until it starts somebody.")
    expect(alone.html).not.toContain("Keep for new conversations")
    expect((yield* opened(crewed, { list: jobs, usual: false }, "sidebar")).html).not.toContain("Who works on this")
  }),
)

it.effect("opens the form of a job by its address, and keeps what was typed after a refusal, without JavaScript", () =>
  Effect.gen(function* () {
    const own = { id: "own-1", name: "Design check", does: "Compare\nit.", on: true, may: "read" as const, starts: "merge" as const }
    const changed: Array<unknown> = []
    const actions = [
      ServerActions.bind(threadPage, "saveJob", saveJob, ({ input }) => input.name === "Tester" ? Effect.fail({ name: "Taken." }) : Effect.sync(() => { changed.push(input); return "a1" }),
        { redirect: (id: string) => `/t/${id}?panel=crew`, fields: ["thread", "job", "name", "does", "may", "starts", "model", "effort"] }),
      ServerActions.bind(threadPage, "dropJob", dropJob, ({ input }) => Effect.sync(() => { changed.push(input); return "a1" }), { redirect: (id: string) => `/t/${id}?panel=crew`, fields: ["thread", "job"] }),
    ]
    const read = Thread.toLayer(() => Effect.succeed({ layout: "sides" as const, project: "demo", providers: { claude: true, codex: false }, beside: null, jobs: { list: [...builtInJobs, own], usual: false }, crew: null, ...thread, place: checkout, asked: { _tag: "Words" as const, text: "" }, others: [], exchanges: [], asking: [], crewed: [], line: [], passed: [], latest: "", queued: [] }))
    const server = yield* Testing.server(app, { ...options, services: Layer.merge(fakeThreads(new Set(), thread, () => false, { layout: "sides", threads: [thread] }), read), actions })
    const at = (path: string) => Effect.flatMap(server.fetch(path), (response) => Effect.promise(() => response.text()))
    const list = yield* at("/t/a1?panel=crew")
    expect(list).toMatch(/href="[^"]*job=own-1"[^>]*>Design check</)
    expect(list).toMatch(/href="[^"]*job=new"/)
    expect(list).not.toContain("Add to this crew")
    expect(list).not.toMatch(/href="[^"]*job=tester"/)
    expect(yield* at("/t/a1?panel=crew&job=new")).toContain("Add to this crew")
    expect(yield* at("/t/a1?panel=crew&job=tester")).not.toContain('name="does"')
    const form = yield* at("/t/a1?panel=crew&job=own-1")
    expect(form).toMatch(/name="does"[^>]*>Compare\nit\.</)
    expect(form).toContain("Delete")
    const sent = { thread: "a1", name: "Tester", does: "Mine <b>", may: "change", starts: "builders", model: "commander" }
    const refused = yield* server.submit("/t/a1?panel=crew&job=new", "saveJob", sent)
    expect(refused.status).toBe(422)
    const again = yield* Effect.promise(() => refused.text())
    expect(again).toContain("Taken.")
    expect(again).toMatch(/name="does"[^>]*>Mine &lt;b/)
    expect((yield* server.submit("/t/a1?panel=crew&job=new", "saveJob", { ...sent, name: "Mine" })).status).toBe(303)
    expect((yield* server.submit("/t/a1?panel=crew&job=own-1", "dropJob", { thread: "a1", job: "own-1" })).status).toBe(303)
    expect(changed).toEqual([{ ...sent, name: "Mine" }, { thread: "a1", job: "own-1" }])
  }),
)

it.effect("opens a new conversation at its crew without a sidebar, whose jobs go with its first message, and then at Now", () =>
  Effect.gen(function* () {
    const sent: Array<unknown> = []
    const actions = ServerActions.forPage(newThread, {
      start: ({ input }) => Effect.sync(() => { sent.push(input.crew); return "a1" }),
      keepJobs: ({ input }) => Effect.sync(() => void sent.push(input.crew)),
    }, { start: { redirect: (id: string) => app.href(threadPage, { id }) } })
    const opened = Effect.fnUntraced(function* (path: string, layout: "sides" | "sidebar" = "sides") {
      const server = yield* Testing.server(app, { ...options, services: fakeThreads(new Set(), thread, () => false, { layout, threads: [thread] }), actions })
      return { server, html: yield* Effect.flatMap(server.fetch(path), (response) => Effect.promise(() => response.text())) }
    })
    const tabsOf = (html: string) => [.../<nav class="tabs" aria-label="Crew view".*?<\/nav>/s.exec(html)![0].matchAll(/<a ([^>]*)>.*?<\/a>/gs)]
      .map(([link, attrs]) => link.replace(/<[^>]*>/g, "") + (attrs!.includes('aria-disabled="true"') && !attrs!.includes("href") ? " off" : "") + (attrs!.includes("aria-current") ? " open" : ""))
    const { server, html } = yield* opened("/?new=1")
    expect(tabsOf(html)).toEqual(["Now off", "History off", "Changes off", "Crew open"])
    expect(html).toContain("Your usual crew")
    expect(html).not.toMatch(/Keep for new conversations|<aside[^>]*class="changes"/)
    // Nothing was changed, so the server takes the usual crew, also without JavaScript.
    expect(html).not.toContain('name="crew"')
    const message = { prompt: "Go", mode: "build", model: "sonnet", effort: "high" }
    const begun = yield* server.submit("/?new=1", "start", message)
    expect([begun.status, begun.headers.get("location")]).toEqual([303, "/t/a1"])
    const crew = builtInJobs.map((job) => ({ ...job, on: false }))
    yield* server.submit("/?new=1", "start", { ...message, crew: JSON.stringify(crew) })
    expect((yield* server.submit("/?new=1", "keepJobs", { crew: JSON.stringify(crew) })).status).toBe(303)
    expect(sent).toEqual([undefined, crew, crew])
    expect((yield* opened("/?new=1", "sidebar")).html).not.toMatch(/Who works on this|New conversation|What should they build/)

    const read = Thread.toLayer(() => Effect.succeed({ layout: "sides" as const, project: "demo", providers: { claude: true, codex: false }, beside: null, jobs: { list: builtInJobs, usual: true }, crew: null, ...thread, place: checkout, asked: { _tag: "Words" as const, text: "" }, others: [], exchanges: [], asking: [], crewed: [], line: [], passed: [], latest: "", queued: [] }))
    const after = yield* Testing.server(app, { ...options, services: Layer.merge(fakeThreads(new Set(), thread, () => false, { layout: "sides", threads: [thread] }), read) })
    const pageOf = (path: string) => Effect.flatMap(after.fetch(path), (response) => Effect.promise(() => response.text()))
    const now = yield* pageOf("/t/a1")
    expect(tabsOf(now)).toEqual(["Now open", "History off", "Changes", "Crew"])
    expect(now).toContain("No helpers so far")
    expect(now).not.toMatch(/<aside[^>]*class="changes"/)
    expect(tabsOf(yield* pageOf("/t/a1?panel=changes"))).toEqual(["Now", "History off", "Changes open", "Crew"])
  }),
)

it.effect("tells in History who works, and says each outcome in words beside its mark", () =>
  Effect.gen(function* () {
    const now = 10_000_000
    const helper = (id: string, more: Partial<ThreadSummary> = {}): ThreadSummary => ({ ...thread, id, title: id, parent: "a1", ...more })
    const helpers = [helper("works", { state: "running", began: now - 120_000, preview: "Reading" }), helper("checked", { state: "running", began: now - 60_000, worktree: { branch: "b", state: "merging" } }), helper("fell")]
    const at = { at: now - 180_000, open: { thread: "a1", turn: 1 } }
    const events = [{ ...at, kind: "started" as const, by: "a1", to: ["works", "checked", "fell"] }, { ...at, kind: "held" as const, by: "fell", to: [], text: "Tests failed", times: 3 }]
    const historyOf = Effect.fnUntraced(function* (standing: ReadonlyArray<ThreadSummary>, happened: ReadonlyArray<CrewEvent> = events) {
      const read = Thread.toLayer(() => Effect.succeed({ layout: "sides" as const, project: "demo", providers: { claude: true, codex: false }, beside: null, crew: { now, lead: thread, helpers: standing, doing: { works: "Running npm test" }, events: happened, plan: [] }, ...thread, place: checkout, asked: { _tag: "Words" as const, text: "" }, others: [], exchanges: [], asking: [], crewed: [], line: [], passed: [], latest: "", queued: [] }))
      const server = yield* Testing.server(app, { ...options, services: Layer.merge(fakeThreads(), read) })
      const html = yield* Effect.flatMap(server.fetch("/t/a1?panel=history"), (response) => Effect.promise(() => response.text()))
      const history = /<section[^>]*aria-label="Crew history".*?<\/section>/s.exec(html)![0]
      // Without the drawings, which a screen reader skips.
      return [...history.replace(/<svg[^>]*aria-hidden="true".*?<\/svg>/gs, "").matchAll(/<li.*?<\/li>/gs)].map(([row]) => row.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().replace(/( \d+ \w+,)? \d\d:\d\d$/, ""))
    })
    expect(yield* historyOf(helpers)).toEqual(["1 working", "1 waiting", "1 failed check",
      "Working", "works Running npm test 2 min so far",
      "Earlier", "checked Running the checks 1 min so far Now", "fell Not merged, tests failed, 3 times in a row", "Commander Started works, checked and fell"])
    // Only a question that is still open says so.
    const asked = { ...at, kind: "question" as const, by: "fell", to: ["works"], text: "Which port?" }
    const told = (standing: ReadonlyArray<ThreadSummary>) => Effect.map(historyOf(standing, [...events, asked]), (rows) => rows.find((row) => row.includes("Asked")))
    expect(yield* told([helpers[0]!, { ...helpers[2]!, pulse: { now, bars: "", count: 0, health: { word: "Waiting", reason: "For works" } } }])).toMatch(/^fell Asked works , still waiting for the answer .*Which port\?$/)
    expect(yield* told(helpers)).not.toContain("still")
    // Without anyone at work there are no groups.
    expect(yield* historyOf(helpers.slice(2))).toEqual(["1 failed check", "fell Not merged, tests failed, 3 times in a row", "Commander Started A deleted thread, A deleted thread and fell"])
  }),
)
