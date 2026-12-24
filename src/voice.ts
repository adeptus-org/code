import { Clock, Context, Deferred, Effect, FiberMap, Layer, Match, SubscriptionRef } from "effect"
import { Page } from "@adeptus/core/web"
import { Button, IconButton, notice, spacer, unseen } from "./design"
import type { Account } from "./threads"

// Speaking into a message box. A recording belongs to the box of one thread, by that thread's ID, so
// its words can't reach another one, however late they come.

/** Where the browser posts a recording. */
export const voicePath = "/api/voice"
/** The longest recording, in seconds. Codex takes about 10 s for each minute: 8 s for one, 29 s for
 * nearly three and 46 s for nearly five, all without losing words. Past three, the wait gets too long. */
export const longest = 180
/** How long before that the box says how much is left. */
const nearing = 30
/** The most bytes of a recording. Three minutes take 0.7 MB at the rate asked for. Safari may use more. */
export const largest = 8 * 1024 * 1024

export type Phase =
  /** `said` is for a screen reader. */
  | { readonly _tag: "Quiet"; readonly said: string }
  /** The browser asks for the microphone. */
  | { readonly _tag: "Asking" }
  | { readonly _tag: "Recording" }
  /** `full` when it stopped by itself. */
  | { readonly _tag: "Writing"; readonly full: boolean }
  /** `again` when the recording is kept, to try once more. */
  | { readonly _tag: "Failed"; readonly reason: string; readonly again: boolean }
const quiet = (said = ""): Phase => ({ _tag: "Quiet", said })
const failed = (reason: string, again = false): Phase => ({ _tag: "Failed", reason, again })

/** Whether this browser can record here. It gives the microphone only to a page on localhost or HTTPS. */
type Able = "unknown" | "yes" | "insecure" | "no"

/** What goes in a text at the caret for `words`: a space on each side that needs one. */
export const spaced = (before: string, words: string, after: string) =>
  (/\S$/.test(before) ? " " : "") + words + (/^[^\s.,;:!?)\]}]/.test(after) ? " " : "")

/** Puts `words` at the caret, after what is selected, so that nothing typed goes. */
const insert = (field: HTMLTextAreaElement, words: string) => {
  const at = field.selectionEnd
  field.setRangeText(spaced(field.value.slice(0, at), words, field.value.slice(at)), at, at, "end")
  // The draft, the field's height and Send follow what is typed.
  field.dispatchEvent(new Event("input", { bubbles: true }))
}

const why = (error: unknown) => Match.value(error instanceof Error || error instanceof DOMException ? error.name : "").pipe(
  Match.whenOr("NotAllowedError", "SecurityError", () => "The microphone is blocked. Allow it for this page in your browser and system settings, then press the button again."),
  Match.whenOr("NotFoundError", "OverconstrainedError", () => "No microphone was found. Connect one, then press the button again."),
  Match.orElse(() => "The microphone didn't start. Another app may be using it. Close that app, then press the button again."),
)

/** The microphone, until the scope closes. Someone can cancel while the browser still asks for it. */
const microphone = Effect.acquireRelease(
  Effect.callback<MediaStream, string>((resume) => {
    let gone = false
    navigator.mediaDevices.getUserMedia({ audio: true }).then(
      (stream) => gone ? release(stream) : resume(Effect.succeed(stream)),
      (error) => resume(Effect.fail(why(error))))
    return Effect.sync(() => { gone = true })
  }),
  (stream) => Effect.sync(() => release(stream)),
  { interruptible: true },
)
const release = (stream: MediaStream) => stream.getTracks().forEach((track) => track.stop())

const kinds = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"]
/** Starts to record. `ended` settles when it ends, also by itself, as when the microphone is unplugged. */
const startRecording = (stream: MediaStream) => Effect.try({
  try: () => {
    const kind = kinds.find((kind) => MediaRecorder.isTypeSupported(kind))
    const recorder = new MediaRecorder(stream, { audioBitsPerSecond: 32_000, ...(kind && { mimeType: kind }) })
    const parts: Array<Blob> = []
    const ended = Deferred.makeUnsafe<void>()
    recorder.addEventListener("dataavailable", ({ data }) => parts.push(data))
    recorder.addEventListener("stop", () => Deferred.doneUnsafe(ended, Effect.void))
    recorder.start()
    return {
      ended: Deferred.await(ended),
      stop: Effect.andThen(Effect.sync(() => { if (recorder.state !== "inactive") recorder.stop() }), Deferred.await(ended)),
      blob: () => new Blob(parts, { type: recorder.mimeType || kind || "" }),
    }
  },
  catch: why,
})

interface Refusal { readonly reason: string; readonly again: boolean }
/** The words of a recording, from the server. */
const transcribed = (recording: Blob) => Effect.gen(function* () {
  if (recording.size > largest) return yield* Effect.fail<Refusal>({ reason: "This recording is too large. Record a shorter one.", again: false })
  const { status, text } = yield* Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(voicePath, { method: "POST", body: recording, headers: { "content-type": recording.type }, signal })
      return { status: response.status, text: await response.text() }
    },
    catch: (): Refusal => ({ reason: "Adeptus Code didn't answer. Check that it still runs, then try again.", again: true }),
  })
  // The same recording would be refused again when it is too large, of another kind, or without words.
  return status === 200 ? text : yield* Effect.fail<Refusal>({ reason: text || "Adeptus Code could not take the recording. Try again.", again: ![413, 415, 422].includes(status) })
})

const makeDictation = Effect.gen(function* () {
  const able = yield* SubscriptionRef.make<Able>("unknown")
  const boxes = yield* SubscriptionRef.make<Readonly<Record<string, Phase>>>({})
  /** How many seconds the recording has taken. There is one at a time, since there is one voice. */
  const elapsed = yield* SubscriptionRef.make(0)
  const work = yield* FiberMap.make<string>()
  /** The message boxes on screen. */
  const shown = new Map<string, HTMLElement>()
  /** Words that came while their box wasn't on screen. */
  const kept = new Map<string, string>()
  /** The recordings that can be tried again. */
  const recordings = new Map<string, Blob>()
  let plan: Account["state"] | undefined
  let current: { readonly box: string; readonly finish: Deferred.Deferred<void> } | undefined

  const show = (box: string, phase: Phase) => SubscriptionRef.update(boxes, (all) => ({ ...all, [box]: phase }))
  const phaseOf = (box: string) => Effect.map(SubscriptionRef.get(boxes), (all) => all[box] ?? quiet())
  const fieldOf = (box: string) => shown.get(box)?.querySelector("textarea")

  /** Goes on to the text, unless the focus is elsewhere by now. The buttons of a recording go with it. On
   * a touch screen the text would open the keyboard, so there the focus goes to the microphone. */
  const goOn = (box: string) => {
    const active = document.activeElement
    if (active && active !== document.body && !active.closest(".voice, .voice-button")) return
    if (matchMedia("(pointer: coarse)").matches) shown.get(box)?.querySelector<HTMLElement>(".voice-button")?.focus()
    else fieldOf(box)?.focus()
  }
  const put = (box: string, words: string) => {
    const field = fieldOf(box)
    if (!field) return kept.set(box, [kept.get(box), words].filter(Boolean).join(" "))
    insert(field, words)
    goOn(box)
  }

  const send = (box: string, recording: Blob, full: boolean) => Effect.gen(function* () {
    yield* show(box, { _tag: "Writing", full })
    const words = yield* transcribed(recording)
    recordings.delete(box)
    yield* Effect.sync(() => put(box, words))
    yield* show(box, quiet("Your words are in the message box."))
  }).pipe(Effect.catch(({ reason, again }) => {
    if (again) recordings.set(box, recording)
    else recordings.delete(box)
    return show(box, failed(reason, again))
  }))

  const record = (box: string) => Effect.gen(function* () {
    recordings.delete(box)
    yield* show(box, { _tag: "Asking" })
    const { blob, full, taken } = yield* Effect.scoped(Effect.gen(function* () {
      const recorder = yield* Effect.flatMap(microphone, startRecording)
      const finish = yield* Deferred.make<void>()
      yield* Effect.acquireRelease(Effect.sync(() => (current = { box, finish })), (mine) => Effect.sync(() => { if (current === mine) current = undefined }))
      yield* SubscriptionRef.set(elapsed, 0)
      yield* show(box, { _tag: "Recording" })
      const since = yield* Clock.currentTimeMillis
      const passed = Effect.map(Clock.currentTimeMillis, (now) => (now - since) / 1000)
      const count = Effect.gen(function* () {
        // By the clock, since a tab in the background is late to count.
        for (let now = 0; now < longest; now = yield* passed) {
          yield* SubscriptionRef.set(elapsed, Math.floor(now))
          yield* Effect.sleep(1000 - ((now * 1000) % 1000))
        }
        return true
      })
      const full = yield* Effect.raceFirst(count, Effect.as(Effect.raceFirst(Deferred.await(finish), recorder.ended), false))
      yield* recorder.stop
      return { blob: recorder.blob(), full, taken: yield* passed }
    }))
    // The microphone is off by now.
    if (taken < 0.5 || blob.size === 0) return yield* show(box, failed("That was too short. Press the button, speak, then press it again."))
    yield* send(box, blob, full)
  }).pipe(Effect.catch((reason) => show(box, failed(reason))))

  /** Runs in this service, since the box may leave the screen meanwhile. */
  const run = (box: string, effect: Effect.Effect<void>) => Effect.asVoid(FiberMap.run(work, box, effect))
  const cancel = (box: string, said = "") => FiberMap.remove(work, box).pipe(
    Effect.andThen(Effect.sync(() => recordings.delete(box))),
    Effect.andThen(show(box, quiet(said))),
  )
  /** Ends the recording in `box`, which goes on to be written down. */
  const finish = (box: string) => Effect.suspend(() => current?.box === box ? Effect.asVoid(Deferred.succeed(current.finish, undefined)) : Effect.void)

  return {
    able, boxes, elapsed,
    setPlan: (state: Account["state"] | undefined) => Effect.sync(() => { plan = state }),
    /** The button was pressed. */
    press: (box: string) => Effect.flatMap(phaseOf(box), Match.valueTags({
      Asking: () => cancel(box, "Cancelled."),
      Recording: () => finish(box),
      Writing: () => Effect.void,
      Quiet: () => start(box),
      Failed: () => start(box),
    })),
    cancel: (box: string) => Effect.andThen(Effect.sync(() => goOn(box)), cancel(box, "Cancelled.")),
    retry: (box: string) => Effect.suspend(() => {
      const recording = recordings.get(box)
      return recording ? run(box, send(box, recording, false)) : Effect.void
    }),
    /** Holds the message box of `box` while it is on screen. Leaving ends its recording, and what was
     * said until then waits for the way back. */
    hold: (box: string, element: HTMLElement) => Effect.gen(function* () {
      shown.set(box, element)
      if ((yield* SubscriptionRef.get(able)) === "unknown") yield* SubscriptionRef.set(able,
        !window.isSecureContext ? "insecure" : navigator.mediaDevices && "MediaRecorder" in window ? "yes" : "no")
      // After the draft is back, which else would think that it isn't needed.
      yield* Effect.sleep(0)
      const words = kept.get(box)
      kept.delete(box)
      if (words) put(box, words)
      return yield* Effect.never
    }).pipe(Effect.ensuring(Effect.suspend(() => {
      if (shown.get(box) !== element) return Effect.void
      shown.delete(box)
      return Effect.flatMap(phaseOf(box), ({ _tag }) => _tag === "Asking" ? cancel(box) : finish(box))
    }))),
  }

  function start(box: string): Effect.Effect<void> {
    // The server may not know yet, and then it says so afterwards.
    if (plan !== undefined && plan !== "connected") return show(box, failed("Voice needs your ChatGPT plan. Connect your plans, then try again."))
    return Effect.gen(function* () {
      // One voice, one recording: the other box writes down what it has.
      const other = current?.box ?? Object.entries(yield* SubscriptionRef.get(boxes)).find(([, { _tag }]) => _tag === "Asking")?.[0]
      if (other !== undefined && other !== box) yield* current ? finish(other) : cancel(other)
      yield* run(box, record(box))
    })
  }
})

/** The recordings of this tab, given with the layout's `provides`: they outlive the page they began on. */
export class Dictation extends Context.Service<Dictation, Effect.Success<typeof makeDictation>>()("harness/Dictation") {
  static readonly layer = Layer.effect(Dictation, makeDictation)
}

/** Tells the message boxes whether the ChatGPT plan is connected, as the server last knew. */
export const tellPlan = Page.ref<HTMLElement, { readonly state: Account["state"] | undefined }>()((_, { state }) => Effect.flatMap(Dictation, ({ setPlan }) => setPlan(state)))

const holdBox = Page.ref<HTMLElement, { readonly box: string }>()((bar, { box }) => Effect.flatMap(Dictation, ({ hold }) => hold(box, bar.closest<HTMLElement>(".composer")!)))

/** The microphone beside Send. The page has none until it knows that this browser can record. */
export const VoiceButton = Page.component(
  { uses: { voice: Dictation }, follows: ({ voice }) => ({ able: voice.able, boxes: voice.boxes }) },
  ({ id, box }: { readonly id: string; readonly box: string }, { voice }, ui, { able, boxes }) => {
    if (able !== "yes") return ui.el("span", { hidden: true })
    const { _tag } = boxes[box] ?? quiet()
    const [icon, label] = Match.value(_tag).pipe(
      Match.when("Recording", () => ["check", "Finish recording"] as const),
      Match.when("Asking", () => ["mic", "Cancel recording"] as const),
      Match.when("Writing", () => ["mic", "Writing down what you said"] as const),
      Match.orElse(() => ["mic", "Record a message"] as const),
    )
    return IconButton(ui, { id, icon, label, class: "voice-button", busy: _tag === "Writing", attrs: {
      title: label, ...(_tag === "Recording" && { "data-on": "" }),
      // The text keeps the caret, and a phone its keyboard, so one can type on.
      on: { click: () => voice.press(box), mousedown: (event: MouseEvent) => Effect.sync(() => event.preventDefault()) },
    } })
  },
)

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`

/** How the recording of a message box is doing, below its text. It takes no room without one. `linked`
 * draws words with their link, and `first` says why there is no microphone. */
export const VoiceBar = Page.component(
  { uses: { voice: Dictation }, follows: ({ voice }) => ({ able: voice.able, boxes: voice.boxes, elapsed: voice.elapsed }) },
  ({ id, box, first, linked }: { readonly id: string; readonly box: string; readonly first: boolean; readonly linked: (ui: Page.TemplateUI, text: string) => ReadonlyArray<Page.TemplateNode | string> }, { voice }, ui, { able, boxes, elapsed }) => {
    const phase = boxes[box] ?? quiet()
    const left = longest - elapsed
    const near = left <= nearing
    const says = Match.valueTags(phase, {
      Quiet: ({ said }) => said,
      Asking: () => "Allow the microphone.",
      Recording: () => near ? `${nearing} seconds left.` : "Recording.",
      Writing: ({ full }) => (full ? `Recording stops after ${longest / 60} minutes. ` : "") + "Writing down what you said.",
      // The notice below says it.
      Failed: () => "",
    })
    const cancel = Button(ui, { key: "cancel", id: id + "-cancel", look: "text", text: "Cancel", attrs: { "aria-label": "Cancel recording", on: { click: () => voice.cancel(box) } } })
    return ui.el("div", { class: "voice", ref: holdBox({ box }) },
      unseen(ui, says, true),
      ...Match.valueTags(phase, {
        Quiet: () => first && able === "insecure" ? [ui.el("p", { key: "why" }, "To speak your messages, open this page on localhost or over HTTPS.")] : [],
        Asking: () => [ui.el("p", { key: "words" }, "Allow the microphone…"), spacer(ui), cancel],
        Recording: () => [
          ui.el("span", { key: "dot", class: "voice-dot" }),
          ui.el("p", { key: "words" }, "Recording"),
          ui.el("span", { key: "time", class: "voice-time", role: "timer" }, clock(elapsed) + (near ? ` · ${left} s left` : "")),
          spacer(ui), cancel],
        Writing: () => [ui.el("p", { key: "words" }, phase._tag === "Writing" && phase.full ? `Stopped at ${longest / 60} minutes. Writing it down…` : "Writing it down…"), spacer(ui), cancel],
        Failed: () => [],
      }),
      notice(ui, phase._tag === "Failed" ? linked(ui, phase.reason) : ""),
      ...(phase._tag !== "Failed" ? [] : [ui.el("div", { key: "acts", class: "voice-acts" },
        ...(phase.again ? [Button(ui, { key: "again", id: id + "-again", look: "text", text: "Try again", attrs: { on: { click: () => voice.retry(box) } } })] : []),
        IconButton(ui, { key: "close", id: id + "-close", icon: "x", label: phase.again ? "Delete the recording" : "Dismiss", attrs: { on: { click: () => voice.cancel(box) } } }))]),
    )
  },
)
