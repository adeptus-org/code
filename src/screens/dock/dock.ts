import { Effect, Match } from "effect"
import { Navigator, Page, RouterStatus } from "@adeptus/core/web"
import { requestsOf, took, troubleOf } from "../../model/groups"
import { Button, buttonLink, type Held, icon, type IconName, notice, spacer, unseen } from "../../design"
import { doing } from "../../model/step"
import { backgroundCommands, type Pane, type ReadThread } from "../../model/turn"
import type { ThreadSummary } from "../../model/threads"
import { Dictation, StopWhileRecording } from "../voice/voice"
import { Composer } from "../composer/composer"
import { messageForm } from "../composer/keep-draft"
import { answer, reply, replyBeside, retry, stop, stopBeside } from "../parts/actions"
import { refusalOf, threadField } from "../parts/forms"
import { glyph } from "../parts/glyph"
import { heldPress } from "../parts/guard"
import { Landmarks } from "../parts/landmarks"
import { failureOf, lineWords, waitingFor } from "../parts/standing"
import { titleOf } from "../parts/words"
import { panes, problem, stateOf } from "../thread/panes"
import { type DockState, makeKeys } from "./keys"
import { Later } from "./later"
import { mergeSteps, mergingOf } from "./merging"
import { askDock, dockHead, type DockProps, FailedDock, heldDock, heldEnter, type Lead } from "./requests"

/** A helper's dock. It takes no instructions here, only Stop. */
const HelperBar = Page.component({ uses: { nav: Navigator, landmarks: Landmarks } }, ({ thread, lead, asks, link, stop }: { readonly thread: ThreadSummary; readonly lead: Lead; readonly asks: boolean; readonly link: ReturnType<Held["ref"]>; readonly stop: Page.TemplateNode | undefined }, { nav, landmarks }, ui) => {
  const { pane } = lead
  const href = lead.href(asks ? undefined : thread.id)
  // With the commander on screen, its text field is the place to go, and on a phone its tab.
  const toLead = (pane: Pane) => (event: MouseEvent) => Effect.suspend(() => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return Effect.void
    event.preventDefault()
    // The router has nowhere to go when the address stays the same.
    return (href === location.pathname + location.search ? Effect.void : nav.go(href, { history: "replace" })).pipe(Effect.andThen(Effect.sync(() => {
      landmarks.find(`tab ${pane}`)?.click()
      requestAnimationFrame(() => landmarks.find(`write ${pane}`)?.focus())
    })))
  })
  return ui.el("section", { class: "dock bar", key: "bar", "aria-label": "Instructions" },
    ui.el("p", {}, glyph(ui, lead.thread), asks ? ui.el("span", {}, "The commander is asking you about this")
      : ui.el("span", { class: "cut-name" }, ui.el("span", {}, "Only the commander gives"), ui.el("span", { class: "who" }, " " + titleOf(thread.title)), ui.el("span", {}, " instructions"))),
    ui.el("div", { class: "bar-acts" }, ...(stop ? [stop] : []),
      buttonLink(ui, { look: "main", href, text: asks ? "See the request" : "Message the commander", attrs: { ref: link, ...(pane && { on: { click: toLead(pane) } }) } })))
})

/** Above a message about one helper, what else the commander needs from the person. That doesn't take
 * the message box's place meanwhile: what is written would answer it. */
const setAside = (ui: Page.TemplateUI, mark: IconName, said: ReadonlyArray<Page.TemplateNode | string>, link: string, href: string) =>
  ui.el("div", { class: "strip", key: "aside" }, icon(ui, mark), ui.el("strong", { class: "cut-name" }, ...said), spacer(ui),
    buttonLink(ui, { look: "text", href, text: link, attrs: { "data-router-history": "replace" } }))

/** The bottom of a thread: the message box, or what the thread needs instead. */
export const Dock = Page.component(
  {
    uses: { ...panes, router: RouterStatus, landmarks: Landmarks, voice: Dictation },
    follows: (services, { pane, thread }: { readonly pane: Pane; readonly thread: ReadThread }) => ({
      prompt: services[pane].of(thread.log).prompt,
      status: services[pane].of(thread.log).status,
      steps: services[pane].of(thread.log).steps,
      elapsed: services[pane].of(thread.log).elapsed,
      answered: services.router.form(answer),
      retried: services.router.form(retry),
      replied: services.router.form(pane === "main" ? reply : replyBeside),
      stopped: services.router.form(pane === "main" ? stop : stopBeside),
    }),
    state: (): DockState & { readonly keys: ReturnType<typeof makeKeys> } => ({ asks: "", by: "key", quiet: false, keys: makeKeys() }),
  },
  (props: DockProps, { landmarks, voice }, ui, { prompt, status, steps, elapsed, answered, retried, replied, stopped }) => {
    const { pane, thread } = props
    const { parts, answers, connect, on } = ui.state.value.keys
    const field = landmarks.ref(`write ${pane}`, parts.spot("field"))
    const merging = thread.worktree?.state === "merging"
    const state = prompt === "" ? (merging ? "done" : thread.state) : stateOf(status)
    const running = state === "running"
    // Only what the server read after this turn ended says what the turn left behind.
    const known = running || thread.state === "running" && !merging ? undefined : thread
    const trouble = known && troubleOf({ ...known, state, inactive: false })
    const waiting = waitingFor({ ...thread, state })
    const left = running && prompt && status._tag === "Running" && status.waiting ? backgroundCommands(status.waiting) : ""
    // A commander asks for its helpers, also while it works.
    const requests = props.lead ? [] : requestsOf([...(known ? [{ ...known, state, inactive: false }] : []), ...thread.asking])
    const request = requests[0]
    const helper = thread.crewed.find(({ id }) => id === props.about)
    const writing = helper !== undefined && !merging
    const shows = props.lead ? "bar" : writing ? "message" : request ? "ask" : running ? "message" : state === "failed" ? "failed" : merging ? "checking" : trouble === "held" ? "held" : "message"

    // The router keeps a form's result by the page's path, so one for a thread that was beside before
    // is still here. A result is shown on the thread it was for.
    const mine = <R extends { readonly _tag: string }>(run: R) =>
      "input" in run && (run.input as { readonly thread?: string }).thread === thread.id
    // The page's own thread is in its path.
    const own = pane === "main" || mine(replied)
    const answering = request !== undefined && "input" in answered && answered.input.thread === request.id && answered.input.at === String(request.askedAt ?? "")
    // One that was answered elsewhere is gone, and its refusal has no other place.
    const late = !answering && "input" in answered && [thread, ...thread.crewed].some(({ id }) => id === answered.input.thread) ? refusalOf(answered) : ""
    // An answered request stays on screen until the page has read what came after it.
    const settled = answering && answered._tag === "Succeeded"
    const busy = settled || (answering && answered._tag === "Pending") || (mine(retried) && retried._tag === "Pending") || (own && replied._tag === "Pending")
    // A helper can also wait for someone's answer, which would start it again.
    const waits = props.lead !== undefined && !running && thread.state !== "running" && thread.pulse?.health.word === "Waiting"
    const stoppable = running || waiting !== "" || merging || waits
    const asks = shows === "ask" ? request!.id + request!.askedAt + JSON.stringify(request!.ask) : shows + thread.turns + (shows === "bar" && stoppable ? "stop" : "")
    const held = ui.state.value.asks === asks && !busy ? ui.state.value.by : undefined
    const early = held === "press" ? heldPress : ""
    const said = [held === "key" ? heldEnter : "", answering ? refusalOf(answered) : "", mine(retried) ? refusalOf(retried) : ""].filter(Boolean).join(" ")
    const otherStop = "input" in stopped && ((stopped.input.thread !== undefined && stopped.input.thread !== thread.id)
      || (stopped.input.turns !== undefined && stopped.input.turns !== String(thread.turns)))
    const notStopped = stoppable && !otherStop ? refusalOf(stopped) : ""
    const stopping = { ...props.stop, form: pane + "-stop", ref: parts.ref(waiting ? "stop crew" : "stop") }
    const stopButton = (look: "text" | "plain", name: string) => Button(ui, { id: pane + "-stop-turn", submit: true, look, class: name, text: "Stop", attrs: stopping })

    const announced = Match.value(shows).pipe(
      Match.when("ask", () => "Needs your answer"),
      Match.when("failed", () => "Turn failed"),
      Match.when("checking", () => "Checking and merging"),
      Match.when("held", () => "Finished, but not merged"),
      Match.orElse(() => running ? (left ? "Waiting for " + left : lineWords(thread) || "Working") : waiting || (state === "stopped" || thread.stopped ? "Stopped" : prompt && status._tag === "Done" ? `Finished in ${took(elapsed)}` : "")),
    )
    const step = steps.at(-1)
    const strip = running
      ? [ui.el("div", { class: "strip", key: "strip" }, glyph(ui, { ...thread, state: "running", waiting: left !== "" }),
        ui.el("strong", {}, left ? "Waiting for " + left : step?.state === "running" ? doing(step.name) : "Working"), ...(step?.state === "running" ? [ui.el("code", {}, step.label)] : []),
        // The message box has its own, except while it records.
        ...(shows === "ask" ? [spacer(ui), stopButton("text", "stop")]
          : shows === "message" ? [spacer(ui), StopWhileRecording(ui, { key: "stop", id: pane + "-stop-turn", box: thread.id, attrs: stopping })] : []))]
      : waiting ? [ui.el("div", { class: "strip", key: "strip" }, icon(ui, "hourglass"), ui.el("strong", {}, waiting), spacer(ui), stopButton("text", "stop"))]
      : thread.pulse?.health.word === "Built" ? [ui.el("div", { class: "strip", key: "strip" }, icon(ui, "hourglass"), ui.el("strong", {}, thread.pulse.health.reason))]
      : thread.worktree?.state === "merged" && thread.worktree.helps ? [ui.el("div", { class: "strip", key: "strip", "data-tone": "merged" }, icon(ui, "check"), ui.el("strong", {}, "Finished"))]
      : thread.worktree?.state === "merged" ? [ui.el("div", { class: "strip", key: "strip", "data-tone": "merged" }, icon(ui, "gitMerge"),
        ui.el("strong", {}, thread.worktree.target ? "Merged into " + thread.worktree.target : "Merged"), spacer(ui), ui.el("code", {}, thread.worktree.detail ?? ""))]
      : []
    const later = Later(ui, { key: "later", pane, thread })
    return ui.el("div", { class: "composer-area", ref: connect({ pane, shows: asks, update: ui.state.update, cancels: voice.cancels }), on },
      unseen(ui, announced, true),
      ui.el("form", { id: stopping.form, method: "post", hidden: true }, ...(pane === "side" ? [threadField(ui, thread.id)] : []),
        ui.el("input", { type: "hidden", name: "turns", value: String(thread.turns) })),
      notice(ui, [notStopped && "Not stopped: " + notStopped, late].filter(Boolean).join(" ")),
      Match.value(shows).pipe(
        Match.when("bar", () => HelperBar(ui, { key: "bar", thread, lead: props.lead!, link: parts.ref("field"), asks: trouble === "question" || trouble === "approval",
          stop: stoppable ? stopButton("plain", "halt") : undefined })),
        Match.when("ask", () => askDock(ui, props, request!, request!.ask!, {
          helper: request!.id === thread.id ? undefined : titleOf(request!.title), more: requests.length - 1, busy, said, early, field, answers, shown: parts.ref("command"), quiet: ui.state.value.quiet, strip: [...(running || waiting ? strip : []), later],
        })),
        Match.when("failed", () => FailedDock(ui, { ...props, key: "failed" + thread.turns, reason: problem(status) || failureOf(thread), busy, early, field, answers, said: said || (own ? refusalOf(replied) : "") })),
        Match.when("checking", () => ui.el("section", { class: "dock", key: "checking", "aria-label": "Merge" },
          dockHead(ui, "checking", "Checking and merging", "", stopButton("text", "stop")), mergeSteps(ui, mergingOf(thread), true))),
        Match.when("held", () => heldDock(ui, props, busy, said || (own ? refusalOf(replied) : ""), early, field, answers)),
        Match.when("message", () => messageForm(ui, { class: "dock", key: "message", content: (draft) => [
          ...(pane === "side" ? [threadField(ui, thread.id)] : []),
          ...(!writing ? []
            : request ? [setAside(ui, request.ask?.command === undefined ? "question" : "terminal", [ui.el("span", { class: "who" }, titleOf(request.title)), ui.el("span", {}, " needs you")], "See the request", props.address())]
            : state === "failed" ? [setAside(ui, "alert", ["The last turn failed"], "See why", props.address())]
            : trouble === "held" ? [setAside(ui, "alert", ["Not merged"], "See why", props.address())] : []),
          ...strip,
          later,
          Composer(ui, {
            draft,
            field: parts.spot("field"),
            at: pane === "main" ? "" : "side-",
            providers: props.providers,
            limits: props.limits,
            // A new turn may arrive mid-keystroke. Keep the same textarea until the thread changes.
            key: thread.id,
            thread,
            intent: props.reply,
            about: { helpers: thread.crewed, helper, stays: thread.ask !== undefined || thread.asking.length > 0, href: props.address, open: thread.crewed.find(({ id }) => id === props.open) },
            placeholder: running ? "Add something while it works" : props.placeholder ?? "Ask for a follow-up",
            choice: thread,
            ...(running && { stop: stopping }),
          })] })),
        Match.exhaustive,
      ))
  },
)
