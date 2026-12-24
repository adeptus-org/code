# Adeptus skills: where an agent went wrong

An agent (Claude Opus 5.5 in Amp) is building this app on Adeptus, linked to a local checkout of the framework (`npm run link:adeptus`). This file records where the skills and packages led it wrong, so they can be fixed in the Adeptus repository. Each open item says what the agent read, what went wrong, and a suggested change.

Adeptus `main` (through `ffa6b818`) addresses every finding from the first two rounds, and this app no longer carries a workaround for any of them. Twenty-two findings are open: items 1, 2, 3, 4 and 6 to 23. Item 5 is fixed on Adeptus `main` and waits for a release after 0.7.1.

Items 3 to 11 come from the third round: building the component library in `src/design` with Claude Code, on the published 0.7.1. Each was reproduced in a small app of its own or a separate type check, so this app's code isn't the cause.

## Status

| Finding | State |
| --- | --- |
| "Use `Page.ref` for native APIs" sent the agent to a ref for a data stream | Addressed: refs are for element-bound objects; streamed data goes to a page service |
| No skill showed a page reading server-sent events | Addressed: `adeptus-fullstack/references/live-events.md` |
| Mounting a route meant hand-copying the generated entry | Addressed: `src/app.server.ts` exports `routes` |
| A side-effecting SSE `GET` had no origin protection | Addressed by guidance: start work in a form action, keep the `GET` read-only |
| Events had no typed shape | Addressed: `HttpApiSchema.StreamSse` with a shared Schema |
| The starter put `@adeptus/ui` in devDependencies | Addressed in the starters |
| `Button` ignored its `type` option; `Field.Error` always drew | Fixed in `efc3f51b` |
| The textarea's submit shortcut dropped the form's intent, and the router dropped the POST silently | Fixed in `ffa6b818`: the shortcut presses the default button, and the router warns |
| The live-events guide never started reading when a page opened | Addressed in `ffa6b818`: the `/live-report` example |
| A route reading an `appLayer` service at build time got an unreadable error | Addressed in `ffa6b818`: "Read services inside the handler" |
| `createServerEntry` inferred no app services from an inline `appLayer` | Fixed in `ffa6b818` |
| `Page.ref` arity and `page.href(page, {})` errors pointed nowhere | Fixed in `ffa6b818`: both errors now name the fix |
| Developing against a linked checkout needs three Vite settings | Open, item 1 |
| `ui.outlet()` draws a wrapper the guides never mention | Addressed: the core skill's `App.layout` entry names `[data-router-outlet]` |
| A live feed can't refresh a query without reaching for router internals | No API needed; the guide still lacks the pattern, item 2 |
| A `Field` around an `Input` loses `invalid` and `disabled` in the server's HTML | Open, item 3 |
| A drawer's `data-side` ignores the side that `render` gives | Open, item 4, with a workaround |
| `Navigator.urlAt` gives entries of an earlier page load | Fixed in `7b0b5d0d`, not released yet, item 5, with a workaround |
| A component that returns the wrong kind of node is told that `state` doesn't exist | Open, item 6 |
| A component around a control can't pass on what its content needs | Open, item 7, with a workaround |
| A helper that takes children has no documented type | Open, item 8 |
| Every use of a control repeats three steps | Open, item 9 |
| The guides hide how a page links to another page of its own kind | Open, item 10. The app's workaround was a mistake and is gone |
| A wrapped control goes on as the next one drawn at its place, and keeps the focus | Open, item 11 |
| The guides don't say when a ref runs again, nor how to draw a running time | Open, item 12 |
| A keyed component with `state` is always drawn again with its parent | Open, item 13 |
| An app can't say where the DevTools launcher stands | Open, item 14 |
| Code can't run a form action without a form in the page | Open, item 15, with a workaround |
| `invalidate` ends the load that runs, so a busy feed keeps a page from ever refreshing | Open, item 16, with a workaround |
| `provides` can't start a service from the loaded data | Open, item 17 |
| A query can't be drawn stale on its open page and waited for on the way back to it | Open, item 18, with a workaround |
| Nothing public says that the server's page isn't taken over yet | Open, item 19, with a workaround |
| A link shows no sign while a guard waits | Open, item 20, avoided |
| A load has no time limit, and a click joins one that was left | Open, item 21, with a workaround |
| `invalidate` drops what was kept, and starts the load of a navigation again | Open, item 22, avoided |
| A link that is drawn anew loses its pending mark | Open, item 23, with a workaround |

## 1. Developing against a linked checkout needs three Vite settings

**What the agent did:** to iterate on Adeptus and this app together, it replaced `node_modules/@adeptus/{core,ui,devtools}` with symlinks to `../adeptus/packages/*`.

**What was wrong:** Node, Vite and TypeScript follow a symlink to its real path. The Adeptus runtime then resolved `effect` from `../adeptus/node_modules`, so server rendering loaded two copies of `effect` next to each other. Making it work took three settings in `vite.config.ts`, applied only while the packages are linked:

- `resolve.preserveSymlinks: true`, so imports resolve from the link path and the app's own `effect` and `@ui-sdk/core`;
- `ssr.noExternal: [/^@adeptus\//]`, because otherwise Vite hands the packages to Node during server rendering, and Node follows the link;
- `optimizeDeps.force: true`, because the plugin always pre-bundles `@adeptus/core`, so a rebuilt `dist` doesn't show up until Vite's cache is cleared.

`tsconfig.json` also needs `preserveSymlinks: true`. Separately, the app loads the packages' built `dist`, so a source change in Adeptus shows up only after `npm run build:framework`.

**Suggested change:** have the `adeptus()` plugin detect linked `@adeptus/*` packages and apply those settings itself, or ship an `adeptus link <path>` command that links the packages and writes them. A sentence in the contributing docs about rebuilding `dist` would cover the rest.

## 2. Refreshing a query from a live feed has no worked example

**What the agent did first:** the sidebar's thread list is a layout query (`Workspace`). The page's `Turn` service, which reads one turn, called `Workspace.invalidate({})` when that turn ended. That needs `Cache | Loads`, which a `Page.ref` can't use and which are exported only from `@adeptus/core/advanced`, so the agent captured them with `Effect.context` and a derived type, and marked it `ADEPTUS-WORKAROUND`.

**What the intake thread found:** no framework change was needed; the design was wrong. Leaving or switching pages closes the page's reader, so a turn that ended afterwards never refreshed the list. The server must announce every start and end, and a listener at the layout's scope must refresh the query.

**What the app does now:**

- The server streams version numbers on `GET /api/events`, sending the current ones first: a `threads` event when any turn starts or ends, and a `tree` event when the working tree changes.
- The layout's `provides` has a `LiveFeed` service. Its listener is forked in the layer's scope, so `Workspace.invalidate({})` needs no named types. The Changes panel was first a streamed layout resource, but `ui.stream` draws its ready view in a `<template>` only JavaScript moves into place, so the panel and its commit form never showed without JavaScript. Its files now come with the layout's `Workspace` query, which both events refresh in place. It waits on a `Deferred` until a `Page.ref` on the shell starts it, so server rendering never opens an `EventSource`.

**Suggested change:** add this case to `live-events.md`: a feed that refreshes a layout query, in the layout's `provides`, with the listener forked in the layer and started by a ref. The `Deferred` that keeps it closed during server rendering is the part an agent is least likely to find alone; if a layer can tell it runs in the browser, say how.

## 3. A `Field` around an `Input` loses `invalid` and `disabled` in the server's HTML

**Expected:** `Field`'s documentation says that `Input.Root` can take the place of `Field.Control`, and that "`disabled` and `invalid` apply to either".

**What happened (0.7.1):** they apply only once the page has hydrated. The server's HTML ties the label to the input and leaves out everything else. After a refused form without JavaScript, a screen reader isn't told which field is wrong or what the error is. A field that should be disabled can be edited and sent.

```ts
field.render({ invalid: true }, () =>
  Field.Root(ui, field, {},
    Field.Label(ui, field, {}, "B"),
    line.render({}, () => Input.Root(ui, line, { attrs: { name: "b" } })),
    Field.Error(ui, field, {}, "Bad")))
// The server sends:           <input data-slot="input" name="b" id="b-control">
// With Field.Control instead: <input … id="b-control" aria-describedby="b-description b-error" aria-invalid="true" …>
```

With `{ invalid: true, disabled: true }`, the nested input has no `disabled` either.

**How it was checked:** both forms side by side in an app with nothing else, in the server's response and in Chrome. Only the nested input differs, and Chrome shows the right attributes after hydration. `Root` in `@adeptus/ui`'s `field.js` rewrites a nested input's `id` and copies nothing more.

**Where:** `TextField` in `src/design/field.ts`, which every labelled field of the app uses. No workaround.

**Suggested change:** have `Field.Root` give a nested `Input` or `Textarea` the same server attributes as `Field.Control`: `aria-invalid`, `aria-describedby` and `disabled`.

## 4. A drawer's `data-side` ignores the side that `render` gives

**Expected:** `side` is an option of `render`, so a drawer can come from the window's side on a desktop and from the bottom on a phone. Styles select it by `data-side`.

**What happened (0.7.1, `@ui-sdk/core` 0.1.0-beta.26):** the drawer moves and is placed by the side from `render`, and `data-side` stays what `local` was given, or `bottom`.

```ts
state: () => ({ open: false, d: Drawer.local({ id: "d" }) })
// …
d.render({ open, side: "end", onOpenChange }, () => /* Trigger, Backdrop, Viewport, Content */)
// Open, the content is at the right edge of the window, with data-side="bottom".
```

**How it was checked:** in the small app, in Chrome, and in the server's HTML for a drawer that starts open. In `@ui-sdk/core`, the drawer's `state` reads `side` once and its `sync` leaves it out, while `attachSheet` reads it live. So the fault is in the SDK that `@adeptus/ui` wraps.

**Where:** `src/design/drawer.ts`. The width of the window is known only in the browser, so the side can't be right in `local`. The workaround names a side there only for the drawer that never changes it, and the one CSS rule on `data-side`, in `src/design/drawer.css`, can count on it only for that drawer. The rest selects by the library's own classes.

**Suggested change:** add `side` to the drawer's `sync` in the SDK. Until then, say in `Drawer`'s documentation that `data-side` follows `local`.

## 5. `Navigator.urlAt` gives entries of an earlier page load

**Expected:** nothing for an entry that belongs to an earlier page load, as its documentation says.

**What happened (0.7.1):** it returns that entry's URL. An app that goes Back when the entry before is the page it wants then loads the whole page again, and the focus is lost.

```ts
// Load "/" and then "/b", each as a full page load. On "/b":
nav.urlAt(-1) // Some("/"), though navigation.entries() says sameDocument: false
```

**How it was checked:** in the small app, in Chrome. In this app without the workaround: load a thread, load the same thread with `?panel=changes`, press Escape. The page loads again and the focus is on `<body>`. With the workaround the document stays and the focus goes to the Changes button.

**Where:** `closeTo` in `src/app.ts`, which looks at `window.navigation` itself.

**Suggested change:** none beyond `7b0b5d0d`, which is on Adeptus `main`. When a release has it, remove the workaround.

## 6. A component that returns the wrong kind of node is told that `state` doesn't exist

**Expected:** an error at the returned value: a component must draw an element or a component, and this is a `TemplateNode`, which can also be text or a fragment.

**What happened (0.7.1):** the error is at `state`, which is right.

```ts
const Bare = Page.component(
  { state: () => ({ d: Dialog.local({ id: "x" }) }) },
  (_: {}, _services, ui) => ui.state.value.d.render({ open: true }, () => Dialog.Content(ui, ui.state.value.d, {}, "Hi")),
)
// TS2769: No overload matches this call. The last overload gave the following error.
//   Object literal may only specify known properties, and 'state' does not exist in type '{ readonly name?: …; readonly uses: {}; … }'.
```

A part that is drawn only while its control is open, such as `Dialog.Content`, returns a `TemplateNode`, so this is easy to write. The answer is an element around it.

**How it was checked:** the lines above in a file of their own. TypeScript reports the last of `Page.component`'s four overloads, and only the first one has `state`.

**Where:** met while typing the components of `src/design`. No workaround needed once the cause was clear.

**Suggested change:** put the overload with `state` last, or let the overloads accept any node and refuse a wrong one in the return type with a message that names the fix, as `ServerCheck` does. Add a sentence on `TemplateRoot` and `TemplateNode` to the interactions skill.

## 7. A component around a control can't pass on what its content needs

**Expected:** an app wraps a dialog once, gives it any content, and the page is still asked to provide the services that content uses. `ui.el` does this for its children.

**What happened (0.7.1):** the props of `Page.component` have one fixed type. If `content` is `ReadonlyArray<Page.TemplateNode>`, a component that uses a service is refused. If it is `TemplateNode<unknown, unknown>`, the result needs `unknown`, and what the content really uses is lost.

```ts
const Box = Page.component(
  { state: () => ({ d: Dialog.local({ id: "x" }) }) },
  ({ content }: { readonly content: ReadonlyArray<Page.TemplateNode> }, _, ui) => /* draws the dialog around content */,
)
Box(ui, { content: [UsesAService(ui, {})] })
// TS2322: Type 'TemplateElement<S, never>' is not assignable to type 'TemplateNode<never, never>'.
```

**How it was checked:** both types in a file of their own. The guides don't cover components that take content.

**Where:** `Dialog`, `Drawer`, `Tooltip` and `HoverCard` in `src/design`. Each is a component typed with `never`, and a generic function around it that casts the props and writes the needs back in its return type. A mistake in that cast would hide a missing service until the page is drawn.

**Suggested change:** let a component take children after its props, `Box(ui, props, ...children)`, and add their needs to its own as `ui.el` does. Otherwise, document the generic function as the way to do it.

## 8. A helper that takes children has no documented type

**Expected:** a function that draws an element around its children is a common part of a component library, so the guides would show its type.

**What happened (0.7.1):** the obvious type works until two children use different services.

```ts
const row = <N, C>(ui: Page.TemplateUI, ...children: ReadonlyArray<Page.TemplateNode<N, C>>) => ui.el("div", {}, ...children)
row(ui, UsesA(ui, {}), UsesB(ui, {}))
// TS2345: Type 'TemplateElement<B, never>' is not assignable to type 'TemplateElement<A, never>'.
```

This works, and the needs of every child reach the page:

```ts
const row = <const C extends ReadonlyArray<Page.TemplateNode<unknown, unknown>>>(ui: Page.TemplateUI, ...children: C) => ui.el("div", {}, ...children)
```

The agent found it by reading the declaration of `ui.el`. Its return type can only be inferred: `NeedsOf` and `ClientNeedsOf` aren't in the `Page` namespace, only in `@adeptus/core/renderer/template`.

**How it was checked:** both versions in a file of their own.

**Where:** `toolbar` in `src/design/panel.ts` and `disclosure` in `src/design/disclosure.ts`.

**Suggested change:** show the second version in the interactions skill, under a heading on shared parts, and export the two types from `Page`.

## 9. Every use of a control repeats three steps

**Expected:** a button with a text and a posted value takes about one line.

**What happened (0.7.1):** each control needs a component with `state`, a `local` handle with an ID of its own, `render` with a snapshot, and its parts inside a callback, even when it has no state to keep. The ID of a `Button` doesn't show in the HTML, and it still has to be unique on the page.

```ts
const Save = Page.component(
  { state: () => ({ save: Button.local({ id: "save", type: "submit" }) }) },
  ({ busy }: { readonly busy: boolean }, _, ui) => {
    const { save } = ui.state.value
    return save.render({ disabled: busy, focusableWhenDisabled: true }, () => Button.Root(ui, save, { attrs: { class: "button" } }, "Save"))
  },
)
```

The guides show every control this way and never suggest wrapping one. So `src/app.ts` had 33 `local` calls, each with its class names and its own idea of what busy looks like. Moving them to `src/design` left 11 in the whole app.

**How it was checked:** by counting `.local(` before (`f7b99fd`) and after. The steps are the documented ones.

**Where:** `src/design/button.ts`, `field.ts`, `dialog.ts`, `drawer.ts` and `float.ts` now do this once each.

**Suggested change:** give the controls without state of their own, `Button` and `Input` first, a form for a single use, such as `Button.simple(ui, { id, type, disabled, attrs }, "Save")`. Add a recipe to the UI skill: "Wrap each control once, in your app's own component", with a button, a labelled field and a dialog.

## 10. The guides hide how a page links to another page of its own kind

**Expected:** to find how a thread's page links to another thread with typed parameters.

**What happened (0.7.1):** `page.href(threadPage, …)` inside `threadPage`'s own view makes its type refer to itself (TS7022). The core README names that problem and offers `page.hrefSelf`, which changes only the search. The routing skill lists `page.href`, `page.hrefSelf` and `app.href` without saying which one fits here. So the agent built the URL from strings and marked it as a workaround.

**The app was wrong:** the answer is one sentence in `adeptus-core/references/interactive-pages.md`, under a slideshow: "A typed helper with an explicit return type breaks the inference cycle when a page links to itself."

```ts
const threadHref = (id: string): string => app.href(threadPage, { id })
```

**How it was checked:** it compiles, and gives the same URLs as the string version for every combination the app uses. Only a space in a search value differs: `+` instead of `%20`. The links in the crew view, its history, the crew panel and the inbox open the right thread without a page load.

**Where:** `threadHref` in `src/app.ts`. The workaround is gone.

**Suggested change:** put this helper next to `page.hrefSelf` in the core README and in step 3 of the routing skill. The new lint rule `no-built-href`, on Adeptus `main`, would send an agent the same wrong way: its message names `page.href`, `page.hrefSelf` and `app.href`, and not this case.

## 11. A wrapped control goes on as the next one drawn at its place

**Expected:** a component that builds its control from an `id` prop gives a new control when another `id` is drawn at the same place, or says that it doesn't.

**What happened (0.7.1):** `state` runs once, so the component keeps the control of the first `id`. When the two buttons differ only in their words, the DOM element stays too, and with it the focus. On `/connect`, pressing "Connect Claude" replaces that button with a code field and "Finish". "Finish" was the same element, so it had the focus. Before, each control was a `local` handle of its own in the card's state, and the focus went to the card's heading.

```ts
const Press = Page.component(
  { state: ({ id }: { readonly id: string; readonly text: string }) => ({ control: Button.local({ id }) }) },
  ({ text }, _, ui) => {
    const { control } = ui.state.value
    return control.render({}, () => Button.Root(ui, control, {}, text))
  },
)
// In a component whose state is `false` until the button is pressed:
ui.el("div", { on: { click: () => ui.state.set(true) } },
  ui.state.value ? Press(ui, { id: "finish", text: "Finish" }) : Press(ui, { id: "connect", text: "Connect" }))
```

After the press the button says "Finish", is the same DOM element, and still has the focus. With `key: id` on both calls it is a new element without the focus.

**How it was checked:** with this component on a page of its own, once without and once with the key, in Chrome.

**What the guides say:** the type documentation of `Page.component` has it right: later props "do not initialize the state again: give the call another key for that". The skills name `key` only for a list (`adeptus-core/SKILL.md`, section 4), and nothing there speaks of two controls that take turns. `@adeptus/ui`'s guide doesn't mention it. The mistake is easy to make in the wrapper that item 9 asks for, and no error shows it.

**Where:** `src/design/keyed.ts` gives every control of the library its `id` as its key, unless the screen gives another. It isn't marked as a workaround, since `key` is the documented way.

**Suggested change:** in development, warn when a component draws a control whose `local` was made from another `id` than its props now have, or let `Page.component` take `key: ({ id }) => id` in its definition, so that a wrapper says once what makes it another instance. Add to section 4 of the core skill: "Two controls that take turns at one place need a `key` each, as in a list."

## 12. The guides don't say when a ref runs again, nor how to draw a running time

**Expected:** to find in the skills how to draw a time that goes on by itself, such as "42 min": the server draws it first, and the browser must first draw the same.

**What happened (0.7.1):** the interactions skill lists timers in its description. Its only example starts a slide's timer, which navigates and draws nothing. A ref that ticks has to know when it is run again, since each tick draws the component again. The skills and the README don't say. The type documentation of `Page.ref` does: it runs again only when a field of its capture changes, compared with `Equal.equals`. An older comment in this app had it as "on every draw", which is only so for a capture with a new function in it.

**What the app does:** the capture holds the time that is drawn and how long its words stay true. The ref sleeps that long and sets the time, which changes the capture and starts the next sleep. The first draw counts up to the server's own `now`, which comes with the data, so nothing differs at hydration.

```ts
const tick = Page.ref<HTMLElement, { readonly now: number; readonly wait: number; readonly set: (now: number) => Effect.Effect<void> }>()(
  (_, { now, wait, set }) => Effect.andThen(Effect.sleep(wait), Effect.suspend(() => set(now + wait))))
const Elapsed = Page.component({ state: () => undefined as number | undefined }, ({ since, read }: { readonly since: number; readonly read: number }, _, ui) => {
  const now = Math.max(read, ui.state.value ?? 0)
  return ui.el("span", { ref: tick({ now, wait: 60_000 - (now - since) % 60_000, set: ui.state.set }) }, `${Math.floor((now - since) / 60_000)} min`)
})
```

**Where:** `keepTime` and `SpentLine` in `src/app.ts`. It isn't a workaround.

**Suggested change:** say in section 4 of the core skill when a ref runs again, and add this example to the interactions skill, with the server's `now` and what to do while the page is hidden.

## 13. A keyed component with `state` is always drawn again with its parent

Unlike items 3 to 11, this one was found in this app and read in the source of `@adeptus/core` 0.7.1, not reproduced in an app of its own.

**What the agent did:** the bar of tabs (`TopBar` in `src/app.ts`) draws 80 keyed `ThreadTab`s. To know when one navigation is on its way, it followed `RouterStatus.navigation`.

**What was expected:** a tab whose props didn't change is left alone when the bar is drawn again. `Kept.d.ts` says so: "the root each keyed component drew (while its props and what it follows are the very same values)".

**What happened:** every navigation drew all 80 tabs, with their hover cards, three more times: at `pending`, at `committing` and at `Idle`. Switching tabs went from 53 to 91 ms (median, dev server). Two things cause it:

- `component` in `renderer/template/Component.js` asks `KeptDrawing` only when the component has no `state` (`if (plain(draw))`). One with `state` always gives a new boundary. Any row with a control from `@adeptus/ui` has state.
- It also doesn't ask while the DevTools inspect (`value !== void 0`), so in development nothing is kept and a slow list looks slower than in production.

**Reproduction:** a parent that follows a ref and draws a keyed child with equal props. Count the child's draws while the ref changes. By the source, without `state` in the child's spec it should stay at 1 in a production build, and with `state: () => false` go up each time.

**In the app:** no workaround, the bar follows less. `follows` gets the props, so it picks `router.navigation` only while New thread is open, and otherwise a ref that never changes (`still` in the `Tabs` service).

**Suggested change:** keep a keyed component with `state` too, while its props, what it follows and its cell are the same. Until then, say in `shared-state.md` that a parent's followed ref draws every child with `state` again, that `RouterStatus.navigation` changes three times on each navigation, and that `follows` can choose its refs by the props.

## 14. An app can't say where the DevTools launcher stands

Found with `@adeptus/devtools` 0.7.1.

**What was expected:** a setting in `adeptus({ devtools: … })` for the corner where the closed launcher starts, since an app knows which of its corners has controls.

**What happened:** it always starts at the bottom right, where a chat app has its message box. At 390 px it covers the microphone, the last button there, and with two threads side by side at 1440 px the one on the right. The README says to drag it, or to focus it and press an arrow key. That works and is remembered, but only for that browser and address. Every new port, fresh profile and headless browser starts at the bottom right again, so each tester and agent finds the button covered, in screenshots too.

**Reproduction:** in a new starter with `adeptus({ devtools: true })`, put a button at the bottom right with `position: fixed; right: 16px; bottom: 16px`. Open it in a new browser profile and click the button: the launcher gets the click. Neither the `devtools` option of the Vite plugin nor `PanelOptions` has a corner.

**In the app:** no workaround.

**Suggested change:** a `corner` in `PanelOptions` and in the plugin's `devtools` option, used until someone moves the launcher. The names that it already has would do, such as `"bottom-right"`.

## 15. Code can't run a form action without a form in the page

Found with `@adeptus/core` 0.7.1.

**What was expected:** a way to run a `FormAction` from an event handler or a service, with its input checked and its typed answer, that a navigation doesn't end.

**What happened:** `form.requestSubmit(button)` is the only way in. `RouterStatus.form(contract)` keeps one run for each contract, so a second submission takes the place of the first. Closing a tab must also open the next one in the same moment, and several can be closed within a second, so neither fits.

**Reproduction:** a list where each row has a button that removes it and goes to another page. Press two of them quickly, or press the one of the row whose page is open: one form can't both post and navigate, and the first of two runs is no longer known.

**In the app:** `Tabs` in `src/app.ts` posts the same fields with `fetch`, one after the other, and then invalidates the query. It has to know the name of the field `intent`, that the answer is a redirect, and it gets no typed error.

**Suggested change:** `Action.run(page, "closeTabs", input)`, an Effect with the action's `success` and `error`, whose lifetime is that of the scope it runs in.

## 16. `invalidate` ends the load that runs, so a busy feed keeps a page from ever refreshing

**Expected:** a layout query that a live feed refreshes, as item 2 and `live-events.md` describe, keeps up with the feed. While changes keep coming, the page is at most about two loads behind.

**What happened (0.7.1):** `invalidate` returns once the entry is expired. The router then reads again behind the screen, and `Loads.acquire` replaces a load that began before that write, which aborts its request. While changes come faster than a load takes, no load finishes and the screen stays as it was until the feed is quiet. In this app, with a new thread every 0.5 s and loads of 700 ms, 95 of 96 loads were aborted and the inbox was up to 12.7 s behind.

```ts
// Board's fetch takes 700 ms, and a page shows it.
yield* Effect.repeat(Board.invalidate({}), Schedule.spaced("500 millis"))
// The page never shows a newer board. Each request is aborted after 500 ms.
```

Handling the feed's messages one at a time doesn't help, because `invalidate` doesn't wait for the read. `get` after it can wait for one query, but its caller has to know the arguments. After `invalidateAll` only the router knows which entries are on screen.

**Workaround:** `paced` and `pacedWorkspace` in `src/turn.ts`. They remember in a sliding queue of one that something changed, wait for the loads of the keys in the store's `expirations` with `Loads.inFlight`, and only then invalidate. They take `Loads` and `Store` from `@adeptus/core/advanced`, and find a query's keys by its name in them. They also start a load again that doesn't answer within 10 seconds, and give each further try twice as long. Neither a query nor its endpoint has a time limit, so otherwise a request that hangs keeps the old data on screen until something else changes.

**Suggested change:** an option for refreshes behind the screen, such as `invalidate(args, { during: "finish" })`: a load that runs is finished and drawn, and one more follows if the entry was expired meanwhile. Replacing it is still right for a person's own write. If that isn't wanted, an `invalidate` that can be awaited until the screen has read again would do. `live-events.md` should say what happens when messages come faster than a load. A time limit for refreshes behind the screen, with a longer one after each try, would take care of requests that hang.

## 17. `provides` can't start a service from the loaded data

**What the app needs:** a thread's page loads the log so far, and a service from `provides` reads on from there with an EventSource. The components follow the service.

**Expected:** a way to start the service from what the page loaded, on the server, at hydration and after a navigation, before the first drawing.

**What happens (0.7.1):** a level's Layer is built before its data loads, so the factory receives only `params`. A loader can use the service, but hydration skips the loader, so what it put there is missing in the browser. A `Page.ref` runs after the first drawing, which then shows an empty service. The guide on live events starts from nothing too, so its page grows after it opens.

**Reproduction:**

```ts
class Feed extends Context.Service<Feed, { readonly lines: SubscriptionRef.SubscriptionRef<ReadonlyArray<string>> }>()("Feed") {}
const page = Page.define({
  path: "/feeds/:id",
  params: { id: Schema.String },
  query: ({ params }) => Route.query(LinesSoFar, params),
  // There is no `data` here.
  provides: ({ params }) => Layer.effect(Feed, Effect.map(SubscriptionRef.make<ReadonlyArray<string>>([]), (lines) => ({ lines }))),
  view: (page, ui) => Lines(ui, {}),
})
```

**What the app does instead:** each component gets the loaded log as a prop, and its `follows` asks the service for the state of that log, which makes it on the first call (`of` in `src/turn.ts`). It works in all three cases, but a function that should only pick refs also makes them, and every component has to pass the log along.

**Suggested change:** a `live: ({ data, params }) => Layer` that is built once the data is there, before the view is drawn, also at hydration. Or show this pattern in `live-events.md`: load what there is, then stream from its cursor.

## 18. A query can't be drawn stale on its open page and waited for on the way back to it

**Expected:** a link within an open page, such as `?step=`, draws at once from what the page has. Coming back to the page later waits for its new data, so that a conversation doesn't open at an old end and then move.

**What happens (0.7.1):** `whenStale` is one choice for both. With `"draw"`, coming back shows the old data and then changes it. With `"wait"`, every link within the page waits for the server too, and while the server is away it leads to the error screen instead of the open page.

**Reproduction:** a page whose query has `staleTime: "5 seconds"`. Open it, go to another page, let its data change on the server, wait 6 seconds and go Back.

**Where the workaround is:** `loadAgain` in `src/app.ts`. Unless the page is open, its guard gives a kept entry that is stale a lifetime of zero with `store.adopt(key, data, { lifetime: Store.spent })`, so the router loads it as on a first visit. It needs `Store` from `@adeptus/core/advanced`.

**Suggested change:** a `whenStale` that can tell the two apart, such as `"wait-on-arrival"`: wait when the navigation shows a new screen, and draw when it keeps the one that is there.

## 19. Nothing public says that the server's page isn't taken over yet

**Expected:** a way for a stylesheet to tell the server's HTML, before the app has taken it over, from the running app.

**What happens (0.7.1):** a conversation opens at its end, which only a script can scroll to. The browser can paint the server's HTML before that, at the start. The only sign of it is `data-router-render` on the layout's root, which goes away at hydration. No guide mentions it, so it may change.

**Reproduction:** a page that draws a long scrolling list on the server and a `Page.ref` that scrolls it to its end. Reload it: the start of the list flashes.

**Where the workaround is:** the `arriving` animation in `src/style.css`, which hides the conversation for at most 1 s while that mark is there.

**Suggested change:** document the attribute, or set one on `<html>`, such as `data-router-hydrating`, until the first screen is adopted.

## 20. A link shows no sign while a guard waits

**Expected:** a link that was followed gets `data-navigation="pending"` and `RouterStatus.navigation` says `Pending` however the navigation spends its time.

**What happens (0.7.1):** the router runs the guards first (`openBranch`), and marks the navigation as pending only when it begins to load (`waited` in `Arrivals.js`). While a guard waits, for a session or a permission, say, nothing on the page tells that the click worked. The guides don't mention it.

**Reproduction:**

```ts
const slow = Page.define({ path: "/slow", guard: () => Effect.sleep("3 seconds"), view: (_, ui) => ui.el("p", {}, "Here") })
```

Follow a link to it: the link isn't marked during the 3 seconds.

**What the app does instead:** its guards don't wait for the thread. The query does, see item 18.

**Suggested change:** mark the navigation as pending before the guards, with the same short delay. At least say in `navigation.md` that a guard's wait isn't shown.

## 21. A load has no time limit, and a click joins one that was left

**Expected:** a load can say how long it may take. A link that is followed again after the reader went elsewhere asks the server again.

**What happens (0.7.1):** a request that never answers keeps the navigation waiting for good. Loads are shared by key, and one that nobody waits for goes on for 5 s, which `ABANDONED_LOAD_GRACE` sets. Whoever comes back within that time joins it and keeps it going, also when the server has long been back. A time limit inside `fetch` isn't enough: the queries that it reads with `get` have the same 5 s, so the next try joins the dead request.

**Reproduction:** a page whose query's request hangs once. Follow a link to it, follow another link, and within 5 s the first one again. The page never opens, though a new request would be answered.

**Where the workaround is:** `endLeft` and `endLeftLoads` in `src/turn.ts`. A page's load is ended with `Loads.inFlight(key)` and `abandon` when `RouterStatus.navigation` moves on to another address. Inside `fetch`, the page's query calls the fetchers of the queries that it needs directly (`uncached` in the same file) instead of with `get`, each with `Effect.timeout`, so that a limit also ends the request.

**Suggested change:** a `timeout` for a query and for a page's load, which fails with a typed error and ends the request. And let a navigation that the reader started join a load that was left only while it is younger than, say, a second, or let a query set the grace.

## 22. `invalidate` drops what was kept, and starts the load of a navigation again

**Expected:** `invalidate` says that an answer is old. What was kept can still be shown if the server then fails, and a navigation that is loading goes on: it opens with its answer, and what changed meanwhile is read behind it.

**What happens (0.7.1):** the entry is emptied, so `store.peek` finds nothing. A load under way whose key, or a key that it read with `get`, expires is thrown away when it lands and starts again. With a feed that says "some thread changed", the only thing to call is `invalidateAll`, so an event about one thread makes the app forget all the others and holds back every page that is opening.

**Reproduction:** a page whose query takes 4 seconds. Follow a link to it, and call `invalidateAll` after 1, 2 and 3 seconds: the page opens after 8 seconds instead of 4, and later if the calls go on. For the other half: open the page, go elsewhere, call `invalidateAll`, let the server fail, and go back: `peek` gives nothing to fall back on.

**What the app does instead:** it never invalidates its threads. `Logs` in `src/turn.ts` keeps the last good answer of each thread apart from the cache, the feed reads only the threads on screen, and `store.update` puts the result into the shown page's entry. That entry isn't tied to the time of the read, so the app counts the feed's events itself to know what is older than the last change.

**Suggested change:** let `invalidate` keep the old value, marked as expired, for `peek` and for a fallback when the load fails. Add a way to refresh only what is on screen, such as `Query.refreshShown`, and an option by which a navigation's load isn't started again but followed by a refresh.

## 23. A link that is drawn anew loses its pending mark

**Expected:** a link that was followed has `data-navigation="pending"` until its page opens, also when the list around it changes meanwhile.

**What happens (0.7.1):** the router marks the element that was clicked (`Marks.js`). When a refresh moves the row to another group, it is a new element without the mark, and the page looks as if the click was forgotten.

**Reproduction:** two keyed lists in a layout, whose query moves an item from one to the other. Follow the item's link to a slow page, and refresh the layout's query while it loads.

**Where the workaround is:** `stayPending` in `src/app.ts`. A ref on each row sets the mark on a new link while `RouterStatus.navigation` is `Pending` with its address.

**Suggested change:** after a drawing, if the marked element has left the document, mark the link in it that has the same `data-router-key` or address.

## What worked

- **The live-events guide changed the design for the better.** "Never start a job … on this GET", "start work in … a form action" and "keep prompts … out of URLs" led straight to the current shape: a form action starts the turn and redirects to `/turns/:id`, a server service owns the process, and the SSE `GET` only reads the turn's log and resumes after `Last-Event-ID`.
- **`routes` from `src/app.server.ts` removed the hand-written entry**, and the generated `ServerCheck` caught the missing-service case.
- **`createServerEntry` in tests** covered routes and actions together, as Adeptus's own `http-sse.test.ts` does.
- `Page.component` with `follows`, `RouterStatus.form(contract)` with `Form.field`, and the `@adeptus/ui` controls behaved as documented.

## Process notes on the agent's side

- **It first skipped `adeptus-core/SKILL.md`** and loaded the focused skills directly. The focused skills now open by pointing at the core skill's section 4, which covers this.
- **It called a performance concern the reason without measuring it.** A line in the interactions skill such as "measure with DevTools `get_trace` before moving work out of views" would set the expectation.
