import { Clock, Context, Deferred, Effect, FiberMap, Layer, Match, Option, Schema, SubscriptionRef } from "effect"
import { Page } from "@adeptus/core/web"
import { Button, IconButton, nothingOpen, notice, spacer, unseen, type Held, keepAt } from "../../design"
import type { Account } from "../../model/threads"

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
const records = ({ _tag }: Phase) => _tag === "Asking" || _tag === "Recording"
const quiet = (said = ""): Phase => ({ _tag: "Quiet", said })
const failed = (reason: string, again = false): Phase => ({ _tag: "Failed", reason, again })
const lost = failed("The page was reloaded before your words were written down, so that recording is gone. Record it again.")

/** What a reload of the tab leaves for each message box, beside the drafts: words that wait for it, and
 * whether a recording ended with the page. */
const storedAt = "adeptus-code:voice"
const Stored = Schema.fromJsonString(Schema.Struct({ words: Schema.Record(Schema.String, Schema.String), lost: Schema.Array(Schema.String) }))
const readStored = Option.liftThrowable(() => sessionStorage.getItem(storedAt))
const writeStored = Option.liftThrowable((words: ReadonlyMap<string, string>, lost: ReadonlyArray<string>) => {
  if (words.size + lost.length === 0) sessionStorage.removeItem(storedAt)
  else sessionStorage.setItem(storedAt, JSON.stringify({ words: Object.fromEntries(words), lost }))
})

/** A recording, from its start until its words are written down. Its box changes when New thread's
 * message starts a thread meanwhile. */
interface Job { readonly id: number; box: string }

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

/** What a message box holds for its recording: its `field`, `bar`, `button` and `cancel`. */
export type VoiceParts = Pick<Held, "find">

const makeDictation = Effect.gen(function* () {
  const able = yield* SubscriptionRef.make<Able>("unknown")
  const boxes = yield* SubscriptionRef.make<Readonly<Record<string, Phase>>>({})
  /** How many seconds the recording has taken. There is one at a time, since there is one voice. */
  const elapsed = yield* SubscriptionRef.make(0)
  const work = yield* FiberMap.make<number>()
  let last = 0
  const jobs = new Map<string, Job>()
  /** The message boxes on screen, each with its text field, its line, its microphone and what cancels a recording. */
  const shown = new Map<string, { readonly parts: VoiceParts }>()
  /** Words that came while their box wasn't on screen. */
  const kept = new Map<string, string>()
  /** The recordings that can be tried again. */
  const recordings = new Map<string, Blob>()
  /** The message that New thread sent, until the thread that it started opens. */
  let sent = ""
  let plan: Account["state"] | undefined
  let current: { readonly job: Job; readonly finish: Deferred.Deferred<void> } | undefined

  const show = (box: string, phase: Phase) => SubscriptionRef.update(boxes, (all) => ({ ...all, [box]: phase }))
  const phaseOf = (box: string) => Effect.map(SubscriptionRef.get(boxes), (all) => all[box] ?? quiet())
  const fieldOf = (box: string) => shown.get(box)?.parts.find("field") as HTMLTextAreaElement | undefined

  const save = (ended: ReadonlyArray<string>) => { writeStored(kept, ended) }
  /** Takes up what the page before a reload left, and leaves the same for the next. */
  let begun = false
  const begin = Effect.suspend(() => {
    if (begun) return Effect.void
    begun = true
    window.addEventListener("pagehide", () => {
      const all = SubscriptionRef.getUnsafe(boxes)
      save(Object.keys(all).filter((box) => {
        const phase = all[box]!
        return phase === lost || phase._tag !== "Quiet" && (phase._tag !== "Failed" || phase.again)
      }))
    })
    // The browser can also bring this page back as it was.
    window.addEventListener("pageshow", ({ persisted }) => { if (persisted) save([]) })
    const left = Option.getOrUndefined(Option.flatMap(readStored(), Schema.decodeUnknownOption(Stored)))
    if (!left) return Effect.void
    for (const [box, words] of Object.entries(left.words)) kept.set(box, words)
    save([])
    return Effect.forEach(left.lost, (box) => show(box, lost), { discard: true })
  })

  /** Whether someone looking at the app sees the line that says that it records. Its box can be on the page
   * and hidden, as behind a phone's list of threads, or be covered by a sheet. A menu over it was opened to choose
   * something for what is being said. */
  const seen = (box: string) => {
    const bar = shown.get(box)?.parts.find("bar")
    if (!bar?.checkVisibility()) return false
    // A phone's list leaves the page of New thread one pixel, for its title.
    for (let around = bar.parentElement; around; around = around.parentElement) if (around.getBoundingClientRect().width === 1) return false
    const { left, top, height } = bar.getBoundingClientRect()
    const over = document.elementFromPoint(left + 12, top + height / 2)?.closest("[role='dialog']:not(.menu), [role='alertdialog']")
    return !over || over.contains(bar)
  }

  /** Goes on to the text, unless the focus is elsewhere by now. The buttons of a recording go with it. On
   * a touch screen the text would open the keyboard, so there the focus goes to the microphone. */
  const goOn = (box: string) => {
    const active = document.activeElement
    if (active && active !== document.body && !active.closest(".voice, .voice-button")) return
    if (matchMedia("(pointer: coarse)").matches) shown.get(box)?.parts.find("button")?.focus()
    else fieldOf(box)?.focus()
  }
  const put = (box: string, words: string) => {
    const field = fieldOf(box)
    if (!field) {
      kept.set(box, [kept.get(box), words].filter(Boolean).join(" "))
      return save([])
    }
    insert(field, words)
    goOn(box)
  }

  /** Puts the words that wait for `box` in it, if it is on the page. */
  const deliver = (box: string) => Effect.sync(() => {
    const words = kept.get(box)
    if (!words || !fieldOf(box)) return
    kept.delete(box)
    put(box, words)
    save([])
  })

  const send = (job: Job, recording: Blob, full: boolean) => Effect.gen(function* () {
    yield* show(job.box, { _tag: "Writing", full })
    const words = yield* transcribed(recording)
    recordings.delete(job.box)
    yield* Effect.sync(() => put(job.box, words))
    yield* show(job.box, quiet("Your words are in the message box."))
  }).pipe(Effect.catch(({ reason, again }) => {
    if (again) recordings.set(job.box, recording)
    else recordings.delete(job.box)
    return show(job.box, failed(reason, again))
  }))

  const record = (job: Job) => Effect.gen(function* () {
    recordings.delete(job.box)
    yield* show(job.box, { _tag: "Asking" })
    const { blob, full, taken } = yield* Effect.scoped(Effect.gen(function* () {
      const recorder = yield* Effect.flatMap(microphone, startRecording)
      const finish = yield* Deferred.make<void>()
      yield* Effect.acquireRelease(Effect.sync(() => (current = { job, finish })), (mine) => Effect.sync(() => { if (current === mine) current = undefined }))
      yield* SubscriptionRef.set(elapsed, 0)
      yield* show(job.box, { _tag: "Recording" })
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
    if (taken < 0.5 || blob.size === 0) return yield* show(job.box, failed("That was too short. Press the button, speak, then press it again."))
    yield* send(job, blob, full)
  }).pipe(Effect.catch((reason) => show(job.box, failed(reason))))

  /** Runs in this service, since the box may leave the screen meanwhile. */
  const run = (box: string, effect: (job: Job) => Effect.Effect<void>) => Effect.suspend(() => {
    const job: Job = { id: ++last, box }
    jobs.set(box, job)
    return Effect.asVoid(FiberMap.run(work, job.id, Effect.ensuring(effect(job), Effect.sync(() => { if (jobs.get(job.box) === job) jobs.delete(job.box) }))))
  })
  const cancel = (box: string, said = "") => Effect.suspend(() => {
    const job = jobs.get(box)
    recordings.delete(box)
    return Effect.andThen(job ? FiberMap.remove(work, job.id) : Effect.void, show(box, quiet(said)))
  })
  /** Ends the recording in `box`, which goes on to be written down. */
  const finish = (box: string) => Effect.suspend(() => current?.job.box === box ? Effect.asVoid(Deferred.succeed(current.finish, undefined)) : Effect.void)
  /** Its box went out of sight. The microphone goes off, and what was said until then waits there. */
  const leave = (box: string) => Effect.flatMap(phaseOf(box), ({ _tag }) => _tag === "Asking" ? cancel(box) : finish(box))
  const watch = (job: Job | undefined) => Effect.gen(function* () {
    // Another tab or program in front hides nothing here: someone may look something up while speaking.
    while (job && jobs.get(job.box) === job) {
      if (records(yield* phaseOf(job.box)) && !seen(job.box)) return yield* leave(job.box)
      yield* Effect.sleep("250 millis")
    }
  })

  /** Gives `to`, a thread that began with what is in the box `from`, the words spoken there. */
  const move = (from: string, to: string) => Effect.gen(function* () {
    const { [from]: phase = quiet(), ...others } = yield* SubscriptionRef.get(boxes)
    const words = kept.get(from)
    kept.delete(from)
    if (words) kept.set(to, words)
    // Once the message box there has its draft, if it is there already.
    yield* FiberMap.run(work, ++last, Effect.delay(deliver(to), 0))
    const recording = recordings.get(from)
    if (recording) recordings.set(to, recording)
    recordings.delete(from)
    const job = jobs.get(from)
    if (phase._tag === "Asking") return yield* cancel(from)
    if (!job && !recording) return
    if (job) {
      jobs.delete(from)
      jobs.set(to, job)
      job.box = to
    }
    yield* SubscriptionRef.set(boxes, { ...others, [to]: phase })
    yield* finish(to)
  })

  return {
    able, boxes, elapsed,
    setPlan: (state: Account["state"] | undefined) => Effect.sync(() => { plan = state }),
    /** The button was pressed. */
    press: (box: string) => Effect.flatMap(phaseOf(box), Match.valueTags({
      Asking: () => cancel(box, "Cancelled."),
      Recording: () => finish(box),
      Writing: () => Effect.void,
      Quiet: () => start(box),
      // The button is off while a recording waits to be tried again.
      Failed: ({ again }) => again ? Effect.void : start(box),
    })),
    cancel: (box: string) => Effect.andThen(Effect.sync(() => goOn(box)), cancel(box, "Cancelled.")),
    retry: (box: string) => Effect.suspend(() => {
      const recording = recordings.get(box)
      return recording ? run(box, (job) => send(job, recording, false)) : Effect.void
    }),
    move,
    /** New thread's box is empty again, since the server took its message. */
    starts: (message: string) => Effect.sync(() => { sent = message.trim() }),
    /** Gives `to` the words spoken in `from` if it is the thread that began there with `message`. */
    began: (from: string, to: string, message: string) => Effect.suspend(() => {
      if (!sent || sent !== message.trim()) return Effect.void
      sent = ""
      return move(from, to)
    }),
    /** Whether a message box has what cancels its recording now, which the first Escape presses. */
    cancels: () => [...shown.values()].some(({ parts }) => parts.find("cancel") !== undefined),
    /** Holds the message box of `box` while it is on screen. Leaving ends its recording, and what was
     * said until then waits for the way back. */
    hold: (box: string, parts: VoiceParts) => Effect.suspend(() => {
      // Its own, since the same box can be held again before this ends.
      const mine = { parts }
      return Effect.gen(function* () {
        shown.set(box, mine)
        yield* begin
        if ((yield* SubscriptionRef.get(able)) === "unknown") yield* SubscriptionRef.set(able,
          !window.isSecureContext ? "insecure" : navigator.mediaDevices && "MediaRecorder" in window ? "yes" : "no")
        // After the draft is back, which else would think that it isn't needed.
        yield* Effect.yieldNow
        yield* deliver(box)
        const fork = Effect.runForkWith(yield* Effect.context())
        return yield* Effect.callback<never>(() => {
          const keys = (event: KeyboardEvent) => {
            if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || !parts.find("cancel") || !nothingOpen(document)) return
            // The page may use Escape too, to stop what runs. It hears so only while the key is handled.
            event.preventDefault()
            goOn(box)
            fork(cancel(box, "Cancelled."))
          }
          // ADEPTUS-WORKAROUND: `on` can't hear the document, and Escape cancels wherever the focus is.
          document.addEventListener("keydown", keys)
          return Effect.sync(() => document.removeEventListener("keydown", keys))
        })
      }).pipe(Effect.ensuring(Effect.suspend(() => {
        if (shown.get(box) !== mine) return Effect.void
        shown.delete(box)
        return leave(box)
      })))
    }),
  }

  function start(box: string): Effect.Effect<void> {
    // The server may not know yet, and then it says so afterwards.
    if (plan !== undefined && plan !== "connected") return show(box, failed("Voice needs your ChatGPT plan. Connect your plans, then try again."))
    return Effect.gen(function* () {
      // One voice, one recording: the other box writes down what it has.
      const other = Object.entries(yield* SubscriptionRef.get(boxes)).find(([, phase]) => records(phase))?.[0]
      if (other !== undefined && other !== box) yield* leave(other)
      yield* run(box, record)
      // Apart from the recording, since it can end that.
      yield* FiberMap.run(work, ++last, Effect.delay(watch(jobs.get(box)), "250 millis"))
    })
  }
})

/** The recordings of this tab, given with the layout's `provides`: they outlive the page they began on. */
export class Dictation extends Context.Service<Dictation, Effect.Success<typeof makeDictation>>()("harness/Dictation") {
  static readonly layer = Layer.effect(Dictation, makeDictation)
}

/** Tells the message boxes whether the ChatGPT plan is connected, as the server last knew. */
export const tellPlan = Page.ref<HTMLElement, { readonly state: Account["state"] | undefined }>()((_, { state }) => Effect.flatMap(Dictation, ({ setPlan }) => setPlan(state)))

const holdBox = Page.ref<HTMLElement, { readonly box: string; readonly parts: Held }>()((bar, { box, parts }, _, signal) => {
  keepAt(parts.spot("bar"), bar, signal)
  return Effect.flatMap(Dictation, ({ hold }) => hold(box, parts))
})

/** The microphone beside Send, once the page knows that this browser can record. */
export const VoiceButton = Page.component(
  { uses: { voice: Dictation }, follows: ({ voice }) => ({ able: voice.able, boxes: voice.boxes }) },
  ({ id, box, parts }: { readonly id: string; readonly box: string; readonly parts: Held }, { voice }, ui, { able, boxes }) => {
    // Its place is free from the first paint, so nothing beside it moves once the page knows, and stays free if
    // there is none after all.
    if (able !== "yes") return ui.el("span", { class: "icon-button voice-button js-only", "aria-hidden": "true" })
    const phase = boxes[box] ?? quiet()
    const { _tag } = phase
    const waits = _tag === "Failed" && phase.again
    const [icon, label] = Match.value(_tag).pipe(
      Match.when("Recording", () => ["check", "Finish recording"] as const),
      Match.when("Asking", () => ["mic", "Cancel recording"] as const),
      Match.when("Writing", () => ["mic", "Writing down what you said"] as const),
      Match.orElse(() => ["mic", waits ? "Try the last recording again or delete it first" : "Record a message"] as const),
    )
    return IconButton(ui, { id, icon, label, class: "voice-button", busy: _tag === "Writing" || waits, attrs: {
      ref: parts.ref("button"),
      title: label, ...(_tag === "Recording" && { "data-on": "" }),
      // The text keeps the caret, and a phone its keyboard, so one can type on.
      on: { click: () => voice.press(box), mousedown: (event: MouseEvent) => Effect.sync(() => event.preventDefault()) },
    } })
  },
)

/** Stops the turn from above the message box while that one records: beside the button that ends the
 * recording, it would be pressed for it. */
export const StopWhileRecording = Page.component(
  { uses: { voice: Dictation }, follows: ({ voice }) => ({ boxes: voice.boxes }) },
  ({ id, box, attrs }: { readonly id: string; readonly box: string; readonly attrs: Parameters<typeof Button>[1]["attrs"] }, _, ui, { boxes }) =>
    records(boxes[box] ?? quiet()) ? Button(ui, { id, submit: true, look: "text", class: "stop", text: "Stop turn", attrs }) : ui.el("span", { hidden: true }),
)

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`

/** How the recording of a message box is doing, below its text. It takes no room without one. `linked`
 * draws words with their link, and `first` says why there is no microphone. */
export const VoiceBar = Page.component(
  { uses: { voice: Dictation }, follows: ({ voice }) => ({ able: voice.able, boxes: voice.boxes, elapsed: voice.elapsed }) },
  ({ id, box, parts, first, linked }: { readonly id: string; readonly box: string; readonly parts: Held; readonly first: boolean; readonly linked: (ui: Page.TemplateUI, text: string) => ReadonlyArray<Page.TemplateNode | string> }, { voice }, ui, { able, boxes, elapsed }) => {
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
    const cancel = Button(ui, { key: "cancel", id: id + "-cancel", look: "text", text: "Cancel", ...(records(phase) && { class: "voice-cancel" }), attrs: { ...(records(phase) && { ref: parts.ref("cancel") }), "aria-label": "Cancel recording", on: { click: () => voice.cancel(box) } } })
    return ui.el("div", { class: "voice", ref: holdBox({ box, parts }) },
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
        ...(phase.again ? [
          Button(ui, { key: "again", id: id + "-again", look: "text", text: "Try again", attrs: { on: { click: () => voice.retry(box) } } }),
          Button(ui, { key: "delete", id: id + "-delete", look: "text", text: "Delete", attrs: { "aria-label": "Delete the recording", on: { click: () => voice.cancel(box) } } }),
        ] : [IconButton(ui, { key: "close", id: id + "-close", icon: "x", label: "Dismiss", attrs: { on: { click: () => voice.cancel(box) } } })]))]),
    )
  },
)
