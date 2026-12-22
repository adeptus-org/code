import { Effect } from "effect"
import { Navigator, Page } from "@adeptus/core/web"
import { Command } from "@adeptus/ui/command"
import { Dialog } from "@adeptus/ui/dialog"
import { providerOf, type ThreadSummary } from "./threads"

interface SearchProps {
  readonly threads: ReadonlyArray<{ thread: ThreadSummary; href: string; beside?: string }>
  readonly paths: readonly string[]
  readonly newHref: string
}

const composer = () => Array.from(document.querySelectorAll<HTMLTextAreaElement>('textarea[name="prompt"]'))
  .find(field => field.getClientRects().length > 0)

export const Palette = Page.component({
  uses: { nav: Navigator },
  state: () => ({
    open: false, query: "", target: null as HTMLTextAreaElement | null,
    dialog: Dialog.local({ id: "search" }),
    command: Command.local({ id: "commands", filter: false }),
  }),
}, (props: SearchProps, { nav }, ui) => {
  const { open, query, target, dialog, command } = ui.state.value
  const change = (next: boolean) => ui.state.update(s => ({
    ...s, open: next, query: "",
    target: next && document.activeElement instanceof HTMLTextAreaElement ? document.activeElement : null,
  }))
  const text = query.replace(/^[@>]/, "").trim().toLowerCase()
  const matches = (label: string) => label.toLowerCase().includes(text)
  // ADEPTUS-WORKAROUND: Command.Group takes its name from its label only after a second draw, so it
  // has none when the list first opens. Name it here too.
  const rows = (group: string, items: Array<{ value: string; label: string; hint: string }>) =>
    items.length ? [Command.Group(ui, command, { slotProps: { id: group }, attrs: { key: group, "aria-label": group } },
      Command.GroupLabel(ui, command, { slotProps: { id: group, group }, attrs: { class: "group-label" } }, group),
      ...items.map(({ value, label, hint }) => Command.Item(ui, command, {
        slotProps: { value, label, group }, attrs: { key: value },
      }, ui.el("span", {}, label), ui.el("small", {}, hint))),
    )] : []
  const run = (value: string, { event }: { event?: Event }) => Effect.gen(function* () {
    yield* change(false)
    if (value.startsWith("@") || value === "focus") {
      yield* Effect.sleep(0)
      const field = target?.isConnected ? target : composer()
      field?.focus()
      if (field && value.startsWith("@")) {
        field.setRangeText(value + " ", field.selectionStart, field.selectionEnd, "end")
        field.dispatchEvent(new Event("input", { bubbles: true }))
      }
      return
    }
    const beside = event instanceof KeyboardEvent && (event.metaKey || event.ctrlKey)
    const row = props.threads.find(row => row.href === value)
    yield* nav.go(beside && row?.beside ? row.beside : value)
  })
  return dialog.render({ open, onOpenChange: (next, details) =>
    open && details.reason === "shortcut" ? Effect.void : change(next),
  }, () => ui.el("div", { class: "search-host" },
    Dialog.Trigger(ui, dialog, { slotProps: { shortcut: "mod+k" }, attrs: { title: "Search (⌘K)", "aria-label": "Search" } },
      ui.svg("svg", { width: "16", height: "16", viewBox: "0 0 14 14", fill: "none", stroke: "currentColor", "stroke-width": "1.4" },
        ui.svg("circle", { cx: "6", cy: "6", r: "4.5" }), ui.svg("path", { d: "M9.5 9.5 13 13" }))),
    Dialog.Backdrop(ui, dialog, { attrs: { class: "drawer-backdrop" } }),
    Dialog.Content(ui, dialog, { attrs: { class: "dialog palette" } },
      Dialog.Title(ui, dialog, { attrs: { class: "visually-hidden" } }, "Command palette"),
      command.render({ query, onAction: run,
        onQueryChange: (next, details) => details.reason === "escape-key" ? change(false) : ui.state.update(s => ({ ...s, query: next })),
      }, () => Command.Root(ui, command, {},
        Command.Input(ui, command, { attrs: { "aria-label": "Search workspace", placeholder: "Search threads, files and commands" } }),
        Command.List(ui, command, {},
          ...rows("Threads", /^[@>]/.test(query) ? [] : props.threads.filter(({ thread }) => matches(thread.title)).slice(0, 8)
            .map(({ thread, href }) => ({ value: href, label: thread.title.split("\n")[0]!, hint: providerOf(thread.model) === "claude" ? "Claude" : "Codex" }))),
          ...rows("Files", query.startsWith(">") ? [] : props.paths.filter(matches).slice(0, 8)
            .map(path => ({ value: "@" + path, label: path, hint: "@mention" }))),
          ...rows("Commands", query.startsWith("@") ? [] : [
            { value: props.newHref, label: "New thread", hint: "" },
            { value: "focus", label: "Focus prompt", hint: "" },
          ].filter(item => matches(item.label))),
          ui.el("p", { role: "status", class: "no-results" }, "No matches"),
        ),
        ui.el("footer", {}, ...["↑↓ Move", "↵ Open", "⌘↵ Open beside", "> Commands", "@ Files", "Esc Close"]
          .map(hint => ui.el("span", {}, hint))),
      )),
    ),
  ))
})
