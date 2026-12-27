import { Context, Effect, Layer, Option, Schema, SubscriptionRef } from "effect"
import { Page, RouterStatus } from "@adeptus/core/web"
import { type Crew, foldedOf, type Group, groupsOf } from "../../model/groups"
import { disclosure, type Held, icon, iconLink, Press } from "../../design"
import { LiveFeed } from "../../model/turn"
import { followFocus } from "../parts/focus"
import { crewsKey, readStored, saveStored } from "../parts/storage"
import { plural, titleOf } from "../parts/words"
import { holding, newest } from "../pulse/pulse"
import { ThreadLink } from "./row"
import type { RowProps, ThreadsProps } from "./threads"

/** From a thread to its own row in another group of the sidebar, such as Recent once its crew is done. */
const keepThread = () => followFocus((controls, last) =>
  controls.all().find((control) => last.id ? control.id === last.id : last.hasAttribute("href") && control.getAttribute("href") === last.getAttribute("href")))
const decodeCrews = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Boolean)))

/** The crews the person opened or closed, by commander. The others open by themselves. This browser
 * remembers it. */
export class Crews extends Context.Service<Crews, {
  readonly chosen: SubscriptionRef.SubscriptionRef<Readonly<Record<string, boolean>>>
  readonly remember: Effect.Effect<void>
  readonly choose: (lead: string, open: boolean) => Effect.Effect<void>
  /** The helper whose row has keyboard focus. Its crew's rows are drawn anew in another group. */
  readonly held: SubscriptionRef.SubscriptionRef<string | undefined>
}>()("harness/Crews") {
  static readonly layer = Layer.effect(Crews, Effect.gen(function* () {
    const chosen = yield* SubscriptionRef.make<Readonly<Record<string, boolean>>>({})
    return {
      chosen,
      held: yield* SubscriptionRef.make<string | undefined>(undefined),
      remember: Effect.suspend(() => Option.match(Option.flatMap(readStored(crewsKey), decodeCrews), {
        onNone: () => Effect.void,
        onSome: (saved) => SubscriptionRef.set(chosen, saved),
      })),
      choose: (lead, open) => SubscriptionRef.updateAndGet(chosen, (now) => ({ ...now, [lead]: open })).pipe(
        Effect.map((next) => saveStored(crewsKey, JSON.stringify(next))),
        Effect.asVoid,
      ),
    }
  }))
}

/** A thread with the helpers it started, on a tree line below it. */
const CrewRows = Page.component(
  {
    uses: { crews: Crews, status: RouterStatus, feed: LiveFeed },
    follows: ({ crews, status, feed }) => ({ chosen: crews.chosen, held: crews.held, page: status.page, live: feed.pulses }),
  },
  ({ held: control, crew: { lead, helpers, need, from, group } }: { /** Holds each of its links and buttons. */ readonly held: ReturnType<Held["ref"]>; readonly crew: Crew<ThreadsProps["threads"][number]> }, { crews }, ui, { chosen, held, page, live }) => {
    const { id, title } = lead.thread
    const busy = group === "needs" || group === "working"
    // A helper on screen is never hidden from the list by itself.
    const shown = ({ href }: typeof lead) => href === page.href.split("?")[0]
    // Neither is one with keyboard focus, which closing the list would drop.
    const open = chosen[id] ?? (busy || helpers.some(shown) || helpers.some(({ thread }) => thread.id === held))
    const doneOpen = chosen[id + ":done"] ?? false
    // Nobody leaves the list of those that are done while it is open, or rows would jump under the pointer.
    const { listed, done } = foldedOf(helpers, ({ thread }) => newest(thread, live)?.health.word, (helper) => !doneOpen && (shown(helper) || helper.thread.id === held))
    const list = "crew-" + id
    const row = (member: typeof lead, leads: RowProps["leads"], commander?: string) =>
      ui.el("div", { class: "row" },
        ThreadLink(ui, { held: control, row: member, ...(member === lead && { asks: { need, from } }), leads, commander, pulse: newest(member.thread, live) }),
        ...(member.beside === undefined ? []
          : [iconLink(ui, { class: "beside", href: member.beside, icon: "columns", label: "Open beside: " + titleOf(member.thread.title), attrs: { ref: control } })]),
        ...(leads === "no" ? [] : [Press(ui, {
          id: "fold-" + id, content: [String(helpers.length), icon(ui, open ? "chevronDown" : "chevronRight", { size: 12 })],
          attrs: { ref: control, class: "fold js-only", "aria-expanded": String(open), "aria-controls": list, "aria-label": `${plural(helpers.length, "helper")} of ${titleOf(title)}`, on: { click: () => crews.choose(id, !open) } },
        })]),
      )
    if (helpers.length === 0) return ui.el("div", {}, row(lead, "no"))
    return ui.el("div", { class: "crew" },
      row(lead, open ? "open" : "closed"),
      ui.el("ul", { id: list, class: "helpers", "aria-label": "Helpers of " + titleOf(title), ...(!open && { "data-closed": "" }), on: holding((helper) => SubscriptionRef.set(crews.held, helper)) },
        ...listed.map((helper) => ui.el("li", { key: helper.thread.id, "data-helper": helper.thread.id }, row(helper, "no", title))),
        ...(done.length === 0 ? [] : [ui.el("li", { key: "done", class: "js-only" }, Press(ui, {
          id: "done-" + id, content: [icon(ui, doneOpen ? "chevronDown" : "chevronRight", { size: 12 }), `${done.length} done`],
          attrs: { ref: control, class: "fold-done", "aria-expanded": String(doneOpen), on: { click: () => crews.choose(id + ":done", !doneOpen) } },
        }))]),
        ...done.map((helper) => ui.el("li", { key: helper.thread.id, "data-done": "", ...(!doneOpen && { "data-folded": "" }) }, row(helper, "no", title)))))
  },
)

/** The project's name, and New thread at the end. Search sits between them, in the shell. */
export const Brand = (ui: Page.TemplateUI, props: ThreadsProps) =>
  ui.el(
    "p",
    { class: "brand" },
    ui.el("span", { class: "mark" }),
    ui.el("strong", { title: props.branch }, props.project),
    iconLink(ui, { class: "new-thread", href: props.newHref, icon: "plus", label: "New thread", attrs: { title: "New thread" } }),
  )

const groupNames: Record<Group, string> = { needs: "Needs you", working: "Working", recent: "Recent", inactive: "Inactive" }

/** The sidebar's links. On a phone the sidebar is the home screen. `end` goes below them. */
export const ThreadList = (ui: Page.TemplateUI, props: ThreadsProps, ...end: ReadonlyArray<Page.TemplateNode>) => List(ui, { ...props, end })
const List = Page.component({ state: keepThread }, ({ end, ...props }: ThreadsProps & { readonly end: ReadonlyArray<Page.TemplateNode> }, _services, ui) => {
  const { around, parts } = ui.state.value
  const groups = groupsOf(props.threads)
  const rows = (crews: (typeof groups)[number]["crews"]) =>
    ui.el("ul", {}, ...crews.map((crew) => ui.el("li", { key: crew.lead.thread.id }, CrewRows(ui, { crew, held: parts.ref() }))))
  return ui.el("div", { class: "threads", ...around },
    ...(groups.length ? [] : [ui.el("p", { class: "empty" }, "No threads yet.")]),
    ...groups.map(({ name, crews }) => name === "inactive"
      ? disclosure(ui, { id: "threads-" + name, key: name, head: "group", words: [groupNames[name], ui.el("small", {}, String(crews.length))] }, rows(crews))
      : ui.el("section", { key: name, "aria-label": groupNames[name] },
        ui.el("h2", { class: "group" },
          groupNames[name],
          ...(name === "recent" ? [] : [ui.el("small", {}, String(crews.length))])),
        rows(crews))),
    ...end,
  )
})
