import { mkdir, mkdtemp, readdir, readFile, rm, unlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import * as NodeServices from "@effect/platform-node/NodeServices"
import { createServerEntry } from "@adeptus/core/server"
import { Context, Effect, Exit, Layer, Logger, Scope } from "effect"
import { expect } from "@effect/vitest"
import { app } from "../../app"
import { services } from "../../app.server"
import { CrewId } from "../../domain/Crew/Crew.id"
import { usualCrew } from "../../domain/Crew/UsualCrew.id"
import { PersonApi } from "../../domain/PersonApi.api"
import { builtInJobs } from "../../model/crew"
import { layoutCookie, type Job, type Jobs } from "../../model/threads"
import { live, ownScope } from "../../testing/live.fake"
import { Accounts, makeAccounts } from "../agents/accounts.server"
import { Git } from "../git/git.server"
import { makeWorkingTree, WorkingTree } from "../git/tree.server"
import { crewsLayer, CrewPost } from "./crews.server"
import { personLayer, personRoutes } from "./person.server"
import { threadServices } from "./threads.server"
import actions from "./turn.actions.server"
import { makeTurns, Turns } from "./turns.server"

// Crews over the files that the server keeps: the domain, and the copies in the logs and in crew.json.

const [builder, tester, reviewer] = builtInJobs as unknown as readonly [Job, Job, Job]
const own: Job = { id: "own-1", name: "Look check", does: "Compare each screen.", on: true, may: "read", starts: "builders" }
const others: Jobs = [builder, { ...tester, on: false }, reviewer, own]
const crew = CrewId.make("lead")

const line = (event: object) => JSON.stringify({ at: 0, began: 1000, event }) + "\n"
const prompt = (text: string, more: object = {}) => line({ _tag: "prompt", text, mode: "build", model: "sonnet", effort: "medium", ...more })
const done = line({ _tag: "done", ok: true, ms: 1 })
/** Threads from before the domain: "lead" with a crew of its own and a helper, "old" from before there were jobs, and a log
 * that can't be read. And the usual crew, with a reviewer. */
const threads = Effect.gen(function* () {
  const root = yield* Effect.acquireRelease(
    Effect.promise(() => mkdtemp(join(tmpdir(), "crews-"))),
    (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
  )
  const dir = join(root, "threads")
  yield* Effect.promise(async () => {
    await mkdir(dir)
    await writeFile(join(dir, "lead.jsonl"), prompt("Lead") + line({ _tag: "crew", jobs: others }) + line({ _tag: "child", thread: "helper" }) + done)
    await writeFile(join(dir, "helper.jsonl"), prompt("Do it", { forwarded: true, parent: "lead", from: [{ thread: "lead", turn: 1, at: 1, text: "Do it" }] }) + done)
    await writeFile(join(dir, "old.jsonl"), prompt("Old") + done)
    await writeFile(join(root, "crew.json"), JSON.stringify({ jobs: [builder, tester, { ...reviewer, on: true }] }))
  })
  return { root, dir, log: (id: string) => Effect.promise(() => readFile(join(dir, id + ".jsonl"), "utf8")), usualFile: Effect.promise(async () => JSON.parse(await readFile(join(root, "crew.json"), "utf8")).jobs as Jobs) }
})
/** The turns with their crews, until `stop`. No agent ever works in them. */
const run = (dir: string) => Effect.gen(function* () {
  const scope = yield* ownScope
  const context = yield* Layer.buildWithMemoMap(personLayer.pipe(
    Layer.provideMerge(Layer.effect(Turns, makeTurns({ command: ["false"], grace: 0, dir, messages: true }))),
    Layer.provideMerge(crewsLayer(dir)), Layer.provide(NodeServices.layer),
  ), yield* Layer.makeMemoMap, scope)
  const person = Context.get(context, PersonApi.Client)
  return {
    person, turns: Context.get(context, Turns), post: Context.get(context, CrewPost), stop: Scope.close(scope, Exit.void),
    jobs: Effect.map(person.CrewJobs.get(crew), (known) => known?.jobs),
    usual: Effect.map(person.UsualJobs.get(usualCrew), (known) => known?.jobs),
  }
})
const until = <A, E, R>(read: Effect.Effect<A, E, R>, holds: (value: A) => boolean) =>
  read.pipe(Effect.delay("10 millis"), Effect.repeat({ until: holds }), Effect.timeout("20 seconds"))

live("knows the crews and the usual one from before the domain, also after a restart, and when it lost its file", () =>
  Effect.gen(function* () {
    const { root, dir, log, usualFile } = yield* threads
    const one = yield* run(dir)
    expect(yield* one.usual).toEqual([builder, tester, { ...reviewer, on: true }])
    // The domain hears of a crew when somebody first changes it. Until then, its log has it.
    expect(yield* one.jobs).toBeUndefined()
    expect(yield* one.turns.crewIn("helper")).toEqual({ lead: "lead", jobs: others })
    yield* one.person.SetJob({ crew, job: "builder", model: "haiku", effort: "low" })
    const jobs = [{ ...builder, runs: { model: "haiku", effort: "low" } }, ...others.slice(1)]
    expect(yield* one.jobs).toEqual(jobs)
    yield* until(log("lead"), (text) => text.includes('"haiku"'))
    // One from before there were jobs has the usual ones.
    yield* one.person.SetJob({ crew: CrewId.make("old"), job: "tester", on: false })
    const old = [builder, { ...tester, on: false }, { ...reviewer, on: true }]
    yield* until(log("old"), (text) => text.includes('"crew"'))
    yield* one.person.KeepCrew({ crew })
    yield* until(usualFile, (file) => file.length === 4)
    expect(yield* usualFile).toEqual(jobs)
    yield* one.stop

    // The file was taken over once. What is changed in it by hand no longer counts.
    const copy = yield* Effect.promise(() => readFile(join(root, "crew.json"), "utf8"))
    yield* Effect.promise(() => writeFile(join(root, "crew.json"), JSON.stringify({ jobs: builtInJobs, decided: true })))
    const same = Effect.fnUntraced(function* (now: Effect.Success<ReturnType<typeof run>>) {
      expect(yield* now.usual).toEqual(jobs)
      expect((yield* now.turns.crewIn("lead")).jobs).toEqual(jobs)
      expect((yield* now.turns.crewIn("old")).jobs).toEqual(old)
    })
    const two = yield* run(dir)
    yield* same(two)
    expect(yield* two.jobs).toEqual(jobs)
    yield* two.stop

    yield* Effect.promise(async () => {
      await writeFile(join(root, "crew.json"), copy)
      for (const name of await readdir(root)) if (name.startsWith("domain.db")) await unlink(join(root, name))
    })
    const three = yield* run(dir)
    yield* same(three)
    expect(yield* three.jobs).toBeUndefined()
    yield* three.person.DropJob({ crew, job: own.id })
    expect(yield* three.jobs).toEqual(jobs.slice(0, 3))
  }))

live("takes over what an older version of the app changed since, but not a copy that is only late", () =>
  Effect.gen(function* () {
    const { root, dir, log, usualFile } = yield* threads
    const file = join(dir, "lead.jsonl")
    const one = yield* run(dir)
    yield* one.person.SetJob({ crew, job: "tester", on: true })
    yield* one.person.KeepCrew({ crew })
    yield* until(one.turns.crewIn("lead"), ({ jobs }) => jobs[1]?.on === true)
    yield* until(usualFile, (jobs) => jobs[1]?.on === true && jobs.length === 4)
    yield* one.stop

    // The older version knows neither the domain nor the mark of its copies.
    const newer: Jobs = [builder, { ...tester, on: false }, { ...reviewer, on: true }]
    yield* Effect.promise(async () => {
      await writeFile(file, line({ _tag: "crew", jobs: newer }), { flag: "a" })
      await writeFile(join(root, "crew.json"), JSON.stringify({ jobs: newer }))
    })
    const two = yield* run(dir)
    expect(yield* two.usual).toEqual(newer)
    expect((yield* two.turns.crewIn("helper")).jobs).toEqual(newer)
    expect(yield* two.jobs).toEqual(newer)
    yield* until(usualFile, (jobs) => jobs.length === 3)
    const before = yield* log("lead")
    yield* two.person.SetJob({ crew, job: "builder", on: false })
    const jobs = [{ ...builder, on: false }, ...newer.slice(1)]
    expect(yield* two.jobs).toEqual(jobs)
    yield* until(two.turns.crewIn("lead"), ({ jobs }) => jobs[0]?.on === false)
    yield* two.stop

    // As after a server that ended between the change and its copy.
    yield* Effect.promise(() => writeFile(file, before))
    const three = yield* run(dir)
    yield* three.turns.crewIn("lead")
    expect(yield* three.jobs).toEqual(jobs)
    expect(yield* three.usual).toEqual(newer)
    yield* three.stop

    // It ended before the older version changed more, and the domain tells of its own change only now.
    yield* Effect.promise(() => writeFile(file, before + line({ _tag: "crew", jobs: builtInJobs })))
    const four = yield* run(dir)
    yield* four.post.give({ _tag: "Changed", thread: "lead", jobs })
    expect([yield* four.jobs, (yield* four.turns.crewIn("lead")).jobs]).toEqual([builtInJobs, builtInJobs])
  }))

live("starts a conversation with the usual crew or with its own, and leaves the others as they are", () =>
  Effect.gen(function* () {
    const { dir, log, usualFile } = yield* threads
    const { turns, person } = yield* run(dir)
    const build = { mode: "build", model: "default", effort: "medium" } as const
    const jobsOf = (id: string) => Effect.map(person.CrewJobs.get(CrewId.make(id)), (known) => known?.jobs)
    const first = yield* turns.start("First", build)
    const second = yield* turns.start("Second", build, [{ ...builder, on: false }])
    // The built-in jobs can't be left out or renamed.
    yield* person.KeepJobs({ jobs: [{ ...builder, name: "Other", on: false }] })
    const third = yield* turns.start("Third", build)
    expect(yield* until(jobsOf(first), (jobs) => jobs !== undefined)).toEqual([builder, tester, { ...reviewer, on: true }])
    for (const id of [second, third]) {
      expect(yield* until(jobsOf(id), (jobs) => jobs !== undefined)).toEqual([{ ...builder, on: false }, tester, reviewer])
      // The turns had their copy before they began, and it isn't written twice.
      expect((yield* log(id)).split('"_tag":"crew"')).toHaveLength(2)
    }
    expect(yield* until(usualFile, ([job]) => job?.on === false)).toEqual([{ ...builder, on: false }, tester, reviewer])
  }))

live("copies a change into the log once, however often the domain tells it, and again when that failed", () =>
  Effect.gen(function* () {
    const { dir, log } = yield* threads
    const { person, post, turns } = yield* run(dir)
    const copies = Effect.map(log("lead"), (text) => text.split('"_tag":"crew"').length - 1)
    const jobs = [builder, tester, reviewer]
    for (const _ of [1, 2]) yield* post.give({ _tag: "Changed", thread: "lead", jobs })
    expect(yield* copies).toBe(2)
    // One that was deleted has no log to come back.
    yield* post.give({ _tag: "Changed", thread: "gone", jobs })
    expect(yield* Effect.promise(() => readdir(dir))).not.toContain("gone.jsonl")

    // The folder can't be written for a moment. The change is saved all the same, and its copy comes later.
    const file = join(dir, "lead.jsonl")
    const text = yield* log("lead")
    yield* Effect.promise(async () => { await unlink(file); await mkdir(file) })
    yield* person.SetJob({ crew, job: "reviewer", on: true })
    yield* Effect.sleep("200 millis")
    yield* Effect.promise(async () => { await rm(file, { recursive: true }); await writeFile(file, text) })
    // It is in the file before the thread goes by it.
    yield* until(turns.crewIn("lead"), ({ jobs }) => jobs[2]?.on === true)
    expect(yield* copies).toBe(3)
  }))

live("puts a broken file of the domain aside and goes on with the copies, but never one that another server uses", () =>
  Effect.gen(function* () {
    const { root, dir } = yield* threads
    const file = join(root, "domain.db")
    const one = yield* run(dir)
    yield* one.person.SetJob({ crew, job: "reviewer", on: true })
    yield* until(one.turns.crewIn("lead"), ({ jobs }) => jobs[2]?.on === true)
    yield* one.stop
    const broken = "not a database, but something that a person may want back".repeat(100)
    yield* Effect.promise(async () => {
      await writeFile(file, broken)
      await writeFile(file + "-wal", "the end of it")
    })
    const logged: Array<string> = []
    const two = yield* run(dir).pipe(Effect.provide(Logger.layer([Logger.make(({ message }) => void logged.push(String(message)))])))
    expect(logged.join("\n")).toContain(`${file} can't be used, so an empty one takes its place. It is kept as ${file}.broken-`)
    const names = (yield* Effect.promise(() => readdir(root))).filter((name) => name.includes(".broken-")).sort()
    expect(names).toEqual([expect.stringMatching(/^domain\.db\.broken-[\dTZ-]+$/), expect.stringMatching(/^domain\.db\.broken-[\dTZ-]+-wal$/)])
    expect(yield* Effect.promise(() => Promise.all(names.map((name) => readFile(join(root, name), "utf8"))))).toEqual([broken, "the end of it"])
    expect(yield* two.usual).toHaveLength(3)
    yield* two.person.SetJob({ crew, job: "tester", on: true })
    expect((yield* two.jobs)?.map(({ on }) => on)).toEqual([true, true, true, true])
    // The copy in the log comes a moment after the domain's answer, and the next server has only that.
    yield* until(two.turns.crewIn("lead"), ({ jobs }) => jobs.every(({ on }) => on))
    yield* two.stop

    // Broken only in the middle, it opens as a database. It is put aside as well.
    yield* Effect.promise(async () => {
      const bytes = await readFile(file)
      await writeFile(file, bytes.fill(7, 4096, 12288))
    })
    const three = yield* run(dir)
    names.push(...(yield* Effect.promise(() => readdir(root))).filter((name) => name.includes(".broken-") && !names.includes(name)))
    expect(names.length).toBeGreaterThan(2)
    expect((yield* three.turns.crewIn("lead")).jobs.map(({ on }) => on)).toEqual([true, true, true, true])
    yield* three.stop

    const holder = yield* Effect.acquireRelease(Effect.sync(() => new DatabaseSync(file)), (db) => Effect.sync(() => db.close()))
    holder.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE")
    const refused = yield* Effect.flip(run(dir))
    expect(refused).toMatchObject({ _tag: "DomainFileError", reason: "in-use", message: `Another server uses ${file}.` })
    expect((yield* Effect.promise(() => readdir(root))).filter((name) => name.includes(".broken-")).sort()).toEqual(names.sort())
  }), 60_000)

const local = "http://localhost:5176"
const ours = { "sec-fetch-site": "same-origin", host: "localhost:5176" }
// The layout that shows a crew's jobs.
const cookie = layoutCookie + "=sides"
const template = '<!doctype html><html><head></head><body><main id="view"><!--router-view--></main><!--router-tail--></body></html>'
/** The server as its entry builds it, over those threads. */
const serve = (root: string, dir: string) => Effect.acquireRelease(
  Effect.sync(() => {
    const appLayer = threadServices.pipe(
      Layer.provideMerge(personLayer),
      Layer.provideMerge(Layer.mergeAll(
        Layer.effect(Turns, makeTurns({ command: ["false"], grace: 0, dir, messages: true })),
        Layer.effect(Accounts, makeAccounts({ commands: { claude: ["false"], codex: ["false"] } })),
        Layer.effect(WorkingTree, makeWorkingTree({ cwd: root })),
      )),
      Layer.provideMerge(crewsLayer(dir)), Layer.provide(Git.layer), Layer.provide(NodeServices.layer),
    )
    return createServerEntry(app, { routes: personRoutes.pipe(Layer.provide(appLayer)), appLayer, requestLayer: services, actions })
  }),
  (entry) => Effect.promise(() => entry.dispose()),
)

live("answers the forms with the domain's refusals, by their fields, and draws what they changed", () =>
  Effect.gen(function* () {
    const { root, dir } = yield* threads
    yield* Effect.promise(() => writeFile(join(dir, "bad.jsonl"), prompt("Bad") + "{ broken\n" + done))
    const entry = yield* serve(root, dir)
    const send = (intent: string, fields: Record<string, string>, path = "/t/lead?panel=crew") => Effect.promise(async () => {
      const body = new FormData()
      for (const [name, value] of Object.entries({ thread: "lead", ...fields, intent })) body.set(name, value)
      const response = (await entry.handleRequest(new Request(local + path, { method: "POST", body, headers: { origin: local, cookie } }), async () => template))!
      return { status: response.status, to: response.headers.get("location"), html: (await response.text()).replaceAll("&#39;", "'").replaceAll("&quot;", '"') }
    })
    // Without the data for the browser, which has the changes of this checkout, even to this file.
    const page = Effect.promise(async () => (await (await entry.render(new Request(local + "/t/lead?panel=crew", { headers: { cookie } }), template)).text()).replace(/<script.*?<\/script>/gs, ""))
    expect(yield* send("setJob", { job: "tester", on: "on" })).toMatchObject({ status: 303 })
    expect(yield* page).toContain("Keep for new conversations")
    const refused = Effect.fnUntraced(function* (intent: string, fields: Record<string, string>, ...words: ReadonlyArray<string>) {
      const { status, html } = yield* send(intent, fields, intent === "saveJob" ? `/t/lead?panel=crew&job=${fields.job ?? "new"}` : undefined)
      expect(status).toBe(422)
      for (const text of words) expect(html).toContain(text)
    })
    yield* refused("setJob", { job: "tester", model: "commander" }, "always runs on the model that is set here")
    yield* refused("setJob", { job: "builder", effort: "high" }, "Pick a model first")
    const words = { may: "read", starts: "builders", model: "commander" }
    yield* refused("saveJob", { ...words, name: "TESTER", does: "" }, "This crew already has a job called Tester.", "Say what the job does")
    yield* refused("saveJob", { ...words, job: "own-1", thread: "gone", name: "A", does: "B" }, "This thread is not on the server any more.")
    expect(yield* send("saveJob", { ...words, name: "Docs", does: "Write it down." })).toMatchObject({ status: 303, to: "/t/lead?panel=crew" })
    expect(yield* page).toContain("Docs")
    expect(yield* send("dropJob", { job: "own-1" })).toMatchObject({ status: 303, to: "/t/lead?panel=crew" })
    expect(yield* page).not.toContain("Look check")
    expect(yield* send("keepCrew", {})).toMatchObject({ status: 303 })
    expect(yield* page).not.toContain("Keep for new conversations")
  }), 60_000)

live("serves the crews as plain HTTP with an OpenAPI document, and only to this app", () =>
  Effect.gen(function* () {
    const { root, dir } = yield* threads
    yield* Effect.promise(() => writeFile(join(dir, "bad.jsonl"), prompt("Bad") + "{ broken\n" + done))
    const entry = yield* serve(root, dir)
    const ask = (path: string, body?: object, headers: Record<string, string> = ours) => Effect.promise(async () => {
      const response = (await entry.handleRequest(new Request(`${local}/api/person/${path}`, body === undefined ? { headers } : { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) })))!
      const text = await response.text()
      return [response.status, response.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text] as const
    })
    expect(yield* ask("CrewJobs/lead")).toEqual([200, null])
    expect(yield* ask("SetJob", { commandId: "one", input: { crew: "lead", job: "reviewer", on: true }, consistency: "strong" })).toMatchObject([200, { version: 2 }])
    // The same command again changes nothing more.
    expect(yield* ask("SetJob", { commandId: "one", input: { crew: "lead", job: "reviewer", on: true } })).toMatchObject([200, { version: 2 }])
    expect(yield* ask("CrewJobs/lead")).toMatchObject([200, { jobs: [{ on: true }, { on: false }, { on: true }, { id: "own-1" }] }])
    expect(yield* ask("UsualJobs/usual")).toMatchObject([200, { jobs: [{ id: "builder" }, { id: "tester" }, { id: "reviewer", on: true }] }])
    const set = (thread: string, job: string, more: object = {}) => ask("SetJob", { input: { crew: thread, job, ...more } })
    expect(yield* set("lead", "tester", { model: "commander" })).toMatchObject([409, { _tag: "ModelAlwaysSet", message: expect.stringContaining("always runs on the model that is set here") }])
    expect(yield* set("lead", "painter", { on: true })).toMatchObject([404, { _tag: "NoSuchJob" }])
    expect(yield* set("gone", "tester", { on: true })).toMatchObject([404, { _tag: "NotOnServer" }])
    expect(yield* set("helper", "tester", { on: true })).toMatchObject([409, { _tag: "HelperHasNoCrew", message: "A helper has no crew of its own. Change its commander's." }])
    expect((yield* set("lead", "tester", { on: "maybe" }))[0]).toBe(400)
    // Starting a crew isn't for a person.
    expect((yield* ask("StartCrew", { input: { crew: "lead", jobs: [] } }))[0]).toBe(404)

    const watched = yield* Effect.promise(async () => {
      const response = (await entry.handleRequest(new Request(`${local}/api/person/CrewJobs/lead/watch`, { headers: ours })))!
      const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
      let text = ""
      while (!text.includes("\n\n")) text += (await reader.read()).value ?? ""
      await reader.cancel()
      return JSON.parse(text.split("\n").find((line) => line.startsWith("data:"))!.slice(5))
    })
    expect(watched).toMatchObject({ state: { jobs: [{ id: "builder" }, { id: "tester" }, { id: "reviewer" }, { id: "own-1" }] } })

    const [status, document] = yield* ask("openapi.json")
    expect([status, document.info.title]).toEqual([200, "Adeptus Code"])
    expect(Object.keys(document.paths).sort()).toEqual(["CrewJobs/{key}", "CrewJobs/{key}/watch", "DropJob", "KeepCrew", "KeepJobs", "SaveJob", "SetJob", "UsualJobs/{key}", "UsualJobs/{key}/watch"].map((path) => "/api/person/" + path))
    for (const headers of [{ host: "localhost:5176" }, { ...ours, "sec-fetch-site": "cross-site" }, { ...ours, origin: "http://evil.example" }]) {
      expect((yield* ask("CrewJobs/lead", undefined, headers))[0]).toBe(403)
      expect((yield* ask("SetJob", { input: { crew: "lead", job: "reviewer", on: false } }, headers))[0]).toBe(403)
      expect((yield* ask("openapi.json", undefined, headers))[0]).toBe(403)
    }
    expect(yield* ask("CrewJobs/lead")).toMatchObject([200, { jobs: [{}, {}, { on: true }, {}] }])
  }), 60_000)
