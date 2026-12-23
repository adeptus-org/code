import { Context, Effect, Layer, SubscriptionRef } from "effect"
import { Navigator, Page } from "@adeptus/core/web"
import { Command } from "@adeptus/ui/command"
import { Dialog } from "@adeptus/ui/dialog"
import { icon } from "./design"
import { layoutCookie, providerOf, type Layout, type ThreadSummary } from "./threads"

interface SearchProps {
  readonly threads: ReadonlyArray<{ thread: ThreadSummary; href: string; beside?: string }>
  readonly paths: readonly string[]
  readonly newHref: string
  readonly layout: Layout
}

/** Set while the palette is open to pick the thread to show beside the one on screen. */
export class PickBeside extends Context.Service<PickBeside, SubscriptionRef.SubscriptionRef<boolean>>()("harness/PickBeside") {
  static readonly layer = Layer.effect(PickBeside, SubscriptionRef.make(false))
}

const composer = () => Array.from(document.querySelectorAll<HTMLTextAreaElement>('textarea[name="prompt"]'))
  .find(field => field.getClientRects().length > 0)

export const Palette = Page.component({
  uses: { nav: Navigator, pick: PickBeside },
  follows: ({ pick }) => ({ picking: pick }),
  // `after` is what to do once the palette has closed, and `target` the prompt it was opened from.
  state: () => ({
    open: false, query: "", after: Effect.void, target: null as HTMLTextAreaElement | null,
    dialog: Dialog.local({ id: "search" }),
    command: Command.local({ id: "commands", filter: false }),
  }),
}, (props: SearchProps, { nav, pick }, ui, { picking }) => {
  const open = ui.state.value.open || picking
  const { query, after, target, dialog, command } = ui.state.value
  // Every open and close replaces `after`, so a dismissed or reopened palette forgets the last choice.
  const show = (next: boolean, after = Effect.void) => Effect.andThen(SubscriptionRef.set(pick, false), ui.state.update(s => ({
    ...s, open: next, query: "", after,
    target: next && document.activeElement instanceof HTMLTextAreaElement ? document.activeElement : null,
  })))
  const text = query.replace(/^[@>]/, "").trim().toLowerCase()
  const matches = (label: string) => label.toLowerCase().includes(text)
  const rows = (group: string, items: Array<{ value: string; label: string; hint: string }>) =>
    items.length ? [Command.Group(ui, command, { slotProps: { id: group }, attrs: { key: group } },
      Command.GroupLabel(ui, command, { slotProps: { id: group, group }, attrs: { class: "menu-title" } }, group),
      ...items.map(({ value, label, hint }) => Command.Item(ui, command, {
        slotProps: { value, label, group }, attrs: { key: value },
      }, ui.el("span", {}, label), ui.el("small", {}, hint))),
    )] : []
  // Focuses the prompt, and writes a file's `@path` in it.
  const prompt = (mention: string) => Effect.sync(() => {
    const field = target?.isConnected ? target : composer()
    field?.focus()
    if (field && mention) {
      field.setRangeText(mention + " ", field.selectionStart, field.selectionEnd, "end")
      field.dispatchEvent(new Event("input", { bubbles: true }))
    }
  })
  // Closing takes the list away and ends what it started, so a row leaves what to do to the
  // dialog, which outlives the list.
  const choose = (value: string, { event }: { event?: Event }) => {
    if (value === "focus") return show(false, prompt(""))
    // The server draws the first page, so it has to hear of the layout too.
    if (value === "layout") return show(false, Effect.gen(function* () {
      const next = props.layout === "sides" ? "sidebar" : "sides"
      // Without a sidebar a helper stands beside its commander. The router answers the reload itself, so
      // no redirect leads there.
      const helper = props.threads.find(({ href }) => href === location.pathname)?.thread
      const lead = props.threads.find(({ thread }) => thread.id === helper?.parent)
      if (next === "sides" && helper && lead) yield* nav.go(`${lead.href}?with=${encodeURIComponent(helper.id)}`, { history: "replace" })
      document.cookie = `${layoutCookie}=${next}; path=/; max-age=31536000; samesite=lax`
      location.reload()
    }))
    if (value.startsWith("@")) return show(false, prompt(value))
    const beside = picking || event instanceof KeyboardEvent && (event.metaKey || event.ctrlKey)
    const row = props.threads.find(row => row.href === value)
    // Opening beside takes away the button that had focus, so it goes to the thread that opened, or on
    // a phone to the tabs that show it.
    return show(false, beside && row?.beside
      ? Effect.andThen(nav.go(row.beside), Effect.sync(() => Array.from(document.querySelectorAll<HTMLElement>('.pane-tabs button, [data-pane="side"] h2')).find((element) => element.checkVisibility())?.focus()))
      : nav.go(value))
  }
  return dialog.render({ open, onOpenChange: (next, details) =>
    open && details.reason === "shortcut" ? Effect.void : show(next),
    // Leaving the page while the palette closes also completes the close. The yield lets that
    // stop `after` before it starts.
    onOpenChangeComplete: (shown) => shown ? Effect.void : Effect.andThen(Effect.yieldNow, after),
  }, () => ui.el("div", { class: "search-host" },
    Dialog.Trigger(ui, dialog, { slotProps: { shortcut: "mod+k" }, attrs: { class: "icon-button", title: "Search (⌘K)", "aria-label": "Search" } },
      icon(ui, "search")),
    Dialog.Backdrop(ui, dialog, { attrs: { class: "drawer-backdrop" } }),
    Dialog.Content(ui, dialog, { attrs: { class: "dialog palette" } },
      Dialog.Title(ui, dialog, { attrs: { class: "visually-hidden" } }, picking ? "Open a thread beside" : "Command palette"),
      command.render({ query, onAction: choose,
        onQueryChange: (next, details) => details.reason === "escape-key" ? show(false) : ui.state.update(s => ({ ...s, query: next })),
      }, () => Command.Root(ui, command, {},
        Command.Input(ui, command, { attrs: { class: "text-input", "aria-label": "Search workspace", placeholder: picking ? "Open a thread beside this one" : "Search threads, files and commands" } }),
        Command.List(ui, command, {},
          ...rows("Threads", /^[@>]/.test(query) ? [] : props.threads.filter(({ thread, beside }) => (!picking || beside !== undefined) && matches(thread.title)).slice(0, 8)
            .map(({ thread, href }) => ({ value: href, label: thread.title.split("\n")[0]!, hint: providerOf(thread.model) === "claude" ? "Claude" : "Codex" }))),
          ...rows("Files", picking || query.startsWith(">") ? [] : props.paths.filter(matches).slice(0, 8)
            .map(path => ({ value: "@" + path, label: path, hint: "@mention" }))),
          ...rows("Commands", picking || query.startsWith("@") ? [] : [
            { value: props.newHref, label: "New thread", hint: "" },
            { value: "focus", label: "Focus prompt", hint: "" },
            // A phone has one layout.
            ...(globalThis.matchMedia?.("(max-width: 760px)").matches ? [] : [{ value: "layout", label: props.layout === "sides" ? "Show the sidebar" : "Hide the sidebar", hint: props.layout === "sides" ? "" : "New layout" }]),
          ].filter(item => matches(item.label))),
          ui.el("p", { role: "status", class: "no-results" }, "No matches"),
        ),
        ui.el("footer", {}, ...(picking ? ["↑↓ Move", "↵ Open beside", "Esc Close"] : ["↑↓ Move", "↵ Open", "⌘↵ Open beside", "> Commands", "@ Files", "Esc Close"])
          .map(hint => ui.el("span", {}, hint))),
      )),
    ),
  ))
})
