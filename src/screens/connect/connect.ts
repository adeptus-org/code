import { Match } from "effect"
import { Route } from "@adeptus/core"
import { Form, Page, RouterStatus } from "@adeptus/core/web"
import { Button, notice, TextInput } from "../../design"
import { type Account, Plans, Provider } from "../../model/threads"
import { cancel, connect, finish, type Intent } from "../parts/actions"
import { focusHere, keepFocus } from "../parts/focus"
import { planNames } from "./plans"

/** One plan: whether its agent is signed in, and the steps while someone signs in. */
const planCard = (provider: Provider) =>
  Page.component(
    {
      uses: { status: RouterStatus },
      follows: ({ status }) => ({ started: status.form(connect), finished: status.form(finish) }),
      state: () => ({
        // The answer to a code from an earlier sign-in, which the next one must not show.
        past: undefined as unknown,
        focus: keepFocus(),
      }),
    },
    (
      { account, intents }: { readonly account: Account; readonly intents: { readonly connect: Intent<"connect">; readonly finish: Intent<"finish">; readonly cancel: Intent<"cancel"> } },
      _services,
      ui,
      { started, finished: answered },
    ) => {
      const { past, focus } = ui.state.value
      const finished: typeof answered = answered === past ? { _tag: "Idle" } : answered
      const { name, tool, install } = planNames[provider]
      const pending = started._tag === "Pending" && started.input.provider === provider
      const refusal = started._tag === "Refused" && started.input.provider === provider ? started.error : ""
      const issues = Form.field(finished, { name: "code", id: provider + "-code" })
      // Both cards follow the code's form, and only the one that asks for the code shows its errors.
      const unsent = !account.paste ? "" : finished._tag === "Refused" ? finished.error : issues.issues.map(({ message }) => message).join(" ")
      const named = ui.el("input", { type: "hidden", name: "provider", value: provider })
      const start = (label: string) =>
        ui.el("form", { method: "post", on: { submit: () => ui.state.update((s) => ({ ...s, past: answered })) } }, named, Button(ui, { id: provider + "-connect", submit: true, look: "main", text: pending ? "Opening…" : label, busy: pending, attrs: intents.connect }))
      const steps = Match.value(account.state).pipe(
        Match.when("missing", () => [ui.el("p", {}, `${tool} runs ${name} and isn't installed on this computer. `, ui.el("a", { href: install, target: "_blank", rel: "noreferrer" }, "Install " + tool), ", then restart this app.")]),
        Match.when("connected", () => [ui.el("p", {}, `${name} models run on your plan.`)]),
        Match.when("disconnected", () => [ui.el("p", {}, `Sign in with the account that has your ${name} plan.`), start("Connect " + name)]),
        Match.when("unanswered", () => [ui.el("p", {}, `${tool} didn't say whether it is signed in. This computer may be busy. Reload the page to ask again.`), start("Connect " + name)]),
        Match.when("connecting", () => [
          ...(account.url === undefined ? [ui.el("p", {}, "Getting the sign-in link… ", ui.el("a", { class: "no-js-only", href: "/connect" }, "Show it"))] : [
            ui.el("p", {}, ui.el("a", { href: account.url, target: "_blank", rel: "noreferrer" }, `Open the ${name} sign-in page`),
              account.code ? " and enter this code:" : ". If it shows a code, paste it here."),
            ...(account.code ? [ui.el("p", { class: "device-code" }, account.code)] : []),
            ...(account.paste ? [ui.el("form", { method: "post", class: "paste" },
              TextInput(ui, { id: provider + "-code", label: "Code from the sign-in page", look: "boxed", attrs: { required: true, autocomplete: "off", placeholder: "Paste the code", ...issues.control } }),
              Button(ui, { id: provider + "-finish", submit: true, look: "main", text: "Finish", busy: finished._tag === "Pending", attrs: intents.finish }))] : []),
          ]),
          // Without JavaScript nothing tells the page that the sign-in went through.
          ...(account.url === undefined ? [] : [ui.el("a", { class: "no-js-only", href: "/connect" }, "I've signed in")]),
          ui.el("form", { method: "post" }, named, Button(ui, { id: provider + "-cancel", submit: true, text: "Cancel", attrs: intents.cancel })),
        ]),
        Match.exhaustive,
      )
      return ui.el("section", { class: "plan", ...focus.around, "data-state": account.state, "aria-labelledby": provider + "-plan" },
        ui.el("h2", { id: provider + "-plan", tabindex: "-1", ref: focus.parts.ref() }, name, ui.el("span", { class: "plan-state", role: "status" },
          { missing: "Not installed", disconnected: "Not connected", unanswered: "No answer", connecting: "Waiting for you", connected: "Connected" }[account.state])),
        ...steps,
        notice(ui, refusal || unsent || account.error || ""),
      )
    },
  )
const ClaudePlan = planCard("claude")
const CodexPlan = planCard("codex")

/** Signs the agents in to the user's own plans, through each agent's official login. */
export const connectPage = Page.define({
  path: "/connect",
  query: () => Route.query(Plans, {}),
  actions: { connect, finish, cancel },
  head: () => ({ title: "Connect your plans · Adeptus Code" }),
  view: (page, ui) => {
    const intents = { connect: page.intent("connect"), finish: page.intent("finish"), cancel: page.intent("cancel") }
    return ui.el("div", { class: "thread fresh" },
      ui.el("div", { class: "welcome plans" },
        ui.el("h1", focusHere, "Connect your plans"),
        ui.el("p", {}, "Agents run on your own Claude and ChatGPT plans, never on API billing. You sign in on their pages, and this app never sees your password."),
        ClaudePlan(ui, { account: page.data.claude, intents }),
        CodexPlan(ui, { account: page.data.codex, intents })))
  },
})
