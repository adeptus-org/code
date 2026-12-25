import { Effect, Option, Schema } from "effect"
import { Route } from "@adeptus/core"
import { Navigator } from "@adeptus/core/web"

/** The panel open beside the page. The shell draws the changes, and a thread's page its crew: without a sidebar, `crew` are
 * its jobs, and with one its helpers. The crew
 * view, `now` or `history`, takes the conversation's place, or is a sheet on a phone. `map` was its address before. `thread` is
 * the left part of the layout without a sidebar, where a narrow window has room for one. */
export const Panel = Schema.optional(Schema.Literals(["crew", "changes", "now", "history", "map", "thread"]))

/** The job in the crew whose form is open, or `new` for one that is being added. So its form opens without JavaScript, and Back closes it. */
export const JobForm = Schema.optional(Schema.String)

/** What the shell and a thread's page have in their addresses. They are defined with these, and so are the links to a
 * thread below: those with `app.href` would need the whole app, which draws them. */
export const shellSearch = { panel: Panel, details: Schema.optional(Schema.String) }
export const threadPath = "/t/:id"
export const threadParams = { id: Schema.String }
// The step whose inspector is open, so it can be shared and Back closes it.
// `manage` opens the rename or delete dialog from a link, so they work without JavaScript.
// `with` is a second thread, open beside this one.
export const threadSearch = {
  step: Schema.optional(Schema.String),
  manage: Schema.optional(Schema.Literals(["rename", "delete"])),
  with: Schema.optional(Schema.String),
  panel: Panel,
  job: JobForm,
  // The helper that the message box writes about, in its commander's thread.
  about: Schema.optional(Schema.String),
  // Someone came here to write, so the message box takes the focus.
  write: Schema.optional(Schema.Literal("1")),
}
const threadRoute = Route.define({ params: Schema.Struct(threadParams), search: Schema.Struct(threadSearch) })
const addresses = Route.tree([{ path: "/", layout: Route.define({ search: Schema.Struct(shellSearch) }), children: [{ path: "t/:id", route: threadRoute }] }])

export const threadHref = (id: string, { turn, ...search }: { readonly panel?: "crew" | "changes" | undefined; readonly turn?: number | undefined; readonly about?: string | undefined; readonly step?: string | undefined; readonly write?: "1" | undefined } = {}): string =>
  addresses.href(threadRoute, { id }, { search }) + (turn ? "#turn-" + turn : "")
export const pairHref = (main: string, side: string): string => addresses.href(threadRoute, { id: main }, { search: { with: side } })
/** Closes a drawer that the URL opened. It goes Back when the page without it is the entry before, so
 * Back never reopens it, and replaces the URL otherwise, as after opening a shared link. */
export const closeTo = (nav: Navigator["Service"], closed: string) => Effect.suspend(() => {
  // ADEPTUS-WORKAROUND: Navigator.urlAt also gives entries of an earlier page load, though it says it
  // doesn't. Back to one of those loads the page again, which loses the focus. Fixed after 0.7.1, by
  // Adeptus commit 7b0b5d0d.
  const before = window.navigation?.entries()[(window.navigation.currentEntry?.index ?? 0) - 1]?.sameDocument === false ? Option.none<URL>() : nav.urlAt(-1)
  return Option.isSome(before) && before.value.pathname + before.value.search === closed
    ? nav.back
    : nav.go(closed, { history: "replace" })
})

/** `href` with one more field. The shell's own fields aren't in the types of its pages. */
export const withField = (href: string, name: "panel" | "details", value: string) => href + (href.includes("?") ? "&" : "?") + name + "=" + encodeURIComponent(value)
export const panelHref = (href: string, panel: "crew" | "changes") => withField(href, "panel", panel)
