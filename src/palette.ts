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
  // `chosen` is the row to act on once the palette has closed, and `target` the prompt it was
  // opened from.
  state: () => ({
    open: false, query: "", chosen: "", target: null as HTMLTextAreaElement | null,
    dialog: Dialog.local({ id: "search" }),
    command: Command.local({ id: "commands", filter: false }),
  }),
}, (props: SearchProps, { nav }, ui) => {
  const { open, query, chosen, target, dialog, command } = ui.state.value
  const change = (next: boolean) => ui.state.update(s => ({
    ...s, open: next, query: "", chosen: "",
    target: next && document.activeElement instanceof HTMLTextAreaElement ? document.activeElement : null,
  }))
  const text = query.replace(/^[@>]/, "").trim().toLowerCase()
  const matches = (label: string) => label.toLowerCase().includes(text)
  const rows = (group: string, items: Array<{ value: string; label: string; hint: string }>) =>
    items.length ? [Command.Group(ui, command, { slotProps: { id: group }, attrs: { key: group } },
      Command.GroupLabel(ui, command, { slotProps: { id: group, group }, attrs: { class: "group-label" } }, group),
      ...items.map(({ value, label, hint }) => Command.Item(ui, command, {
        slotProps: { value, label, group }, attrs: { key: value },
      }, ui.el("span", {}, label), ui.el("small", {}, hint))),
    )] : []
  // Closing takes the list away and ends what it started, so a row only says what was chosen. The
  // dialog outlives the list and does it.
  const choose = (value: string, { event }: { event?: Event }) => {
    const beside = event instanceof KeyboardEvent && (event.metaKey || event.ctrlKey)
    const row = props.threads.find(row => row.href === value)
    return ui.state.update(s => ({ ...s, open: false, chosen: beside && row?.beside ? row.beside : value }))
  }
  const act = Effect.suspend(() => {
    if (!chosen) return Effect.void
    if (chosen !== "focus" && !chosen.startsWith("@")) return nav.go(chosen)
    const prompt = target?.isConnected ? target : composer()
    prompt?.focus()
    if (prompt && chosen.startsWith("@")) {
      prompt.setRangeText(chosen + " ", prompt.selectionStart, prompt.selectionEnd, "end")
      prompt.dispatchEvent(new Event("input", { bubbles: true }))
    }
    return Effect.void
  })
  return dialog.render({ open, onOpenChange: (next, details) =>
    open && details.reason === "shortcut" ? Effect.void : change(next),
    onOpenChangeComplete: (shown) => shown ? Effect.void : act,
  }, () => ui.el("div", { class: "search-host" },
    Dialog.Trigger(ui, dialog, { slotProps: { shortcut: "mod+k" }, attrs: { title: "Search (⌘K)", "aria-label": "Search" } },
      ui.svg("svg", { width: "16", height: "16", viewBox: "0 0 14 14", fill: "none", stroke: "currentColor", "stroke-width": "1.4" },
        ui.svg("circle", { cx: "6", cy: "6", r: "4.5" }), ui.svg("path", { d: "M9.5 9.5 13 13" }))),
    Dialog.Backdrop(ui, dialog, { attrs: { class: "drawer-backdrop" } }),
    Dialog.Content(ui, dialog, { attrs: { class: "dialog palette" } },
      Dialog.Title(ui, dialog, { attrs: { class: "visually-hidden" } }, "Command palette"),
      command.render({ query, onAction: choose,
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
