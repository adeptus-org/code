import { Effect, Match, Option } from "effect"
import { Form, Navigator, Page, RouterStatus } from "@adeptus/core/web"
import { Button, choice, choices, type Held, held, hint, icon, notice, radio, split, type Spot, TextField } from "../../design"
import type { Pane, When } from "../../model/turn"
import { Effort, type HelperName, type Limits, type Mode, Model, type OpenThread, providerOf, type Providers } from "../../model/threads"
import { VoiceBar, VoiceButton } from "../voice/voice"
import { type Intent, reply, replyBeside, start } from "../parts/actions"
import { glyph } from "../parts/glyph"
import { type Landmark, Landmarks, writeIn } from "../parts/landmarks"
import { threadHref } from "../parts/links"
import { Room } from "../parts/room"
import { linked, titleOf } from "../parts/words"
import { newDraft } from "./drafts"
import { type Draft, keepDraft, nameOpen } from "./keep-draft"
import { type Asked, backOf, effortItems, effortLabel, modelName, modelOptions, modelPicker, modeOptions, setup } from "./models"
import { Picks, runsNext } from "./picks"

/** Enter sends, and Shift+Enter starts a line. A touch keyboard has no Shift+Enter, so there Return
 * starts one. While a turn runs there is no button to send with, so Enter does nothing. */
const sendOnEnter = (event: KeyboardEvent, send: () => HTMLElement | undefined) => Effect.sync(() => {
  const anyway = event.metaKey || event.ctrlKey
  if (event.key !== "Enter" || event.isComposing || event.shiftKey || event.altKey || (!anyway && matchMedia("(pointer: coarse)").matches)) return
  event.preventDefault()
  if (!event.repeat) send()?.click()
})

/** Whom a commander's message box writes about. The page's address holds it, so a link can name a
 * helper, and it works without JavaScript. */
export interface Addressing {
  readonly helpers: ReadonlyArray<HelperName>
  readonly helper: HelperName | undefined
  /** Whether the name stays once its message is sent. While a request waits, that would take the
   * message box's place, and the next message about the helper would answer it. */
  readonly stays: boolean
  /** This page with another helper named, or none. */
  readonly href: (helper?: string) => string
  /** The helper open beside its commander. The message box names it by itself. */
  readonly open: HelperName | undefined
}

/** What is typed after an @, up to the caret. A name can have spaces. */
const mentionIn = (field: HTMLTextAreaElement) => /(?:^|\s)@((?:[^\s@][^\n@]*)?)$/.exec(field.value.slice(0, field.selectionStart))?.[1]

/** Puts the focus into the text field of the page's own thread, once it is there. */
export const startWriting = Page.ref<HTMLElement>()(() => writeIn("main"))

/** Naming a helper, also by a link on the same page, goes on to what to say about it. */
const writeNext = Page.ref<HTMLElement, { readonly pane: Pane }>()((_, { pane }) => writeIn(pane))
const keepInView = Page.ref<HTMLElement, { readonly active: boolean }>()((option, { active }) => Effect.sync(() => {
  if (active) option.scrollIntoView({ block: "nearest" })
}))

/** A helper's name in a message or in the message box. */
export const helperChip = (ui: Page.TemplateUI, helper: HelperName, ...end: ReadonlyArray<Page.TemplateNode>) =>
  [glyph(ui, helper, true), ui.el("span", {}, titleOf(helper.title)), ...end]

/** The helper that a message is about, before its words. */
export const drawChip = (ui: Page.TemplateUI, about: string | undefined, crewed: ReadonlyArray<HelperName>) => {
  const helper = crewed.find(({ id }) => id === about)
  return helper ? [ui.el("a", { class: "helper-chip", href: threadHref(helper.id) }, ...helperChip(ui, helper)), " "]
    : about ? [ui.el("span", { class: "helper-chip" }, ui.el("span", {}, "A deleted helper")), " "] : []
}

/** What New thread's message box asks where no crew stands beside it. */
export const agentDoes = "What should the agent do?"

// The field's error and the button's pending state come from the form's status.
// The mode and model start from `choice`, the thread's last, until the user picks another;
// each thread draws its own composer, so a pick never carries over to another thread.
// `at` prefixes the ids, so two composers can share a page (two threads side by side).
export const Composer = Page.component(
  {
    uses: { status: RouterStatus, room: Room, nav: Navigator, picks: Picks, landmarks: Landmarks },
    follows: ({ status, room, picks }) => ({ start: status.form(start), reply: status.form(reply), replyBeside: status.form(replyBeside), room, picked: picks.all }),
    state: () => ({
      mode: null as Mode | null,
      // Whether the next message ends the step of whoever it is for, or waits for the turn that runs to end, or for the
      // helper that it names to be done.
      when: "now" as When,
      // The helpers offered after an @, by what is typed of a name, and the one Enter picks.
      mention: null as { readonly typed: string; readonly active: number } | null,
      // The message that named a helper is sent, and the address still holds the name.
      sent: false,
      // The helper that was named because it is open.
      named: undefined as HelperName | undefined,
      // The open helper that the message box has heard of, so a name that was removed stays away.
      opened: undefined as string | undefined,
      parts: held(),
    }),
  },
  (
    props: {
      readonly at: string
      readonly draft: Draft
      /** Holds the text field for what is around the message box. */
      readonly field?: Spot
      readonly intent: Intent<"start" | "reply" | "replyBeside">
      readonly placeholder: string
      readonly choice: Asked
      readonly thread?: OpenThread
      readonly about?: Addressing
      readonly providers: Providers
      readonly limits: Limits | undefined
      /** The Stop button's form and what it posts, while a turn runs. */
      readonly stop?: Intent<"stop" | "stopBeside"> & { readonly form: string; readonly ref?: ReturnType<Held["ref"]> }
    },
    { nav, picks, landmarks },
    ui,
    { room, picked, ...forms },
  ) => {
    const pane: Pane = props.at === "" ? "main" : "side"
    // The same composer starts a thread or answers in one; its form is the one it posts.
    const latest = forms[props.intent.value]
    // The router keeps a result by the page's path, so one from a thread that was beside before is
    // still here.
    const run = "input" in latest && "thread" in latest.input && latest.input.thread !== props.thread?.id ? { _tag: "Idle" as const } : latest
    const mode = ui.state.value.mode ?? props.choice.mode
    // A thread's message box has its ID, and so do the words spoken there and the model picked for it.
    const box = props.thread?.id ?? newDraft
    const { model, effort } = runsNext(picked[box], props.choice)
    const provider = providerOf(model)
    const pending = run._tag === "Pending"
    const issues = Form.field(run, { name: "prompt", id: props.at + "prompt" })
    const refused = Match.value(run).pipe(
      Match.tag("Refused", ({ error }) => error),
      Match.tag("Failed", ({ message }) => message),
      // What the field got wrong shows below it.
      Match.orElse(() => ""),
    )
    const { label, icon: mark, start: starts } = modeOptions.find(({ value }) => value === mode)!
    const choose = {
      mode: (mode: Mode) => ui.state.update((s) => ({ ...s, mode })),
      model: (model: Model) => picks.pick(box, { model }, props.choice),
      effort: (effort: Effort) => picks.pick(box, { effort }, props.choice),
      when: (when: When) => ui.state.update((s) => s.when === when ? s : { ...s, when }),
    }
    // The agent at work can't change its mode, model or effort, so what needs another waits for the next turn.
    const runs = runsNext(undefined, props.choice)
    const apart = props.stop === undefined ? undefined : mode !== props.choice.mode ? "This turn runs in another mode, so yours is the next one."
      : model !== runs.model || effort !== runs.effort ? `This turn runs on ${modelName(runs.model)} with ${effortLabel(runs.effort).toLowerCase()} effort, so yours is the next one.` : undefined
    const reader = props.thread?.crewed.length ? "commander" : "agent"
    const textarea = () => landmarks.find(`write ${pane}` satisfies Landmark) as HTMLTextAreaElement | undefined
    const write = Effect.provideService(writeIn(pane), Landmarks, landmarks)
    const { named } = ui.state.value
    const chosen = ui.state.value.sent ? undefined : props.about?.helper
    // By its name now: it can be renamed while it is named here.
    const helper = chosen ?? props.about?.helpers.find(({ id }) => id === named?.id) ?? named
    // The choices are about the work of the helper that is named, while it has some.
    const works = helper?.state === "running" ? helper : undefined
    const last = works && !apart ? "done" : "after"
    // One that hasn't begun has no step to end.
    const cuts = works?.waiting !== true
    const when = cuts && ui.state.value.when === "cut" ? "cut" : apart || !["now", "cut"].includes(ui.state.value.when) ? last : "now"
    // `nameOpen` runs on every draw, and a new state draws again, so both keep the state when nothing changed.
    const name = (named: HelperName | undefined) => ui.state.update((s) => s.named?.id === named?.id ? s : { ...s, named })
    const opened = (writing: boolean) => ui.state.update((s) => {
      const open = props.about?.open
      return s.opened === open?.id ? s : { ...s, opened: open?.id, ...(!writing && { named: open }) }
    })
    const sent = (sent: boolean) => ui.state.update((s) => ({ ...s, sent }))
    /** Names a helper, or none, and goes on writing. */
    const address = (id?: string) => Effect.suspend(() => {
      if (!props.about) return Effect.void
      // One that the address doesn't hold goes without it.
      if (id === undefined && chosen === undefined) return Effect.andThen(name(undefined), write)
      const go = Effect.andThen(nav.go(props.about.href(id), { history: "replace" }), write)
      return id === undefined ? sent(true).pipe(Effect.andThen(go), Effect.ensuring(sent(false))) : Effect.andThen(sent(false), go)
    })
    const { mention, parts } = ui.state.value
    const offer = (mention: { readonly typed: string; readonly active: number } | null) => ui.state.update((s) => ({ ...s, mention }))
    const found = mention === null ? [] : (props.about?.helpers ?? []).filter(({ title }) => {
      const [name, typed] = [titleOf(title).toLowerCase(), mention.typed.toLowerCase()]
      // Past the first word, it is a name only as long as it reads like one.
      return typed.includes(" ") ? name.startsWith(typed) : name.includes(typed)
    })
    const active = mention === null || found.length === 0 ? 0 : mention.active % found.length
    const pick = ({ id }: HelperName) => Effect.suspend(() => {
      const field = textarea()
      const typed = field && mentionIn(field)
      if (field && typed !== null && typed !== undefined) {
        field.setRangeText("", field.selectionStart - typed.length - 1, field.selectionStart, "end")
        field.dispatchEvent(new Event("input", { bubbles: true }))
      }
      return Effect.andThen(offer(null), address(id))
    })
    const step = (by: number) => offer({ typed: mention?.typed ?? "", active: (active + by + found.length) % found.length })
    const keys = (event: KeyboardEvent): Effect.Effect<void> => {
      if (found.length === 0 || event.isComposing) return sendOnEnter(event, () => parts.find("send"))
      const act = Match.value(event.key).pipe(
        Match.when("ArrowDown", () => step(1)),
        Match.when("ArrowUp", () => step(-1)),
        Match.whenOr("Enter", "Tab", () => pick(found[active]!)),
        // Handled here, so it doesn't also stop the turn.
        Match.when("Escape", () => offer(null)),
        Match.option,
      )
      if (Option.isNone(act)) return Effect.void
      event.preventDefault()
      return act.value
    }
    const said = notice(ui, linked(ui, refused || (props.providers[provider] ? "" : setup(provider))))
    const microphone = VoiceButton(ui, { key: "voice", id: props.at + "voice", box, parts })
    const send = { id: props.at + "send", submit: true, busy: pending || !props.providers[provider], class: "send" }
    const posts = { ...props.intent, ref: parts.ref("send") }
    return ui.el(
      "div",
      {
        class: "composer",
        ref: keepDraft({
          draft: props.draft, field: textarea,
          id: box, turns: props.thread?.turns ?? 0, latest: props.thread?.latest ?? "", queued: props.thread?.queued ?? [], mode, model, effort,
          accepted: run._tag === "Succeeded" ? run.input.prompt : undefined,
          refused: run._tag === "Refused",
          // The one that is open keeps its name, for the next message about it.
          sent: Effect.andThen(Effect.andThen(choose.when("now"), name(props.about?.open)), chosen && !props.about?.stays ? address() : Effect.void),
          about: named?.id,
          restore: ({ about, mode, model, effort }) => Effect.andThen(picks.pick(box, { model, effort }, props.choice), ui.state.update((s) => ({ ...s, mode, named: props.about?.helpers.find(({ id }) => id === about) }))),
        }),
      },
      ui.el("div", { class: "write", id: props.at + "write", ...(props.about && { ref: nameOpen({ draft: props.thread?.id, field: textarea, opened }) }) },
      ui.el("div", { class: "about" }, ...(helper ? [
        ui.el("input", { type: "hidden", name: "about", value: helper.id }),
        ui.el("span", { class: "helper-chip", key: helper.id, ...(chosen && { ref: writeNext({ pane }) }) }, ...helperChip(ui, helper,
          ui.el("a", {
            href: props.about!.href(), "data-router-history": "replace", "aria-label": `Remove ${titleOf(helper.title)}`,
            on: { click: (event: MouseEvent) => Effect.suspend(() => {
              event.preventDefault()
              return address()
            }) },
          }, icon(ui, "x", { size: 12 })))),
      ] : [])),
      TextField(ui, { id: props.at + "prompt-field", name: "prompt", label: "Message", look: "flat", error: issues.issues.map((issue) => issue.message).join(" "), area: {
        ref: landmarks.ref(`write ${pane}` satisfies Landmark, parts.spot("field"), ...(props.field ? [props.field] : [])), rows: 1, required: true, placeholder: props.thread === undefined && room === "phone" ? agentDoes : props.placeholder,
        // A link that names a helper goes on to what to say about it.
        ...(chosen && { "data-router-focus": "" }),
        ...(found.length > 0 && { "aria-autocomplete": "list", "aria-controls": props.at + "mentions", "aria-activedescendant": `${props.at}mention-${active}` }),
        on: {
          keydown: keys,
          input: (event: Event) => Effect.suspend(() => {
            // Before the message box draws itself again, which begins the draft anew.
            props.draft.written()
            if (!props.about?.helpers.length) return Effect.void
            const typed = mentionIn(event.currentTarget as HTMLTextAreaElement)
            return typed === undefined && mention === null ? Effect.void : offer(typed === undefined ? null : { typed, active: 0 })
          }),
          ...(props.about?.helpers.length && {
            blur: () => (mention === null ? Effect.void : offer(null)),
          }),
        },
      } })),
      ...(found.length > 0 ? [ui.el("div", { class: "menu mentions", key: "mentions", id: props.at + "mentions", role: "listbox", "aria-label": "Helpers" }, ...found.map((helper, index) =>
        ui.el("div", {
          key: helper.id, id: `${props.at}mention-${index}`, role: "option", "aria-selected": String(index === active), ref: keepInView({ active: index === active }),
          // The message box keeps the focus.
          on: { mousedown: (event: MouseEvent) => Effect.sync(() => event.preventDefault()), click: () => pick(helper) },
        }, ...helperChip(ui, helper))))] : []),
      VoiceBar(ui, { key: "voice-bar", id: props.at + "voice", box, parts, first: props.thread === undefined, linked }),
      // A new thread on a phone has the whole screen, so every choice is on it.
      ...(props.thread === undefined && room === "phone" ? [ui.el("div", { class: "setup", key: "setup" },
        ui.el("div", { class: "setup-choices" },
          ui.el("div", { class: "modes", role: "radiogroup", "aria-label": "Mode" }, ...modeOptions.map(({ value, label, icon: mark, short }) =>
            radio(ui, { id: props.at + "mode", name: "mode", value, chosen: value === mode, class: "mode", onChoose: choose.mode },
              icon(ui, mark), ui.el("b", {}, label), ui.el("small", {}, short)))),
          ui.el("div", { class: "models", role: "radiogroup", "aria-label": "Model" },
            ...modelOptions.filter(({ value }) => props.providers[providerOf(value)]).map(({ value, label }) =>
              choice(ui, { id: props.at + "model", name: "model", value, label, icon: glyph(ui, { model: value, state: "done" }), chosen: value === model, note: backOf(value, props.limits), onChoose: choose.model })),
            ...(["claude", "codex"] as const).filter((id) => !props.providers[id]).map((id) =>
              ui.el("a", { key: id, class: "choice", href: "/connect" }, "Set up " + (id === "claude" ? "Claude Code" : "Codex"))))),
        said,
        ui.el("div", { class: "setup-end" },
          choices(ui, { look: "plain", text: ["Effort", ui.el("small", {}, effortLabel(effort))], group: "Effort" }, ...effortItems(ui, { at: props.at, model, effort, onEffort: choose.effort })),
          microphone,
          Button(ui, { ...send, look: "main", wide: true, icon: mark, text: pending ? "Starting…" : starts, attrs: posts })))] : [ui.el(
        "div",
        { class: "controls", key: "controls" },
        modelPicker(ui, { at: props.at, model, effort, providers: props.providers, limits: props.limits, onModel: choose.model, onEffort: choose.effort }),
        // They go to a next line together. The microphone is last: what stands before it changes when a turn
        // ends or words arrive, and it must stay under the pointer that is about to press it again.
        // A helper that is named and at work has the choices of Send also while its commander rests.
        ui.el("div", { class: "ends", key: "ends" }, ...(props.stop !== undefined || works ? [
          ui.el("input", { key: "mode", type: "hidden", name: "mode", value: mode }),
          // Only once there is something to send.
          ui.el("span", { key: "send", class: "send-when" },
            Button(ui, { ...send, look: "text", text: pending ? "Sending…" : when === "cut" ? "Send now" : when === "now" ? "Send" : "Send after", attrs: posts }),
            choices(ui, { look: "text", label: "When it is read", group: "When it is read" },
              ...(cuts ? [choice(ui, { id: props.at + "when", name: "when", value: "cut", label: "Now", about: works ? `${titleOf(works.title)} stops its step and reads this first.` : "Stops its step and reads this first.", icon: "squareFill", chosen: when === "cut", onChoose: choose.when })] : []),
              ...(apart ? [] : [choice(ui, { id: props.at + "when", name: "when", value: "now", label: "At the next step", about: works === undefined ? `The ${reader} reads it while it works and goes on with both.` : `${titleOf(works.title)} reads it ${works.waiting ? "when it starts, with its work." : "while it works and goes on with both."}`, icon: "arrowRight", chosen: when === "now", onChoose: choose.when })]),
              choice(ui, { id: props.at + "when", name: "when", value: last, label: last === "done" ? "When it's done" : "When this turn ends", about: apart ?? (works ? `${titleOf(works.title)} reads it after its work.` : "It starts the next turn."), icon: "hourglass", chosen: when === last, onChoose: choose.when }))),
          ...(props.stop ? [Button(ui, { key: "stop", id: props.at + "stop", submit: true, look: "stop", icon: "squareFill", text: ["Stop", hint(ui, "esc")], attrs: props.stop })] : [])]
          : [split(ui, "send",
            Button(ui, { ...send, look: "split", icon: mark, text: label, end: [hint(ui, "↵", true)],
              attrs: { "aria-label": pending ? "Starting" : `Send in ${label} mode`, ...posts } }),
            choices(ui, { look: "split", label: "Change mode", group: "Mode" }, ...modeOptions.map(({ value, label, icon, about }) =>
              choice(ui, { id: props.at + "mode", name: "mode", value, label, about, icon, chosen: value === mode, onChoose: choose.mode }))))]), microphone),
      ), said]),
    )
  },
)
