import { expect, it } from "@effect/vitest"
import { tabsOf } from "./groups"
import { changedBy, distance, canCheckAgain, firstOf, headlineOf, heldBefore, holdOf, mainView, mergeWords, placed, standsOf, resultFor, sinceOf, stillWords, unchecked, unpushedWords } from "./main"
import { thread as plain } from "../testing/threads.fake"
import type { Conversation, FileChange, HelperChanges, Piece, ThreadSummary } from "./threads"

const conversation = (more: Partial<Conversation> = {}): Conversation => ({ branch: "a-branch", target: "main", state: "ready", head: "h", ahead: 6, behind: 1, tries: 0, merges: [], left: [], ...more })

it("says how far a branch is from the main one", () => {
  expect(distance({ ahead: 6, behind: 1 }, "main")).toBe("6 commits ahead of main, 1 behind")
  expect(distance({ ahead: 1, behind: 0 }, "trunk")).toBe("1 commit ahead of trunk")
  expect(distance({ ahead: 0, behind: 0 }, "main")).toBe("Even with main")
  expect(distance({ ahead: 0, behind: 2 }, "main")).toBe("0 commits ahead of main, 2 behind")
  expect(distance({}, "main")).toBe("")
})

it("says in a few words why work is held back", () => {
  expect(holdOf("It conflicts with main in src/diff.ts. The conflict markers are in its worktree: resolve them.")).toEqual({ why: "Conflict with main in src/diff.ts" })
  expect(holdOf("It conflicts with main in a.ts, b.ts.")).toEqual({ why: "Conflict with main in a.ts, b.ts" })
  expect(holdOf("`npm test` failed:\n> x\nerror TS1: No.")).toEqual({ why: "Tests failed", line: "error TS1: No." })
  expect(holdOf("It was stopped.")).toEqual({ why: "It was stopped", line: undefined })
})

it("says why a conversation can't be merged, or what the merge does", () => {
  const words = (more: Partial<Conversation>, files = 5, crewed = true, left: ReadonlyArray<string> = []) => mergeWords(conversation(more), "main", { files, crewed, left })
  expect(words({ state: "working" })).toBe("5 files changed by this conversation. You can merge once the crew is done.")
  expect(words({ state: "working" }, 1, false)).toBe("1 file changed by this conversation. You can merge once it is done.")
  expect(words({ state: "working", ahead: undefined }, 0)).toBe("Reading its branch…")
  expect(words({ state: "ready" }, 5, true, ["One", "Two", "Three"])).toBe("5 files changed by this conversation. The checks passed on its branch. Not in it: the work of One, Two and Three.")
  expect(words({ state: "held", why: "It conflicts with main in src/diff.ts." })).toContain("You can't merge it yet. Conflict with main in src/diff.ts.")
  expect(words({ state: "merged" }, 0)).toBe("Everything it changed is on main.")
  expect(words({ state: "unchanged" }, 0)).toBe("There is nothing to merge.")
  expect(words({ state: "ready", away: true })).toContain("You put it away.")
})

it("offers to check a conversation again only when nothing is in the way, and says what is", () => {
  const held = { state: "held", clean: true, tries: 3, checkedAt: 1, why: "`npm test` failed:\nerror TS1: No." } as const
  const can = (more: Partial<Conversation>, lead: Partial<ThreadSummary> = {}, helpers: ReadonlyArray<ThreadSummary> = []) => canCheckAgain({ ...plain, conversation: conversation({ ...held, ...more }), ...lead }, helpers)
  const ask = { question: "Which?", recommended: "A", others: [] }
  expect([can({}), can({ why: "It was stopped." }), can({ why: "It conflicts with main in a.ts." }), can({ why: unchecked, away: true })]).toEqual([true, true, true, true])
  expect([can({ clean: false }), can({ clean: undefined }), can({ left: ["h"] }), can({ ahead: 0 }), can({ ahead: undefined }), can({ head: undefined }), can({ why: unchecked }), can({}, { ask }), can({}, {}, [{ ...plain, ask }]), can({ state: "merging" }), can({ state: "ready" })])
    .toEqual(Array(11).fill(false))
  const words = (more: Partial<Conversation>, again = false) => mergeWords(conversation({ ...held, ...more }), "main", { files: 0, crewed: true, left: [], again })
  expect(words({}, true)).toBe("The checks run again, and it is merged if they pass. Last time the tests failed. error TS1: No.")
  expect(words({ clean: false })).toBe("You can't merge it yet. Tests failed. error TS1: No. Its worktree also has changes that aren't committed.")
  expect(words({ clean: false, why: "It conflicts with main in a.ts." })).toBe("You can't merge it yet. Conflict with main in a.ts.")
  expect(words({ state: "merging", why: undefined })).toBe("The checks are running on its branch again. It is merged once they pass.")
  expect(words({ state: "merging", why: "It waits until another conversation is merged." })).toBe("It waits until another conversation is merged. Then the checks run again, and it is merged if they pass.")
  expect(words({ state: "merging", tries: 0, why: undefined })).toBe("It is being merged. If main has moved, the checks run again first.")
})

it("says why a conversation was held back as a sentence, whatever the reason", () => {
  expect([
    "`npm run typecheck` failed:\nerror TS1: No.", "`npm test` did not finish in 10 minutes.", "`make check` failed:\n", "It conflicts with main in a.ts, b.ts. The conflict markers are in its worktree: resolve them.",
    "It was stopped.", "Its last turn failed.", unchecked, "It has changes that aren't committed. Commit them, or undo them.", "It has a merge that isn't finished. Run git commit in its worktree.",
    "Its worktree isn't on its own branch, x, but at commit 1234567. If that", 'The work of "Form" (thread 1) isn\'t in this conversation yet. It conflicts.', "fatal: bad object", undefined,
  ].map(heldBefore)).toEqual([
    "Last time the type check failed. error TS1: No.", "Last time the tests didn't finish.", "Last time make check failed.", "Last time it conflicted with main in a.ts, b.ts.",
    "It was stopped.", "Its last turn failed.", "It hasn't been checked yet.", "Last time it had changes that weren't committed.", "Last time it had a merge that wasn't finished.",
    "Last time its worktree wasn't on its own branch.", "Last time a helper's work wasn't in it.", "This held it back: fatal: bad object.", "It wasn't ready before.",
  ])
})

it("says once whose work was left out, and on which branch", () => {
  const why = 'The work of "Form" and "Tests" isn\'t in this conversation. It is on builder/1234abcd and builder/5678abcd. Ask for it here, or put this conversation away.'
  expect(holdOf(why)).toEqual({ why: "A helper's work isn't in it", line: 'On builder/1234abcd and builder/5678abcd: "Form" and "Tests"' })
  expect(mergeWords(conversation({ state: "held", ahead: 0, why, left: ["a", "b"] }), "main", { files: 0, crewed: true, left: ["Form", "Tests"] })).toBe("You can't merge it yet. " + why)
})

it("names the helper that changed a file, or how many did", () => {
  expect([changedBy([]), changedBy(["Form"]), changedBy(["Form", "Tests"])]).toEqual(["", "Form", "2 helpers"])
})

it("marks a conversation that nobody works on, and never says that one is over which has work left", () => {
  const over = { state: "merged", ahead: 0, loose: [], merges: [{ commit: "c", at: 1, on: true }] } as const
  const mark = (more: Partial<Conversation>, lead: Partial<ThreadSummary> = {}, helper?: Partial<ThreadSummary>) => {
    const threads = [{ ...plain, id: "lead", conversation: conversation(more), ...lead }, ...(helper ? [{ ...plain, id: "help", parent: "lead", ...helper }] : [])]
    const stands = standsOf(tabsOf(threads.map((thread) => ({ thread })))[0]!, "trunk")
    return stands && `${stands.mark}: ${stands.words}`
  }
  expect(mark({ state: "ready" })).toBe("waits: Ready to merge")
  expect([mark({ state: "merging", checkedAt: 1 }), mark({ state: "merging", checkedAt: 1, tries: 1 }), mark({ state: "merging", checkedAt: 1, why: "It waits." })]).toEqual(["waits: Merging", "waits: Checking again", "waits: Waits to merge"])
  expect(mark(over)).toBe("done: On trunk")
  expect(mark({ state: "unchanged", ahead: 0, loose: [] })).toBe("done: Done, without changes")
  expect(mark({ state: "held", why: "It conflicts with main in a.ts. Resolve it." })).toBe("fault: Conflict with main in a.ts")
  // Nothing failed while a job of the crew has still to come.
  const needs = (why: string) => mark({ state: "held", why, needs: why })
  expect(needs("Not tested yet. To go on without it, turn off Tester in Crew.")).toBe("waits: Not tested yet")
  expect(needs("Release 2.0 notes hasn't done its part yet. To go on without it, turn off Release 2.0 notes in Crew.")).toBe("waits: Release 2.0 notes hasn't done its part yet")
  expect(needs("Its test failed. It overlaps. To go on without it, turn off Tester in Crew.")).toBe("fault: Its test failed")
  expect(needs("Release 2.0 notes failed 2 times in a row. The doc hasn't done its part yet. To go on without it, turn off Release 2.0 notes in Crew.")).toBe("fault: Release 2.0 notes failed 2 times in a row")
  expect(mark({ state: "held", why: "It was stopped." }, { state: "stopped" })).toBe("stopped: Stopped")
  expect(mark({ state: "ready" }, { state: "failed" })).toBe("fault: Its last turn failed")
  // What is left of its work.
  expect(mark({ ...over, loose: ["help"] })).toBe("fault: Not merged")
  expect(mark({ ...over, ahead: 1 })).toBeUndefined()
  // A reset took its merge away.
  expect(mark({ ...over, merges: [...over.merges, { commit: "d", at: 2, on: false }] })).toBeUndefined()
  // It was merged again after that.
  expect(mark({ ...over, merges: [{ commit: "b", at: 0, on: false }, ...over.merges] })).toBe("done: On trunk")
  expect(mark({ ...over, ahead: 1, merges: [{ commit: "b", at: 0, on: false }, ...over.merges] })).toBeUndefined()
  // Git hasn't said enough.
  expect(mark({ ...over, loose: undefined })).toBeUndefined()
  expect(mark({ ...over, ahead: undefined })).toBeUndefined()
  expect(mark({ ...over, merges: [{ commit: "c", at: 1 }] })).toBeUndefined()
  expect(mark({ state: "held", why: unchecked })).toBeUndefined()
  expect(mark({ state: "working" }, { state: "stopped" })).toBeUndefined()
  // Somebody works or asks, or the person put it away.
  expect(mark(over, { state: "running" })).toBeUndefined()
  expect(mark(over, {}, { state: "running" })).toBeUndefined()
  expect(mark({ state: "checking" })).toBeUndefined()
  expect(mark({ state: "ready" }, { ask: { question: "Which?", recommended: "A", others: [] } })).toBeUndefined()
  expect(mark({ state: "ready", away: true })).toBeUndefined()
  expect(mark(over, { conversation: undefined })).toBeUndefined()
})

// ---------------------------------------------------------------- The view of main

const now = new Date(2026, 11, 23, 12, 0).getTime()
const at = (hour: number, daysBefore = 0) => new Date(2026, 11, 23 - daysBefore, hour, 5).getTime()
let started = 0
const thread = (id: string, more: Partial<ThreadSummary> = {}): ThreadSummary => ({ id, prompt: id, title: id, latest: id, turns: 1, state: "done", mode: "build", model: "sonnet", created: ++started, updated: at(11), ...more })
const lead = (id: string, state: Conversation["state"], more: Partial<Conversation> = {}, summary: Partial<ThreadSummary> = {}) =>
  thread(id, { conversation: conversation({ state, added: 5, removed: 2, ...more }), ...summary })
const gone = { ahead: 0, behind: 0, added: 0, removed: 0 }
const helper = (id: string, parent: string, more: Partial<ThreadSummary> = {}) => thread(id, { parent, worktree: { branch: "builder/" + id, state: "merged" }, ...more })
const file: FileChange = { path: "a.ts", added: 3, removed: 1, cut: false, lines: [] }
const piece = (more: Partial<Piece> = {}): Piece => ({ commit: "abc1234", at: at(9), on: true, added: 3, removed: 1, ...more })
const view = (threads: ReadonlyArray<ThreadSummary>, builders: ReadonlyArray<HelperChanges> = [], own = false) => mainView({ threads, builders, main: "main", now, own })
const ids = (rows: ReadonlyArray<{ readonly thread: ThreadSummary }>) => rows.map(({ thread }) => thread.id)
const ask = { question: "Keep it?", recommended: "Yes", others: ["No"] }

it("puts what can be merged first, then what waits longest, and never moves the rest", () => {
  const threads = [
    lead("conflict", "held", { why: "It conflicts with main in src/diff.ts.", checkedAt: at(18, 1) }), lead("asks", "held", { why: "It asks you something." }, { ask, askedAt: at(11) }),
    lead("ready", "ready"), lead("works", "working", {}, { state: "running" }), lead("checks", "checking"), lead("stopped", "held", { why: "It was stopped." }, { state: "stopped", stopped: { by: "person", at: at(10) } }), lead("merging", "merging", { checkedAt: at(10) }),
  ]
  const { headline, waiting, going } = view(threads)
  expect(headline).toBe("7 conversations aren't on main, and 5 of them wait for you.")
  expect(ids(waiting)).toEqual(["ready", "merging", "conflict", "asks", "stopped"])
  expect(ids(going)).toEqual(["works", "checks"])
  expect(ids(view([...threads].reverse()).waiting)).toEqual(ids(waiting))
  expect(waiting.map(({ state, why, action, mark }) => [state, why, action, mark])).toEqual([
    ["Ready to merge", "The checks passed on its branch", "merge", "ready"],
    ["Merging", "If main has moved, the checks run again first", "merge", "ready"],
    ["Conflict with main in src/diff.ts", "Since yesterday, 18:05", "pick", "fault"],
    ["Keep it?", "Asked at 11:05", "answer", "question"],
    ["Stopped", "Since 10:05", "pick", "stopped"],
  ])
  expect(going.every(({ action }) => action === undefined)).toBe(true)
})

it("keeps one that is checked again in its place, with what comes of it", () => {
  const held = { clean: true, tries: 3, checkedAt: at(9), why: "It conflicts with main in src/diff.ts." }
  const rows = (more: object) => view([lead("ready", "ready"), lead("again", "held", { ...held, ...more }), lead("dirty", "held", { ...held, clean: false })]).waiting.map(({ thread, state, action, again }) => [thread.id, state, action, again])
  const conflict = "Conflict with main in src/diff.ts"
  const others = [["ready", "Ready to merge", "merge", false], ["dirty", conflict, "pick", false]]
  expect(rows({})).toEqual(expect.arrayContaining([...others, ["again", conflict, "pick", true]]))
  expect(rows({ state: "merging", why: undefined })).toEqual(rows({}).map((row) => row[0] === "again" ? ["again", "Checking again", "merge", false] : row))
})

it("keeps the rows of a queue where they are, and says which one is merged now", () => {
  const names = Array.from({ length: 12 }, (_, i) => "c" + i)
  const rows = (states: ReadonlyArray<object>) => view(names.map((name, i) => lead(name, "ready", { checkedAt: at(9), ...states[i] }))).waiting
  const queue = names.map((_, i) => i === 3 ? { state: "merging" } : { state: "merging", why: "It waits until another conversation is merged." })
  started = 0
  const before = ids(rows([]))
  started = 0
  const during = rows(queue)
  expect(ids(during)).toEqual(before)
  expect(during.map(({ thread, state }) => [thread.id, state])).toEqual(before.map((id) => [id, id === "c3" ? "Merging" : "Waits to merge"]))
})

it("has one whose turn just ended on its way, never as something to pick up", () => {
  const between = { checkedAt: at(9), tries: 1, why: undefined }
  const { waiting, going, headline } = view([lead("ended", "working"), lead("tries", "working", between), lead("stopped", "working", {}, { state: "stopped" })])
  expect(ids(waiting)).toEqual(["stopped"])
  expect(going.map(({ state, fault, action }) => [state, fault, action])).toEqual([["Working", false, undefined], ["Working", false, undefined]])
  expect(headline).toBe("3 conversations aren't on main, and 1 of them waits for you.")
})

it("lists a new conversation from its first moment, before it changed anything", () => {
  const threads = [
    lead("new", "working", gone, { state: "running" }), lead("asks", "unchanged", gone, { ask, askedAt: at(11) }),
    lead("crew", "unchanged", gone), helper("h", "crew", { state: "running" }), lead("more", "working", { ...gone, merges: [{ commit: "c", at: at(9), on: true }] }, { state: "running" }),
    lead("over", "unchanged", gone), thread("old", { state: "running" }),
  ]
  const { headline, waiting, going, none, today } = view(threads)
  expect(going.map(({ thread, state, action }) => [thread.id, state, action])).toEqual([["new", "Working", undefined], ["crew", "Working", undefined], ["more", "Working", undefined]])
  expect(waiting).toMatchObject([{ about: "Done at 11:05", state: "Keep it?", action: "answer" }])
  expect(headline).toBe("4 conversations aren't on main, and 1 of them waits for you.")
  expect(none.map(({ id }) => id)).toEqual(["over"])
  expect(ids(today)).toEqual(["more"])
})

it("keeps every row in its place under the pointer, whatever becomes of it", () => {
  const all = (states: Readonly<Record<string, Conversation["state"]>>, more: Readonly<Record<string, Partial<Conversation>>> = {}) => {
    started = 0
    const threads = Object.entries(states).map(([id, state]) => lead(id, state, { ...(state === "merged" && gone), ...more[id] }))
    return { threads, view: view(threads) }
  }
  const first = all({ a: "ready", b: "ready", c: "ready", d: "ready", e: "working" })
  const places = placed(first.view, undefined, first.threads, "main")
  expect([ids(places.waiting), ids(places.going)]).toEqual([ids(first.view.waiting), ["e"]])
  // One is merged, one put away, one deleted, one is checked, one gets ready, and a new one comes.
  const next = all({ a: "merged", b: "ready", d: "checking", e: "ready", f: "ready" }, { b: { away: true } })
  const now = placed(next.view, places, next.threads, "main")
  expect(ids(now.waiting)).toEqual(ids(places.waiting))
  expect(Object.fromEntries([...now.waiting, ...now.going].map(({ thread, state, action }) => [thread.id, [state, action]]))).toEqual({
    a: ["On main", undefined], b: ["Put away", undefined], c: ["Deleted", undefined], d: ["Checking", undefined], e: ["Ready to merge", "merge"], f: ["Ready to merge", "merge"] })
  expect(ids(now.going)).toEqual(["e", "f"])
  // Once it leaves, everything is where it belongs.
  expect(ids(placed(next.view, undefined, next.threads, "main").waiting).sort()).toEqual(["e", "f"])
})

it("never shows the command that waits for an approval as something to answer here", () => {
  const { waiting } = view([lead("a", "held", {}, { helpers: 0 }), helper("h", "a", { ask: { ...ask, command: "npm publish" }, askedAt: at(9) })])
  expect(waiting).toMatchObject([{ state: "Wants to run a command", action: "answer", asks: "h", mark: "approval" }])
})

it("says how far a crew is, and which helper isn't well", () => {
  const pulse = { health: { word: "In circles", reason: "" } } as ThreadSummary["pulse"]
  const { going } = view([lead("a", "working", {}, { state: "running" }), helper("Form", "a"), helper("Saved", "a", { state: "running", pulse }), helper("Theme", "a", { state: "running" })])
  expect(going).toMatchObject([{ about: "1 of 3 helpers done", state: "Working", why: "Saved is in circles" }])
  const { waiting } = view([lead("b", "ready"), helper("x", "b"), helper("y", "b")], ["x", "y"].map((thread) => ({ thread, files: [file], merged: "abc1234", pieces: [piece({ on: false })] })))
  expect(waiting[0]!.about).toBe("Done at 11:05, 2 pieces of work")
})

it("lists what git still has on the main branch, by day", () => {
  const merge = (hour: number, days: number, on = true, commit = "1234567890") => ({ commit, at: at(hour, days), on, added: 9, removed: 8 })
  const threads = [
    lead("today", "merged", { ...gone, merges: [merge(9, 0)] }), helper("h1", "today"), helper("h2", "today"),
    lead("again", "ready", { merges: [merge(8, 1)] }), lead("twice", "merged", { ...gone, merges: [merge(7, 1), merge(8, 0)] }), lead("old", "merged", { ...gone, merges: [merge(8, 20)] }), lead("older", "merged", { ...gone, merges: [merge(8, 40)] }),
    lead("three", "merged", { ...gone, merges: [merge(8, 3)] }), lead("reset", "held", { why: "It hasn't been checked yet.", merges: [merge(9, 0, false)] }), lead("nothing", "unchanged", gone), lead("nothing2", "unchanged", gone),
  ]
  const found = view(threads, [{ thread: "h1", files: [file], merged: "a", pieces: [piece({ at: at(8) })] }, { thread: "h2", files: [file], merged: "a", pieces: [piece({ at: at(8) }), piece({ at: at(8) })] }])
  expect(found.today.map(({ thread, words, commit }) => [thread.id, words, commit])).toEqual([["today", "2 pieces of work", "1234567"], ["twice", "1 piece of work", "1234567"]])
  expect(found.days.map(({ name, words, rows }) => [name, words, ids(rows)])).toEqual([["Yesterday", "2 conversations", ["again", "twice"]], ["20 Dec", "1 conversation", ["three"]], ["Earlier", "2 conversations", ["old", "older"]]])
  // One that goes on after its merge is on both sides, and one whose merge was taken away only above.
  expect(found.waiting.map(({ thread, why }) => [thread.id, why])).toEqual([["again", "The checks passed on its branch"], ["reset", "Its merge isn't on main any more"]])
  expect(found.none.map(({ id }) => id)).toEqual(["nothing2", "nothing"])
  expect(firstOf(found.none)).toBe("nothing2, and 1 more")
})

it("lists the unmerged work of older threads, and what their helpers merged piece by piece", () => {
  const threads = [thread("old"), helper("held", "old", { worktree: { branch: "b", state: "held", detail: "`npm test` failed:\nerror x" } }), helper("one", "old"), helper("tests", "old", { worktree: undefined }), thread("alone")]
  const found = view(threads, [{ thread: "held", files: [file] }, { thread: "one", files: [file], merged: "b", pieces: [piece({ commit: "a" }), piece({ commit: "b", at: at(10) }), piece({ commit: "c", on: false, at: at(11) })] }, { thread: "tests", files: [file] }])
  expect(found.waiting).toMatchObject([{ state: "Tests failed", why: "held", action: "pick", awayable: false, lines: { added: 3, removed: 1 } }])
  expect(found.today).toMatchObject([{ words: "On main, in 2 pieces", commit: "b", added: 6, removed: 2 }])
  expect(found.none).toEqual([])
})

it("counts work that a merge left out, and leaves what was put away out of the count", () => {
  const found = view([lead("left", "merged", { ...gone, left: ["h"] }), helper("h", "left"), lead("away", "held", { away: true })])
  expect(found.headline).toBe("1 conversation isn't on main, and it waits for you.")
  expect(found.waiting).toMatchObject([{ state: "Not merged", why: "The work of h", action: "pick" }])
  expect(ids(found.away)).toEqual(["away"])
  // Its files are read again only a moment after its merge.
  expect(view([lead("just", "merged", gone)], [{ thread: "just", files: [file] }]).waiting).toEqual([])
  // Git can fail to say where one is. That isn't "on main".
  expect(view([lead("lost", "working", { ahead: undefined, behind: undefined, added: undefined, removed: undefined })]).going).toMatchObject([{ state: "Working" }])
})

it("counts in the headline what isn't on the main branch", () => {
  const words = (waiting: number, going: number, away = 0, own = false) => headlineOf("main", { waiting, going, away, own })
  expect(words(0, 0)).toBe("Everything is on main.")
  expect(words(0, 0, 2)).toBe("Everything is on main, except what you put away.")
  expect(words(0, 0, 0, true)).toBe("Every conversation is on main, but your own changes aren't committed.")
  expect(words(0, 1)).toBe("1 conversation isn't on main.")
  expect(words(1, 3)).toBe("4 conversations aren't on main, and 1 of them waits for you.")
  expect(words(2, 0)).toBe("2 conversations aren't on main, and both of them wait for you.")
  expect(words(3, 0)).toBe("3 conversations aren't on main, and all of them wait for you.")
})

it("says what isn't pushed only when there is a remote", () => {
  expect(unpushedWords({})).toBe("")
  expect(unpushedWords({ unpushed: { merges: 0, commits: 0 } })).toBe("")
  expect(unpushedWords({ unpushed: { merges: 1, commits: 7 } })).toBe("1 merge not pushed")
  expect(unpushedWords({ unpushed: { merges: 0, commits: 2 } })).toBe("2 commits not pushed")
})

it("only waits when a plan ran out, and says when it is back", () => {
  const until = new Date(2099, 0, 5, 16, 40).getTime()
  const held = conversation({ state: "held", why: "The Claude plan ran out.", limit: { provider: "claude", since: 1, until } })
  const lead: ThreadSummary = { ...plain, state: "failed", failure: "Your Claude plan ran out.", inactive: true, conversation: held }
  const now = new Date(2099, 0, 5, 9).getTime()
  expect(standsOf(tabsOf([{ thread: lead }])[0]!, "main", now)).toEqual({ mark: "waits", words: "The Claude plan ran out, back at 16:40" })
  expect(standsOf(tabsOf([{ thread: lead }])[0]!, "main", until)).toEqual({ mark: "waits", words: "The Claude plan ran out. It is back now" })
  expect(mainView({ threads: [lead], builders: [], main: "main", now }).waiting).toMatchObject([{ mark: "ready", state: "The Claude plan ran out, back at 16:40", fault: false }])
  expect(mergeWords(held, "main", { files: 0, crewed: true, left: [] })).toContain("You can't merge it yet. The Claude plan ran out, back on 5 Jan at 16:40.")
})

it("finds what came of a job that had to pass in the turns after it", () => {
  const result = (thread: string, more: object = {}) => ({ thread, turn: 1, ok: true, ...more })
  const helpers = [{ ...plain, id: "t", job: { id: "tester", name: "Tester" } }, { ...plain, id: "r", job: { id: "reviewer", name: "Reviewer" } }]
  const since = sinceOf([{ _tag: "Results", results: [result("t")] }, { _tag: "Results", results: [result("r", { cut: true })] }, { _tag: "Results", results: [result("r", { verdict: { ok: true, text: "Fine" } })] }], 5, [{ at: 4 }])
  expect(resultFor("reviewer", since, helpers)?.verdict?.ok).toBe(true)
  expect(resultFor("axe", since, helpers)).toBeUndefined()
  expect([since.merged, sinceOf([], 5, [{ at: 6 }]).merged]).toEqual([false, true])
  expect(resultFor("reviewer", sinceOf([], 5, []), helpers)).toBeUndefined()
})

it("says why nobody in the line can start, and what to do, only while nobody sees to it", () => {
  const waits = (why: "stuck" | "edits" | "plan" | "works", more: Partial<ThreadSummary> = {}): ThreadSummary => ({ ...plain, id: "b", state: "running", inLine: { place: 1, thread: "a", name: "Form", why }, ...more })
  const words = (helpers: ReadonlyArray<ThreadSummary>, more: Partial<Conversation> = {}, lead: Partial<ThreadSummary> = {}) => stillWords({ lead: { conversation: conversation({ state: "held", ...more }), ...lead }, helpers }, 0)
  const ask = { question: "Which?", recommended: "A", others: [] }
  expect(words([waits("stuck")])).toContain("because the work of “Form” isn't finished. Tell the commander to have it go on")
  expect(words([waits("stuck")], { state: "working" })).toBe("")
  expect(words([waits("works")])).toBe("")
  expect(words([])).toBe("")
  expect(words([waits("edits")], { why: "Its helpers can't start: it has changes that aren't committed: a.txt." })).toBe("Nobody can start: it has changes that aren't committed: a.txt. Tell the commander to put that right.")
  expect(words([waits("stuck")], {}, { ask })).toBe("The commander asks you something. The helpers that wait go on once you have answered.")
  expect(words([waits("stuck"), { ...plain, id: "a", title: "Form", ask }])).toMatch(/^“Form” asks you something/)
  expect(words([waits("stuck"), { ...plain, id: "a", limit: { provider: "claude", since: 0 } }])).toBe("The Claude plan ran out. Tell the commander to try again, or which other model to use.")
})
