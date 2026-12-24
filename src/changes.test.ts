import { Effect } from "effect"
import { expect, it } from "@effect/vitest"
import { Testing } from "@adeptus/core/testing"
import { app } from "./app"
import { changesOf, countedIn, sharedWords } from "./screens/changes/changes"
import { connectWords } from "./screens/connect/plans"
import { options } from "./app.server"
import { checkout, fakeThreads, thread } from "./testing/threads.fake"
import { joined } from "./server/turns/threads.server"
import type { FileChange, HelperChanges, ThreadSummary } from "./model/threads"

const file = (path: string, added = 1): FileChange => ({ path, added, removed: 0, cut: false, lines: [] })
const helper = (id: string, more: Partial<ThreadSummary> = {}): ThreadSummary => ({ ...thread, id, title: "Helper " + id, parent: "a1", apart: true, ...more })
const works = helper("w1", { state: "running", created: 1, worktree: { branch: "builder/w1", state: "working" } })
const merged = helper("m1", { created: 3, worktree: { branch: "builder/m1", state: "merged", detail: "abc1234" } })
const tests = helper("t1", { created: 2 })
const threads = [thread, merged, tests, works]
const builders: ReadonlyArray<HelperChanges> = [
  { thread: "m1", files: [file("src/a.ts", 5), file("src/b.ts", 2)], merged: "abc1234" }, { thread: "w1", files: [file("src/a.ts", 3)] }, { thread: "t1", files: [] }]
const all = { threads, builders, read: true }

it("lists a commander's helpers that changed files, and gives a helper its own", () => {
  const crew = changesOf("a1", all)
  expect(crew.of === "crew" && crew.helpers.map(({ thread }) => thread.id)).toEqual(["w1", "m1"])
  expect(countedIn(crew).reduce((sum, { added }) => sum + added, 0)).toBe(10)
  expect(changesOf("m1", all)).toMatchObject({ of: "helper", changes: { merged: "abc1234" }, unread: false })
  expect(changesOf("w1", { ...all, builders: [], read: false })).toMatchObject({ of: "helper", unread: true })
  // Without helpers a thread works in the main checkout, whose files never count as its own.
  for (const id of ["a1", undefined]) expect(countedIn(changesOf(id, { ...all, threads: [thread] }))).toEqual([])
  expect(changesOf("a1", { ...all, threads: [thread] })).toEqual({ of: "checkout" })
})

const branched: ThreadSummary = { ...thread, apart: true, conversation: { branch: "ship-it", target: "main", state: "ready", head: "abc", ahead: 2, behind: 0, tries: 0, merges: [], left: [] } }
const branch = { threads: [branched, helper("w1"), helper("w2"), helper("r1", { apart: undefined, shares: "a1" }), helper("r2", { apart: undefined, shares: "a1", state: "stopped", aside: { at: 0 } })], read: true,
  builders: [{ thread: "a1", files: [file("a.ts", 3), file("b.ts"), file("mine.ts")], by: { "a.ts": ["w1"], "b.ts": ["w1", "w2"] } }, { thread: "w1", files: [file("a.ts", 9)] }] }

it("gives a conversation with a branch all that is on it, and a helper that shares its folder nothing", () => {
  const shown = changesOf("a1", branch)
  expect(shown.of === "conversation" && Object.entries(shown.by).map(([path, by]) => [path, by.map(({ id }) => id)])).toEqual([["a.ts", ["w1"]], ["b.ts", ["w1", "w2"]]])
  // The helpers' own counts would add the same lines again.
  expect(countedIn(shown).reduce((sum, { added }) => sum + added, 0)).toBe(5)
  expect(changesOf("w1", branch)).toMatchObject({ of: "helper", changes: { files: [{ added: 9 }] } })
  const shares = changesOf("r1", branch)
  expect(shares).toMatchObject({ of: "shares", lead: { id: "a1" } })
  expect(countedIn(shares)).toEqual([])
})

it.effect("draws a conversation's branch with its merge, and who changed each file", () =>
  Effect.gen(function* () {
    const read = (id: string, conversation = branched.conversation) => Effect.gen(function* () {
      const threads = branch.threads.map((thread) => thread.id === "a1" ? { ...branched, conversation } : thread)
      const server = yield* Testing.server(app, { ...options, services: fakeThreads(new Set(), threads.find((thread) => thread.id === id), () => false, { layout: "sidebar", threads, builders: branch.builders }) })
      const html = yield* Effect.flatMap(server.fetch(`/t/${id}?panel=changes`), (response) => Effect.promise(() => response.text()))
      return /<aside[^>]*class="changes".*?<\/aside>/s.exec(html)![0]
    })
    const button = (html: string) => /<button[^>]*value="merge"[^>]*>/.exec(html)![0]
    const ready = yield* read("a1")
    expect(ready).toContain("2 commits ahead of main")
    expect([...ready.matchAll(/class="by"[^>]*>([^<]+)</g)].map(([, by]) => by)).toEqual(["Helper w1", "2 helpers", "Helper w1"])
    expect(ready).toMatch(/name="thread" value="a1".*name="head" value="abc"/s)
    expect(button(ready)).not.toMatch(/ (aria-)?disabled/)
    // The main folder's files are nobody's here.
    expect(ready).not.toMatch(/value="commit"|uncommitted|src\/app\.ts/)
    const held = yield* read("a1", { ...branched.conversation!, state: "held", why: "It conflicts with main in a.ts." })
    expect(button(held)).toMatch(/ aria-disabled="true"/)
    expect(held).toContain("Conflict with main in a.ts.")
    const shares = yield* read("r1")
    expect(shares).toContain("works in its commander's folder")
    expect(shares).not.toMatch(/value="(commit|merge)"|src\/app\.ts/)
    expect(yield* read("r2")).toContain("Its work was set aside")
  }))

it("adds up what several merges changed in one file", () => {
  const line = { sign: "+" as const, code: "x" }
  const [a, b] = joined([{ commit: "one", files: [{ ...file("a"), lines: [line], created: true }] }, { commit: "two", files: [{ ...file("a", 4), lines: [line] }, file("b")] }])
  expect(a).toMatchObject({ path: "a", added: 5, created: true })
  expect(a!.lines.map(({ code }) => code)).toEqual(["Merged as one", "x", "Merged as two", "x"])
  expect(b!.path).toBe("b")
})

it.effect("draws whose changes they are, and where each thread works", () =>
  Effect.gen(function* () {
    const read = (path: string, layout: "sidebar" | "sides" = "sidebar", current = thread, changed = builders) => Effect.gen(function* () {
      const server = yield* Testing.server(app, { ...options, services: fakeThreads(new Set(), current, () => false, { layout, threads, builders: changed }) })
      return yield* Effect.flatMap(server.fetch(path), (response) => Effect.promise(() => response.text()))
    })
    const panel = (html: string) => /<aside[^>]*class="changes".*?<\/aside>/s.exec(html)![0]
    const lead = panel(yield* read("/t/a1?panel=changes"))
    expect([...lead.matchAll(/class="helper-changes" href="([^"]+)"/g)].map(([, href]) => href)).toEqual(["/t/w1?panel=changes", "/t/m1?panel=changes"])
    // The shared files are one folded line, with the form that commits them inside it.
    expect(lead).toMatch(/<details(?![^>]* open)[^>]*><summary.*?1 uncommitted file on main, shared by all threads here.*?value="commit".*?<\/details>/s)
    const own = panel(yield* read("/t/m1?panel=changes", "sidebar", merged))
    expect(own).toContain("Diff of src/b.ts")
    expect(own).toContain("Merged as abc1234.")
    expect(own).not.toMatch(/Not read yet|value="commit"|shared by/)
    // The form counts one file without "All".
    expect(lead).toMatch(/<small[^>]*>1 file<\/small>/)
    // A merge that git forgot isn't a helper without changes.
    const forgotten = panel(yield* read("/t/m1?panel=changes", "sidebar", merged, [{ thread: "m1", files: [], lost: true }]))
    expect(forgotten).toContain("Git no longer knows what this merge changed.")
    expect(forgotten).not.toContain("No changes")
    for (const layout of ["sidebar", "sides"] as const) {
      expect(yield* read("/t/a1", layout)).toMatch(/class="place" title="\/demo".*?>main<\/span><span>Main checkout</s)
      expect(yield* read("/t/m1?manage=rename", layout, merged)).toMatch(/class="place" title="\/demo\/w\/m1".*?>builder\/m1<\/span><span>Own worktree</s)
    }
    expect(yield* read("/t/a1")).toContain('aria-label="Changes, 2 files"')
  }))

it.effect("asks on New thread only for a plan that isn't connected", () =>
  Effect.gen(function* () {
    expect(connectWords({})).toEqual([])
    expect(connectWords({ claude: "connected", codex: "connected" })).toEqual([])
    expect(connectWords({ claude: "connected", codex: "disconnected" })).toEqual(["Connect your ChatGPT plan"])
    expect(connectWords({ claude: "disconnected" })).toEqual(["Connect your Claude plan"])
    expect(connectWords({ claude: "disconnected", codex: "missing" })).toEqual(["Connect your Claude and ChatGPT plans"])
    for (const [plans, shows] of [[{}, false], [{ claude: "connected", codex: "connected" }, false], [{ claude: "connected", codex: "disconnected" }, true]] as const) {
      const server = yield* Testing.server(app, { ...options, services: fakeThreads(new Set(), thread, () => false, { layout: "sidebar", threads, plans }) })
      const html = yield* Effect.flatMap(server.fetch("/?new=1"), (response) => Effect.promise(() => response.text()))
      expect(html.includes("connect-button")).toBe(shows)
    }
  }))

it("says that the main checkout is shared, also on no branch", () => {
  expect(sharedWords(8, checkout)).toBe("8 uncommitted files on main, shared by all threads here")
  expect(sharedWords(1, { path: "/demo", commit: "abc1234", own: false })).toBe("1 uncommitted file in the main checkout, detached at abc1234, shared by all threads here")
})
