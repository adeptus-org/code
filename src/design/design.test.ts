import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, normalize } from "node:path"
import { Testing } from "@adeptus/core/testing"
import { App, Page } from "@adeptus/core/web"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { actions, Button, choiceGroup, choices, ConfirmDialog, Dialog, disclosure, Drawer, HoverCard, IconButton, menuGroup, notice, Switch, tabs, TextField, TextInput, Tooltip } from "./index"

const files = (dir: string) => readdirSync(dir, { recursive: true, encoding: "utf8" })
  .filter((name) => /\.(css|ts)$/.test(name) && !/^\.adeptus|\.(server|test|fake)\.ts$/.test(name)).map((name) => join(dir, name))
/** What a file imports from this repository. Packages are left out. */
const imports = (file: string) => Array.from(readFileSync(file, "utf8").matchAll(/(?:\bfrom|\bimport|@import)\s*\(?\s*(?:url\(\s*)?["']([^"']+)["']/g), ([, path]) => path!)
  .filter((path) => path.startsWith(".") || path.startsWith("/")).map((path) => normalize(join(dirname(file), path)))

it("keeps every color value in the token file", () => {
  const colors = /#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\b|\b(?:rgba?|hsla?|oklch|lch|lab)\(/i
  const views = files("src").filter((name) => name !== "src/design/tokens.css")
  const found = views.flatMap((name) => readFileSync(name, "utf8").split("\n").flatMap((line, index) => colors.test(line) ? [`${name}:${index + 1} ${line.trim()}`] : []))
  expect(views).toEqual(expect.arrayContaining(["src/style.css", "src/design/index.ts", "src/screens/thread/thread.ts", "src/screens/thread/thread.css"]))
  expect(found).toEqual([])
})

it("knows nothing about the app", () => {
  const outside = files("src/design").flatMap((file) => imports(file).filter((path) => !path.startsWith("src/design/")).map((path) => `${file} imports ${path}`))
  expect(outside).toEqual([])
})

it("is used only through its entry", () => {
  const around = files("src").filter((file) => !file.startsWith("src/design/"))
    .flatMap((file) => imports(file).filter((path) => path.startsWith("src/design/") && path !== "src/design/index.css").map((path) => `${file} imports ${path}`))
  expect(around).toEqual([])
})

// A screen that needs one of these takes the library's part, or gives the library what it lacks.
it("is where the headless controls get their looks", () => {
  const wrapped = /from "@adeptus\/ui\/(?:button|field|input|dialog|alert-dialog|drawer|tooltip|hover-card|collapsible|popover|radio)"/
  const around = files("src").filter((file) => !file.startsWith("src/design/") && file.endsWith(".ts"))
  expect(around).toEqual(expect.arrayContaining(["src/app.ts", "src/screens/thread/thread.ts"]))
  expect(around.filter((file) => wrapped.test(readFileSync(file, "utf8")))).toEqual([])
})

// Every part with a `display` of its own is as specific and comes later, so only `!important` is safe.
it("lets no part show what needs JavaScript, or its stand-in, at the wrong time", () => {
  const rules = Array.from(readFileSync("src/design/base.css", "utf8").matchAll(/^\s*(\.(?:no-)?js-only) \{ display: ([^;]+); \}/gm), ([, name, value]) => [name, value])
  expect(rules).toEqual([[".no-js-only", "none !important"], [".no-js-only", "inline-block !important"], [".js-only", "none !important"]])
})

/** The HTML of what `draw` gives, as the server sends it. */
const html = (draw: (ui: Page.TemplateUI) => Page.TemplateRoot) => Effect.gen(function* () {
  const page = Page.define({ path: "/", view: (_, ui) => ui.el("main", {}, draw(ui)) })
  const server = yield* Testing.server(App.define({ pages: [page] }))
  const text = yield* Effect.flatMap(server.fetch("/"), (response) => Effect.promise(() => response.text()))
  return text.slice(text.indexOf("<body"))
})
/** The tag of the first element with `mark` in it. */
const tag = (text: string, mark: string) => text.match(new RegExp(`<[^>]*${mark}[^>]*>`))?.[0] ?? ""
const nothing = () => Effect.void

it.effect("sends a form only from a button that says so, and keeps a busy one in reach", () => Effect.gen(function* () {
  const text = yield* html((ui) => ui.el("form", {},
    Button(ui, { id: "a", text: "More", attrs: { name: "more" } }),
    Button(ui, { id: "b", text: "Save", submit: true, busy: true, attrs: { name: "save" } }),
    Button(ui, { id: "c", text: "Send", submit: true, disabled: true, attrs: { name: "send" } }),
    IconButton(ui, { id: "d", icon: "x", label: "Close", attrs: { name: "close" } })))
  expect(tag(text, 'name="more"')).toContain('type="button"')
  expect(tag(text, 'name="save"')).toContain('type="submit"')
  expect(tag(text, 'name="save"')).toContain('aria-disabled="true"')
  expect(tag(text, 'name="save"')).not.toMatch(/\sdisabled/)
  expect(tag(text, 'name="send"')).toMatch(/\sdisabled/)
  expect(tag(text, 'name="close"')).toContain('aria-label="Close"')
}))

it.effect("has a switch that sends its form and says its state", () => Effect.gen(function* () {
  const text = yield* html((ui) => ui.el("form", {}, Switch(ui, { id: "a", on: true, label: "Tester", attrs: { name: "tester" } }), Switch(ui, { id: "b", on: false, label: "Reviewer", attrs: { name: "reviewer" } })))
  for (const part of ['type="submit"', 'role="switch"', 'aria-checked="true"', 'aria-label="Tester"']) expect(tag(text, 'name="tester"')).toContain(part)
  expect(tag(text, 'name="reviewer"')).toContain('aria-checked="false"')
}))

// Without a key of its own, a control drawn where another was goes on as that one, and keeps its focus.
it.effect("keys every control by its id, unless the screen gives a key", () => Effect.gen(function* () {
  const float = { open: false, onOpenChange: nothing, link: { href: "/" } }
  const text = yield* html((ui) => ui.el("div", {},
    Button(ui, { id: "button", text: "Save" }),
    IconButton(ui, { id: "icon", icon: "x", label: "Close" }),
    TextInput(ui, { id: "input", label: "Code", look: "boxed" }),
    TextField(ui, { id: "field", name: "title", label: "Name", look: "boxed" }),
    Dialog(ui, { id: "dialog", title: "Rename", open: false, onOpenChange: nothing, content: [ui.el("p", {})] }),
    ConfirmDialog(ui, { id: "confirm", title: "Delete", about: "All of it", open: false, onOpenChange: nothing, finalFocus: "main", content: [ui.el("p", {})] }),
    Drawer(ui, { id: "drawer", title: "Crew", look: "side", open: false, onOpenChange: nothing, content: () => [ui.el("p", {})] }),
    Tooltip(ui, { ...float, words: [ui.el("p", {})], content: [ui.el("p", {})], id: "tooltip", anchor: "a", host: "host", end: [ui.el("p", {})] }),
    HoverCard<never, never, never>(ui, { ...float, words: [ui.el("p", {})], content: [ui.el("p", {})], id: "card", disabled: false, host: {} }),
    disclosure(ui, { id: "fold", words: ["2 done"] }, ui.el("p", {})),
    choices(ui, { id: "choices", look: "flat", text: ["Effort"] }, choiceGroup(ui, { id: "group", name: "effort", label: "Effort", chosen: "low", onChoose: nothing }, ({ radio }) => [radio("low", "Low")])),
    actions(ui, { id: "actions", label: "More", icon: "kebab" }, ui.el("p", {})),
    Button(ui, { id: "other", key: "own", text: "Send" })))
  expect(Array.from(text.matchAll(/data-router-key="([^"]+)"/g), ([, key]) => key))
    .toEqual(["button", "icon", "input", "field", "dialog", "confirm", "drawer", "tooltip", "card", "fold", "choices", "group", "low", "sent low", "actions", "own"])
}))

it.effect("names each field, and says what is wrong with it", () => Effect.gen(function* () {
  const text = yield* html((ui) => ui.el("div", {},
    TextField(ui, { id: "title", name: "title", label: "Name", look: "boxed", error: "Too long" }),
    TextInput(ui, { id: "code", label: "Code", look: "boxed", attrs: { name: "code" } })))
  const field = tag(text, 'name="title"')
  expect(tag(text, `for="${field.match(/ id="([^"]+)"/)?.[1]}"`)).toMatch(/^<label/)
  expect(text).toContain("Too long")
  expect(tag(text, 'name="code"')).toContain('aria-label="Code"')
}))

it.effect("opens dialogs and drawers under their name, and draws none that is closed", () => Effect.gen(function* () {
  const draw = (open: boolean) => html((ui) => ui.el("div", {},
    Dialog(ui, { id: "rename", title: "Rename", open, onOpenChange: nothing, content: [ui.el("p", {}, "In the dialog")] }),
    Drawer(ui, { id: "crew", title: "Crew", look: "side", open, onOpenChange: nothing, content: ({ close }) => [close("Close the crew")] })))
  const text = yield* draw(true)
  for (const [id, title] of [["rename", "Rename"], ["crew", "Crew"]]) {
    expect(tag(text, `id="${id}-content"`)).toContain('role="dialog"')
    expect(tag(text, `id="${id}-content"`)).toContain(`aria-labelledby="${id}-title"`)
    expect(text).toMatch(new RegExp(`id="${id}-title"[^>]*>${title}<`))
  }
  expect(text).toContain('aria-label="Close the crew"')
  expect(yield* draw(false)).not.toMatch(/In the dialog|Close the crew/)
}))

it.effect("has tabs and messages that work without JavaScript", () => Effect.gen(function* () {
  const text = yield* html((ui) => ui.el("div", {},
    tabs(ui, { label: "Views", items: [{ href: "/now", text: "Now", current: true }, { href: "/history", text: "History", current: false }] }),
    notice(ui, ""), notice(ui, "Saved", { tone: "ok" })))
  expect(tag(text, 'href="/now"')).toContain('aria-current="true"')
  expect(tag(text, 'href="/history"')).not.toContain("aria-current")
  // It is there before it has something to say, so that a screen reader hears it.
  expect(text.match(/role="status"/g)).toHaveLength(2)
}))

/** What the form of a page would send, by the radio buttons in it. */
const sentBy = (text: string) => Array.from(text.matchAll(/<input[^>]*type="radio"[^>]*>/g), ([input]) => input).filter((input) => /\schecked/.test(input))
  .map((input) => `${/ name="([^"]*)"/.exec(input)?.[1]}=${/ value="([^"]*)"/.exec(input)?.[1]}`)

it.effect("keeps what is chosen in a closed menu in its form, so that it is sent, also without JavaScript", () => Effect.gen(function* () {
  const text = yield* html((ui) => ui.el("form", { id: "message" },
    choices(ui, { id: "menu", look: "flat", text: ["Sonnet"] },
      choiceGroup<string>(ui, { id: "model", name: "model", label: "Model", chosen: "sonnet", onChoose: nothing }, ({ choice }) => [
        menuGroup(ui, "Claude Code", choice({ value: "opus", label: "Opus" }), choice({ value: "sonnet", label: "Sonnet", about: "Fast", note: "Default" })),
        menuGroup(ui, "Codex", choice({ value: "gpt", label: "GPT" }))]),
      choiceGroup<string>(ui, { id: "effort", name: "effort", label: "Effort", titled: true, form: "other", chosen: "max", onChoose: nothing }, ({ choice }) => [choice({ value: "low", label: "Low" })]))))
  const menu = tag(text, 'id="menu-content"')
  expect(menu).toMatch(/\shidden/)
  // Its button says what it opens, and names it.
  for (const part of [/^<button/, 'type="button"', 'aria-expanded="false"', 'aria-haspopup="dialog"']) expect(tag(text, 'id="menu-trigger"')).toMatch(part)
  expect(menu).toContain('aria-labelledby="menu-trigger"')
  // One group under two titles. Nothing is chosen of the other one, whose value none of its choices has.
  const inside = text.slice(text.indexOf(menu), text.indexOf("</form>"))
  expect(sentBy(inside)).toEqual(["model=sonnet"])
  expect(Array.from(inside.matchAll(/ role="(radiogroup|group|radio)"/g), ([, role]) => role)).toEqual(["radiogroup", "group", "radio", "radio", "group", "radio", "radiogroup", "radio"])
  expect(tag(inside, 'id="model-sonnet"')).toMatch(/^<button.*role="radio".*aria-checked="true"/)
  for (const id of ["model-opus", "model-gpt", "effort-low"]) expect(tag(inside, `id="${id}"`)).toContain('aria-checked="false"')
  expect(Array.from(inside.matchAll(/<input[^>]*name="(\w+)"[^>]*>/g), ([input, name]) => [name, / form="(\w+)"/.exec(input)?.[1]])).toEqual([["model", undefined], ["model", undefined], ["model", undefined], ["effort", "other"]])
  expect(inside.match(/class="menu-title">[^<]+/g)).toEqual(['class="menu-title">Claude Code', 'class="menu-title">Codex', 'class="menu-title">Effort'])
}))

it.effect("shows a menu that only an icon opens where there is JavaScript, and one that says what is chosen everywhere", () => Effect.gen(function* () {
  const text = yield* html((ui) => ui.el("div", {},
    choices(ui, { id: "says", look: "flat", text: ["Sonnet"] }, ui.el("p", {})),
    choices(ui, { id: "icon", look: "split", label: "Change mode" }, ui.el("p", {})),
    actions(ui, { id: "more", class: "own", label: "More", icon: "kebab" }, ui.el("p", {}))))
  expect(["says", "icon", "more"].map((id) => / class="([^"]*)"/.exec(tag(text, `data-router-key="${id}"`))?.[1])).toEqual(["choices", "choices js-only", "actions js-only own"])
  expect(tag(text, 'id="icon-trigger"')).toContain('aria-label="Change mode"')
  expect(tag(text, 'id="more-trigger"')).toContain('aria-label="More"')
  // What can't be chosen without it doesn't show either.
  expect(readFileSync("src/design/menu/menu.css", "utf8")).toMatch(/@media \(scripting: none\) \{[^@]*\.choice\[role="radio"\]:not\(\[aria-checked="true"\]\) \{ display: none; \}/)
}))

/** The button of the fold `id`, and what it shows. */
const foldOf = (text: string, id: string) => ({ button: tag(text, `id="${id}-trigger"`), panel: tag(text, `id="${id}-panel"`) })

it.effect("sends all that is folded away, where the browser's search finds it and a page without JavaScript shows it", () => Effect.gen(function* () {
  const text = yield* html((ui) => ui.el("form", {},
    disclosure(ui, { id: "open", words: ["2 done"], open: true }, ui.el("p", {}, "Both")),
    disclosure(ui, { id: "closed", words: ["3 done"], look: "row", class: "own", head: "group" }, ui.el("p", {}, "All three"))))
  const [open, closed] = [foldOf(text, "open"), foldOf(text, "closed")]
  expect(open.button).toContain('aria-expanded="true"')
  expect(open.panel).not.toContain("hidden")
  expect(closed.button).toMatch(/^<button.*aria-expanded="false"/)
  expect(closed.panel).toContain('hidden="until-found"')
  expect(text.slice(text.indexOf(closed.panel))).toMatch(/^[^>]*><p[^>]*>All three<\/p>/)
  // It stands in forms too, which it doesn't send.
  expect(closed.button).toContain('type="button"')
  expect(closed.button).toContain('class="group"')
  expect(tag(text, 'class="disclosure own"')).toContain('data-look="row"')
  // What the last rule of the styles shows is a child of the fold with this attribute.
  expect(text).toMatch(/<\/button><div[^>]*id="closed-panel"[^>]*>/)
  expect(readFileSync("src/design/disclosure/disclosure.css", "utf8")).toMatch(/@media \(scripting: none\) \{\s*\.disclosure > \[hidden\] \{ display: block; content-visibility: visible; \}/)
}))

it.effect("keeps a link in a fold's first line out of its button, which says the whole line", () => Effect.gen(function* () {
  const text = yield* html((ui) => ui.el("div", {}, disclosure(ui, { id: "waits", over: true, head: "line", words: [ui.el("a", { href: "/helper" }, "Theme types"), " Then stop."] }, ui.el("p", {}, "All"))))
  const { button } = foldOf(text, "waits")
  expect(text).toContain(button + "</button>")
  expect(tag(text, `id="${button.match(/aria-labelledby="([^"]+)"/)?.[1]}"`)).toContain('class="disclosure-over line"')
  expect(text).toMatch(/<\/button><a[^>]*href="\/helper"[^>]*>Theme types<\/a> Then stop\.<\/div>/)
  // Such a line has no chevron.
  expect(text).not.toContain("<svg")
}))
