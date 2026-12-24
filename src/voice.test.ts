import { mkdir, mkdtemp, readdir, readFile, rm, utimes } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect, Fiber, Layer, SubscriptionRef } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { HttpRouter } from "effect/http"
import { Dictation, largest, longest, spaced } from "./voice"
import { makeVoice, Voice, voiceRoute, type NoText, type VoiceOptions } from "./voice.server"

// A stand-in for `codex app-server`, speaking as 0.178 does. It notes each start, each environment and
// what it was given to hear.
const codex = (dir: string, scenario: string) => [process.execPath, "-e", `
  const fs = require('node:fs'), scenario = process.argv[1], note = (line) => fs.appendFileSync(${JSON.stringify(join(dir, "notes"))}, line + '\\n')
  note('start ' + process.env.OPENAI_API_KEY)
  let threads = 0
  const send = v => console.log(JSON.stringify(v))
  require('node:readline').createInterface({input:process.stdin}).on('line', line => {
    const {id, method, params} = JSON.parse(line), result = result => send({id, result})
    if (method === 'initialize') return params.capabilities.experimentalApi ? result({}) : process.exit(1)
    if (method === 'account/read') return result({account: scenario === 'missing' ? null : {type: scenario === 'apiKey' ? 'apiKey' : 'chatgpt'}})
    if (method === 'thread/start') {
      if (!params.ephemeral || params.environments.length || params.approvalPolicy !== 'never' || params.sandbox !== 'read-only') process.exit(1)
      return result({thread:{id:'t' + ++threads}, model:params.model, modelProvider:params.modelProvider, approvalPolicy:'never', sandbox:{type: scenario === 'unsafe' ? 'workspaceWrite' : 'readOnly'}})
    }
    if (method !== 'turn/start') return
    const [{type, path}] = params.input
    note('turn ' + type + ' ' + path.split('.').at(-1) + ' ' + fs.readFileSync(path, 'utf8') + ' ' + (fs.statSync(path).mode & 0o777).toString(8))
    if (scenario === 'changed') return send({id, error:{message:'unknown variant localAudio'}})
    if (scenario === 'crash') process.exit(3)
    result({})
    if (scenario === 'slow') return
    const say = (method, data) => send({method, params:{threadId:params.threadId, ...data}})
    if (scenario === 'limit') return say('turn/completed', {turn:{status:'failed', error:{message:'Usage limit reached'}}})
    say('item/completed', {item:{type:'agentMessage', text: scenario === 'empty' ? '' : ' Hello there. '}})
    say('turn/completed', {turn:{status:'completed'}})
  })`, scenario]

const setup = (scenario: string, options: VoiceOptions = {}) => Effect.gen(function* () {
  const dir = yield* Effect.acquireRelease(Effect.promise(() => mkdtemp(join(tmpdir(), "voice-test-"))), (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })))
  const parent = join(dir, "recordings")
  yield* Effect.promise(() => mkdir(parent))
  const voice = yield* makeVoice({ command: codex(dir, scenario), parent, ...options })
  return {
    parent, voice,
    hear: voice.transcribe(new TextEncoder().encode("clip"), "webm"),
    /** Every file in the folders for recordings. */
    files: Effect.promise(async () => (await readdir(parent, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map(({ name }) => name)),
    notes: Effect.promise(() => readFile(join(dir, "notes"), "utf8").then((text) => text.trim().split("\n"), () => [])),
  }
})

it.live("writes a recording down on the plan, keeps Codex ready for the next, and deletes each", () =>
  Effect.gen(function* () {
    vi.stubEnv("OPENAI_API_KEY", "never")
    yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()))
    const { hear, files, notes } = yield* setup("ok")
    expect(yield* Effect.all([hear, hear], { concurrency: 2 })).toEqual(["Hello there.", "Hello there."])
    expect(yield* files).toEqual([])
    expect(yield* hear).toBe("Hello there.")
    expect(yield* files).toEqual([])
    expect(yield* notes).toEqual(["start undefined", ...Array(3).fill("turn localAudio webm clip 600")])
  }))

it.live("ends Codex after a while without use, and removes its folder", () =>
  Effect.gen(function* () {
    const { hear, parent, notes } = yield* setup("ok", { idle: 50 })
    yield* hear
    yield* Effect.promise(() => readdir(parent)).pipe(Effect.delay("20 millis"), Effect.repeat({ until: (left) => left.length === 0 }), Effect.timeout("20 seconds"))
    yield* hear
    expect((yield* notes).filter((line) => line.startsWith("start"))).toHaveLength(2)
  }))

it.live("says why there are no words, and deletes the recording after each failure", () =>
  Effect.gen(function* () {
    for (const [scenario, status, reason, turns] of [
      ["missing", 403, "Connect your plans", 0], ["apiKey", 403, "Connect your plans", 0], ["unsafe", 502, "an update of Codex", 0],
      ["empty", 422, "No words were heard", 1], ["changed", 502, "an update of Codex", 1], ["crash", 502, "an update of Codex", 1],
      ["limit", 502, "Usage limit reached", 1], ["slow", 504, "took too long", 1],
    ] as const) {
      // Longer than the stand-in takes to start on a busy machine.
      const { hear, files, notes } = yield* setup(scenario, scenario === "slow" ? { limit: 15_000 } : {})
      const error: NoText = yield* Effect.flip(hear)
      expect([scenario, error.status, error.reason]).toEqual([scenario, status, expect.stringContaining(reason)])
      expect((yield* notes).filter((line) => line.startsWith("turn"))).toHaveLength(turns)
      expect(yield* files).toEqual([])
    }
  }))

it.live("deletes the recording when the person cancels, and what a killed server left", () =>
  Effect.gen(function* () {
    const { hear, files, notes, parent } = yield* setup("slow")
    const task = yield* Effect.forkChild(hear)
    yield* notes.pipe(Effect.delay("20 millis"), Effect.repeat({ until: (lines) => lines.length === 2 }), Effect.timeout("20 seconds"))
    expect(yield* files).toHaveLength(1)
    yield* Fiber.interrupt(task)
    expect(yield* files).toEqual([])
    const [old, fresh] = ["adeptus-code-voice-old", "adeptus-code-voice-new"].map((name) => join(parent, name))
    yield* Effect.promise(() => Promise.all([old!, fresh!].map((dir) => mkdir(dir))))
    yield* Effect.promise(() => utimes(old!, 1, 1))
    yield* makeVoice({ command: ["true"], parent })
    expect((yield* Effect.promise(() => readdir(parent))).filter((name) => /old|new/.test(name))).toEqual(["adeptus-code-voice-new"])
  }))

it.live("takes recordings only from this app, of a known type and size", () =>
  Effect.gen(function* () {
    const heard: Array<string> = []
    const voice = Layer.succeed(Voice, { transcribe: (recording, ending) => Effect.sync(() => { heard.push(recording.length + " " + ending); return "Words" }) })
    const { handler, dispose } = HttpRouter.toWebHandler(voiceRoute.pipe(Layer.provideMerge(voice)), { disableLogger: true })
    yield* Effect.addFinalizer(() => Effect.promise(dispose))
    const post = (headers: Record<string, string>, body: BodyInit = "clip") => Effect.promise(async () => {
      const response = await handler(new Request("http://localhost:5176/api/voice", { method: "POST", body, headers: { host: "localhost:5176", "sec-fetch-site": "same-origin", "content-type": "audio/webm;codecs=opus", ...headers } }))
      return [response.status, await response.text()]
    })
    expect(yield* post({})).toEqual([200, "Words"])
    expect(yield* post({ "content-type": "audio/mp4" })).toEqual([200, "Words"])
    expect(yield* post({ "sec-fetch-site": "cross-site" })).toEqual([403, expect.any(String)])
    expect(yield* post({ host: "evil.test" })).toEqual([403, expect.any(String)])
    expect(yield* post({ origin: "http://evil.test" })).toEqual([403, expect.any(String)])
    expect(yield* post({ "content-type": "text/plain" })).toEqual([415, expect.any(String)])
    expect(yield* post({}, new Uint8Array(largest + 1))).toEqual([413, expect.any(String)])
    expect(heard).toEqual(["4 webm", "4 m4a"])
  }))

it("puts spoken words at the caret with the spaces they need", () => {
  expect(spaced("", "Hi.", "")).toBe("Hi.")
  expect(spaced("Before.", "Hi.", " After")).toBe(" Hi.")
  expect(spaced("Before ", "Hi", "after")).toBe("Hi ")
  expect(spaced("(", "Hi", ")")).toBe(" Hi")
  expect(spaced("a\n", "Hi", ".")).toBe("Hi")
})

// A browser with a microphone, and message boxes that are only a text field.
const browser = Effect.gen(function* () {
  const state = { live: 0, refuse: "", posts: 0, answer: (_status: number, _text: string) => {} }
  class Recorder extends EventTarget {
    static isTypeSupported = () => true
    state = "inactive"
    mimeType = "audio/webm"
    start() { this.state = "recording" }
    stop() {
      this.state = "inactive"
      this.dispatchEvent(Object.assign(new Event("dataavailable"), { data: new Blob(["clip"]) }))
      this.dispatchEvent(new Event("stop"))
    }
  }
  yield* Effect.acquireRelease(Effect.sync(() => {
    const document = { activeElement: null, body: {} }
    vi.stubGlobal("window", { isSecureContext: true, MediaRecorder: Recorder }).stubGlobal("MediaRecorder", Recorder).stubGlobal("document", document).stubGlobal("matchMedia", () => ({ matches: false }))
      .stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => {
        if (state.refuse) throw new DOMException("no", state.refuse)
        state.live++
        return { getTracks: () => [{ stop: () => { state.live-- } }] }
      } } })
      .stubGlobal("fetch", (_: string, { signal }: { signal: AbortSignal }) => new Promise((resolve, reject) => {
        state.posts++
        state.answer = (status, text) => resolve(new Response(text, { status }))
        signal.addEventListener("abort", () => reject(new Error("aborted")))
      }))
  }), () => Effect.sync(() => vi.unstubAllGlobals()))
  const field = (value = "") => {
    const text = {
      value, selectionEnd: value.length, dispatchEvent: () => true, focus: () => {},
      setRangeText(words: string, from: number, to: number) { this.value = this.value.slice(0, from) + words + this.value.slice(to); this.selectionEnd = from + words.length },
    }
    return { text, element: { querySelector: () => text, contains: () => false } as unknown as HTMLElement }
  }
  const voice = yield* Dictation
  // Real promises settle between the steps of the test's clock.
  const settle = Effect.promise(() => new Promise<void>((done) => setImmediate(done))).pipe(Effect.andThen(TestClock.adjust(0)), Effect.repeat({ times: 5 }))
  const phase = (box: string) => Effect.map(SubscriptionRef.get(voice.boxes), (boxes) => boxes[box])
  return { state, field, voice, settle, phase }
})
const dictating = <A, E>(name: string, test: () => Effect.Effect<A, E, Dictation | import("effect").Scope.Scope>) => it.effect(name, () => Effect.provide(test(), Dictation.layer))

dictating("keeps the words of a recording for its own thread, however late they come", () =>
  Effect.gen(function* () {
    const { state, field, voice, settle, phase } = yield* browser
    const [one, two] = [field("Draft"), field("")]
    const open = yield* Effect.forkChild(voice.hold("a1", one.element))
    yield* settle
    yield* voice.press("a1")
    yield* settle
    expect([state.live, (yield* phase("a1"))?._tag]).toEqual([1, "Recording"])
    yield* TestClock.adjust("5 seconds")
    expect(yield* SubscriptionRef.get(voice.elapsed)).toBe(5)
    // Going to another thread ends the recording.
    yield* Fiber.interrupt(open)
    yield* Effect.forkChild(voice.hold("b2", two.element))
    yield* settle
    expect([state.live, state.posts]).toEqual([0, 1])
    state.answer(200, "Late words")
    yield* settle
    expect([one.text.value, two.text.value]).toEqual(["Draft", ""])
    // They wait for the way back.
    const back = field("Draft")
    yield* Effect.forkChild(voice.hold("a1", back.element))
    yield* settle
    expect([back.text.value, two.text.value]).toEqual(["Draft Late words", ""])
  }))

dictating("cancels at every step, keeps a recording to try again, and stops at the longest", () =>
  Effect.gen(function* () {
    const { state, field, voice, settle, phase } = yield* browser
    const { text, element } = field("Kept")
    yield* Effect.forkChild(voice.hold("a1", element))
    yield* settle
    const record = Effect.andThen(voice.press("a1"), settle)
    yield* record
    yield* voice.cancel("a1")
    yield* settle
    expect([state.live, state.posts, yield* phase("a1")]).toEqual([0, 0, { _tag: "Quiet", said: "Cancelled." }])
    // It stops by itself, and one more press while it is written down does nothing.
    yield* record
    yield* TestClock.adjust(longest * 1000)
    yield* settle
    expect([state.live, state.posts, yield* phase("a1")]).toEqual([0, 1, { _tag: "Writing", full: true }])
    yield* record
    expect(state.posts).toBe(1)
    const late = state.answer
    yield* voice.cancel("a1")
    late(200, "Never")
    yield* settle
    expect(text.value).toBe("Kept")
    yield* record
    yield* TestClock.adjust("2 seconds")
    yield* record
    state.answer(504, "Too long")
    yield* settle
    expect(yield* phase("a1")).toEqual({ _tag: "Failed", reason: "Too long", again: true })
    yield* voice.retry("a1")
    yield* settle
    state.answer(200, "Words")
    yield* settle
    expect([text.value, state.posts]).toEqual(["Kept Words", 3])
    state.refuse = "NotAllowedError"
    yield* record
    expect(yield* phase("a1")).toMatchObject({ _tag: "Failed", reason: expect.stringContaining("blocked"), again: false })
    // Without the plan it says so before anything is recorded.
    yield* voice.setPlan("disconnected")
    state.refuse = ""
    yield* record
    expect([state.live, yield* phase("a1")]).toMatchObject([0, { _tag: "Failed", reason: expect.stringContaining("Connect your plans") }])
  }))
