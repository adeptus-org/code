# Adeptus skills: where an agent went wrong

An agent (Claude Opus 5.5 in Amp) is building this app on Adeptus, linked to a local checkout of the framework (`npm run link:adeptus`). This file records where the skills and packages led it wrong, so they can be fixed in the Adeptus repository. Each open item says what the agent read, what went wrong, and a suggested change.

Adeptus `main` (through `ffa6b818`) addresses every finding from the first two rounds, and this app no longer carries a workaround for any of them. Thirty-two findings are open: items 1, 6 to 17, 20, 21 and 25 to 41. Items 2, 3 and 5 are fixed in 0.8.0, item 16 in part, item 22 in 0.8.1, items 4, 18, 19 and 23 in 0.8.2, and item 24 in 0.8.3, which this app uses. Items 1, 6 to 15, 17, 20 and 21 were found on 0.7.1 and not tried again since.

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
| A live feed can't refresh a query without reaching for router internals | Fixed in 0.8.0, item 2: `live-events.md` has the pattern, with `refresh` |
| A `Field` around an `Input` loses `invalid` and `disabled` in the server's HTML | Fixed in 0.8.0, item 3 |
| A drawer's `data-side` ignores the side that `render` gives | Fixed in 0.8.2, item 4. The workaround is gone |
| `Navigator.urlAt` gives entries of an earlier page load | Fixed in 0.8.0, item 5. The workaround is gone |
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
| `invalidate` ends the load that runs, so a busy feed keeps a page from ever refreshing | Partly fixed in 0.8.0 with `refresh`, item 16. A load that hangs still needs the workaround |
| `provides` can't start a service from the loaded data | Open, item 17 |
| A query made from one with `staleTime: 0` is loaded without end | Fixed in 0.8.2, item 18. `Log` keeps its second for another reason |
| A `Switch` can't send the form around it | Fixed in 0.8.2, item 19. The workaround is gone |
| `app.href` makes files import each other in a circle once a view has its own file | Open, item 20, with a second route tree instead |
| A hot update of an app that uses `page.href` always loads the page again | Open, item 21 |
| A page whose read hung once can't be opened any more | Fixed in 0.8.1, item 22 |
| A component that follows a service describes its whole list again on every change | Fixed in 0.8.2, item 23. The app uses it |
| An animation fills the recording of the DevTools panel, and its count stops at 5000 | Fixed in 0.8.3, item 24 |
| `no-raw-control` asks for a `Collapsible` and a `Radio` that don't work without JavaScript | Open, item 25 |
| `on` can't listen in the capture phase, so a parent misses `toggle`, `scroll` and a press before its control hears it | Open, item 26, with a workaround |
| `no-imperative-dom` refuses listeners on the window and the document, and nothing takes their place | Open, item 27, with a workaround |
| Nothing holds many elements by name, to measure, scroll or focus them | Open, item 28, with a workaround |
| An app can't ask whether a dialog, menu or card is open | Open, item 29, with a workaround |
| An element takes one ref, and a behavior that needs a ref and handlers has no home | Open, item 30, with a workaround |
| The type of `routes` refuses a service that `appLayer` has, when a library needs it to build the handlers | Open, item 31. The app's workaround wasn't needed and is gone |
| A document has no data when its layout and page read the same query and that is answered at once, so the browser draws the page again | Open, item 32. A setting of the framework avoids it |
| A new tag in the head stands in the page before it has its attributes | Open, item 33 |
| A text that the browser found before the app started is folded away again | Open, item 34 |
| The first control in a page makes the browser lay out all of it again | Open, item 35, with a workaround |
| No `Collapsible` sleeps, so many closed ones make a page slow to start | Open, item 36 |
| The guides don't say what becomes of a first drawing that differs from the server's | Open, item 37 |
| A handler that prevents an event in its Effect comes too late for the control | Open, item 38 |
| A popover hears Escape on its button only after everything around it | Open, item 39, with a workaround |
| A popover gives the focus to something that is out of sight in it | Open, item 40, with a workaround |
| A test can't press what a component draws | Open, item 41 |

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

**Fixed in 0.8.0.** Checked in this app: an empty message sent without JavaScript comes back with `aria-invalid` and the error in `aria-describedby`. On 0.7.1 it has neither.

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

**Where:** `TextField` in `src/design/field/field.ts`, which every labelled field of the app uses. No workaround.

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

**Where:** `src/design/drawer/drawer.ts`. The width of the window is known only in the browser, so the side can't be right in `local`. The workaround names a side there only for the drawer that never changes it, and the one CSS rule on `data-side`, in `src/design/drawer/drawer.css`, can count on it only for that drawer. The rest selects by the library's own classes.

**Suggested change:** add `side` to the drawer's `sync` in the SDK. Until then, say in `Drawer`'s documentation that `data-side` follows `local`.

**Fixed in 0.8.2** ([pull request 67](https://github.com/adeptus-org/adeptus/pull/67)). The server's HTML and the first frame still have the side given to `local`, so `src/design/drawer/drawer.ts` gives it the side that its look has then. `data-side` holds the physical side: `side: "end"` gives `right`, or `left` in a right-to-left page. The cause is in the SDK, reported as [issue 2571](https://github.com/vercel-labs/ui/issues/2571).

## 5. `Navigator.urlAt` gives entries of an earlier page load

**Fixed in 0.8.0.** Checked in Chromium without the workaround, with the Changes and Crew drawers at 1000 and 390 pixels: Escape keeps the document, and the focus goes to the button.

**Expected:** nothing for an entry that belongs to an earlier page load, as its documentation says.

**What happened (0.7.1):** it returns that entry's URL. An app that goes Back when the entry before is the page it wants then loads the whole page again, and the focus is lost.

```ts
// Load "/" and then "/b", each as a full page load. On "/b":
nav.urlAt(-1) // Some("/"), though navigation.entries() says sameDocument: false
```

**How it was checked:** in the small app, in Chrome. In this app without the workaround: load a thread, load the same thread with `?panel=changes`, press Escape. The page loads again and the focus is on `<body>`. With the workaround the document stays and the focus goes to the Changes button.

**Where:** `closeTo` in `src/screens/parts/links.ts`, which looks at `window.navigation` itself.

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

**Where:** `Dialog`, `Drawer`, `Tooltip`, `HoverCard`, `actions` and `disclosure` in `src/design`. Each is a component typed with `never`, and a generic function around it that casts the props and writes the needs back in its return type. A mistake in that cast would hide a missing service until the page is drawn. `choiceGroup` is made so for another reason: the values to choose from have a type, such as the names of the models, and a component can't be generic in that either.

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

**Where:** `toolbar` in `src/design/panel/panel.ts` and `disclosure` in `src/design/disclosure/disclosure.ts`.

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

**Where:** `button`, `field`, `dialog`, `drawer`, `float`, `menu` and `disclosure`, each in its folder in `src/design`, now do this once each.

**Suggested change:** give the controls without state of their own, `Button` and `Input` first, a form for a single use, such as `Button.simple(ui, { id, type, disabled, attrs }, "Save")`. Add a recipe to the UI skill: "Wrap each control once, in your app's own component", with a button, a labelled field and a dialog.

## 10. The guides hide how a page links to another page of its own kind

**Expected:** to find how a thread's page links to another thread with typed parameters.

**What happened (0.7.1):** `page.href(threadPage, …)` inside `threadPage`'s own view makes its type refer to itself (TS7022). The core README names that problem and offers `page.hrefSelf`, which changes only the search. The routing skill lists `page.href`, `page.hrefSelf` and `app.href` without saying which one fits here. So the agent built the URL from strings and marked it as a workaround.

**The app was wrong:** the answer is one sentence in `adeptus-core/references/interactive-pages.md`, under a slideshow: "A typed helper with an explicit return type breaks the inference cycle when a page links to itself."

```ts
const threadHref = (id: string): string => app.href(threadPage, { id })
```

**How it was checked:** it compiles, and gives the same URLs as the string version for every combination the app uses. Only a space in a search value differs: `+` instead of `%20`. The links in the crew view, its history, the crew panel and the inbox open the right thread without a page load.

**Where:** `threadHref`, then in `src/app.ts`. The workaround is gone. Since the screens have files of their own, it is in `src/screens/parts/links.ts` and works another way: see item 20.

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

**Where:** `keepTime` and `SpentLine` in `src/screens/parts/spent.ts`. It isn't a workaround.

**Suggested change:** say in section 4 of the core skill when a ref runs again, and add this example to the interactions skill, with the server's `now` and what to do while the page is hidden.

## 13. A keyed component with `state` is always drawn again with its parent

Unlike items 3 to 11, this one was found in this app and read in the source of `@adeptus/core` 0.7.1, not reproduced in an app of its own.

**What the agent did:** the bar of tabs (`TopBar` in `src/screens/topbar/topbar.ts`) draws 80 keyed `ThreadTab`s. To know when one navigation is on its way, it followed `RouterStatus.navigation`.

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

**In the app:** `Tabs` in `src/screens/topbar/tabs.ts` posts the same fields with `fetch`, one after the other, and then invalidates the query. It has to know the name of the field `intent`, that the answer is a redirect, and it gets no typed error.

**Suggested change:** `Action.run(page, "closeTabs", input)`, an Effect with the action's `success` and `error`, whose lifetime is that of the scope it runs in.

## 16. `invalidate` ends the load that runs, so a busy feed keeps a page from ever refreshing

**Partly fixed in 0.8.0.** `refresh` and `refreshAll` let the load that runs reach the screen and read once more after it. They wait for ever behind a load that never answers, as `live-events.md` says. Its advice, a timeout in the query's fetch, sets one fixed limit: a short one cuts off a slow server each time, and a long one leaves old data on screen. `paced` doubles its limit with each try, and after an outage it doesn't wait at all, so it stays. **Still suggested:** a time limit for `refresh` that grows with each try.

**Expected:** a layout query that a live feed refreshes, as item 2 and `live-events.md` describe, keeps up with the feed. While changes keep coming, the page is at most about two loads behind.

**What happened (0.7.1):** `invalidate` returns once the entry is expired. The router then reads again behind the screen, and `Loads.acquire` replaces a load that began before that write, which aborts its request. While changes come faster than a load takes, no load finishes and the screen stays as it was until the feed is quiet. In this app, with a new thread every 0.5 s and loads of 700 ms, 95 of 96 loads were aborted and the inbox was up to 12.7 s behind.

```ts
// Board's fetch takes 700 ms, and a page shows it.
yield* Effect.repeat(Board.invalidate({}), Schedule.spaced("500 millis"))
// The page never shows a newer board. Each request is aborted after 500 ms.
```

Handling the feed's messages one at a time doesn't help, because `invalidate` doesn't wait for the read. `get` after it can wait for one query, but its caller has to know the arguments. After `invalidateAll` only the router knows which entries are on screen.

**Workaround:** `paced` in `src/model/turn.ts`. It remembers in a sliding queue of one that something changed, waits for the loads of the keys in the store's `expirations` with `Loads.inFlight`, and only then invalidates. It takes `Loads` and `Store` from `@adeptus/core/advanced`, and finds a query's keys by its name in them. It also starts a load again that doesn't answer within 10 seconds, and gives each further try twice as long. Neither a query nor its endpoint has a time limit, so otherwise a request that hangs keeps the old data on screen until something else changes.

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

**What the app does instead:** each component gets the loaded log as a prop, and its `follows` asks the service for the state of that log, which makes it on the first call (`of` in `src/model/turn.ts`). It works in all three cases, but a function that should only pick refs also makes them, and every component has to pass the log along.

**Suggested change:** a `live: ({ data, params }) => Layer` that is built once the data is there, before the view is drawn, also at hydration. Or show this pattern in `live-events.md`: load what there is, then stream from its cursor.

## 18. A query made from one with `staleTime: 0` is loaded without end

**Expected:** `staleTime: 0` means that each visit loads the data again, also when the page's query reads it with `get`.

**What happened (0.7.1):** a query is only as fresh as what it reads, so the page's query is old as soon as it is made. After a link within the open page, the router loads both again and again, about every 100 ms, until the page is left. Nothing warns of it, and no guide says that a time passes on from the inner query.

**Reproduction:** seen in this app and its tests. The Adeptus intake thread reproduced it on `main` after 0.8.1: it needs `whenStale: "wait"` on the outer query and a second navigation on the same page.

```ts
const Log = Query.define("Log", { args: { id: Schema.String }, staleTime: 0, success: Schema.String, fetch: readLog })
const Opened = Query.define("Opened", {
  args: { id: Schema.String }, staleTime: "5 seconds", whenStale: "wait", success: Schema.String,
  fetch: (args) => Log.get(args),
})
// A page with Route.query(Opened, { id }): open it, wait a second, and follow a link that changes only its search.
```

**What the app does instead:** `Log` in `src/model/turn.ts` has one second. "loads a conversation only for a visit or a change" in `src/opened.test.ts` fails with 0.

**Suggested change:** don't load an entry on screen again only because it was old when it was made, or warn about it in development. The guides should say that a query is never fresher than what it reads.

**Fixed in 0.8.2** ([pull request 68](https://github.com/adeptus-org/adeptus/pull/68)). `Log` keeps its second, since with 0 each link within the page would read all of it again. Two loops like it remain, and a `staleTime` of a second avoids both:

- A page or query made from a query whose answer is `no-store`.
- Two parts of one screen, such as a page's query and one of its resources, that read the same query when it is never fresh (`staleTime: 0` or `no-cache`).

`Log` is neither: its answer can be stored, and only `Opened` reads it, once for each thread. With the IndexedDB cache one gap also remained in 0.8.2: after a reload that failed, later changes to the inner query didn't reach the page until it was opened again. Fixed in 0.8.3 ([pull request 70](https://github.com/adeptus-org/adeptus/pull/70)), not tried in this app.

## 19. A `Switch` can't send the form around it

Found with `@adeptus/ui` 0.7.1.

**Expected:** a switch that saves at once, as most do, is a submit button of a small form: it posts without JavaScript, and through the form's action with it. `Switch.Root` takes `type: "submit"` and the attributes of an intent, and the server's HTML has them.

**What happened:** nothing is posted once the page runs. The control's `press` always calls `preventDefault()` on the click and only asks for the other state through `onCheckedChange`. Its warning then says to update `checked`, not that the form wasn't sent.

```ts
ui.el("form", { method: "post" },
  toggle.render({ checked: saved }, () =>
    Switch.Root(ui, toggle, { attrs: { ...page.intent("save"), type: "submit" } }, Switch.Thumb(ui, toggle, {}))))
```

**Workaround:** `src/design/switch/switch.ts` is a `Button` with `role="switch"` and `aria-checked`, which the form's action keeps up to date.

**Suggested change:** a `Switch.Root` of type `submit` leaves the click alone, so that the browser sends the form, and shows what `checked` says. The skill should have an example of a switch that saves at once with a form action and `optimistic`.

**Fixed in 0.8.2** ([pull request 66](https://github.com/adeptus-org/adeptus/pull/66)), and `src/design/switch/switch.ts` uses it: click, Enter, Space and no JavaScript all send the form. One difference to know of: a `Switch.Root` of type `button` ignores Enter, while one of type `submit` takes it. The app's switch answers Enter in both.

## 20. `app.href` makes files import each other in a circle once a view has its own file

**What the agent did:** it split `src/app.ts`, 5,500 lines with every page and component, into a file for each part. Components deep in a page link to another page of the same kind, with `threadHref` from item 10: `app.href(threadPage, { id })`.

**What was expected:** a way to build a typed address that needs only what the address is made of.

**What happened:** `app.href` needs `app`, which needs every page, which needs every component. So the file of a component that links to a page imports the app, and the app imports it: almost every file is in one circle. That works only as long as nothing reads an import while the files load, and `App.layout` does, with `provides` and `actions`. Whether it fails depends on which file is loaded first, so a test that imports one component can fail while the app runs.

**Reproduction:**

```ts
// strip.ts
import { app, project } from "./app"
export class Strip extends Context.Service<Strip, string>()("demo/Strip") { static readonly layer = Layer.succeed(Strip, "") }
export const link = (id: string): string => app.href(project, { id })

// app.ts
import { Strip } from "./strip"
export const project = Page.define({ path: "/projects/:id", params: { id: Schema.String }, provides: Strip.layer, view: (_, ui) => ui.el("main", {}) })
export const app = App.define({ pages: [project] })
```

A test that imports only `strip.ts` fails with "Cannot read properties of undefined (reading 'layer')": `app.ts` runs first, before `Strip` is there. One that imports `app.ts` before it passes.

**How it was checked:** both tests were run with Vitest, on 0.7.1.

**Where:** `src/screens/parts/links.ts`, on `@adeptus/core` 0.7.1. It has the path, `params` and `search` of the page, which `Page.define` takes from there. The links come from a small `Route.tree` with the same fields. The fields of the layout have to be in it too, or the query is in another order. `links.test.ts` compares both with `app.href`.

**Suggested change:** let a page's address be defined by itself, such as `const project = Page.address({ path, params, search })`, which has an `href` and which `Page.define({ address: project, ... })` takes. Or let `Page.define` take its `view` later, in the file that puts the app together. The guides should also say how to split `src/app.ts`: all of them put every page in that one file.

## 21. A hot update of an app that uses `page.href` always loads the page again

**What the agent did:** it changed one word in a component while the dev server ran.

**What was expected:** the new pages replace the old ones in place, as the generated client says: "the router, its store, what is typed, the scroll stay".

**What happened:** the edit shows, but the document loads again. The console says "The app's new pages could not be drawn in place: the page loads again. RouteNotMounted: Route /t/:id is not in this app's tree: it has no address". It comes from `page.href(threadPage, { id })` in the view of the layout. The view of the new load names the page of the new load, and the error says that this one isn't in the tree. After it, `replace` can also reject with `AppDisposed`, which nothing catches.

**Reproduction:** in this app, `npm run fixture -- 5310 main branches`, open a thread, set `window.same = 1`, and change a word in `placeLine` in the copy that it makes. `window.same` is gone. It was the same while every page was in `src/app.ts` (`e159622`), so it doesn't come from having several files. It wasn't reproduced in an app of its own.

**Where:** no workaround. `page.href` in `src/screens/shell/shell.ts` and `src/screens/thread/thread.ts`, on `@adeptus/core` 0.7.1.

**Suggested change:** let a hot update find a route of the new load by its ID or path, or draw with the new tree.

## 22. A page whose read hung once can't be opened any more

**Fixed in 0.8.1.** Checked in this app on 0.8.3, in Chromium: with both reads of a thread held for 13 seconds, the next click read again and opened it. A second click within the first 10 seconds still reads nothing, on purpose.

**Expected:** a click on a link whose page is still loading, or was given up on, reads again once the server answers.

**What happened (0.7.1 and 0.8.0):** after a click on a thread whose read hangs, that thread doesn't open any more, also once the server is good again. Another click reads nothing and shows no error. Other threads open.

**Reproduction:** hold `/_data/thread` and `/_data/log` in a proxy, click a thread, let the proxy go on, and click the thread again.

**How it was checked:** by the QA thread, in this app on both versions and in a small app without this app's code. It sent that one to the Adeptus intake thread.

**Where:** every page that loads a query. No workaround. In the small app, a timeout in the query's fetch avoids it.

**Suggested change:** let a new navigation to the same page replace a read that has not answered for some time, or say in the guides that each fetch needs a time limit.

## 23. A component that follows a service describes its whole list again on every change

**What the agent did:** the list of a turn's steps is keyed rows in a component that follows the turn. Each new step changes one or two rows.

**What was expected:** a way to leave the other rows alone. `Describe.js` has one: a keyed element that is the very same node is described once, so an app could keep each row's node.

**What happened:** the page's work grew with the list. With a step every 40 ms, a tab was 43% busy at 125 steps and 100% at 480 (dev server, unfolded list). A CPU profile shows most of it in `placeChildren`, `described`, `patch` and `staying`. Keeping the nodes wouldn't help: `again`, which draws a component whose followed value changed, describes with `cache: Option.none()`. That part is read in the source of 0.8.0, not tried in an app of its own.

**Reproduction:** `npm run fixture -- 5310 many`, with a stand-in for the CLI that reports 800 tool calls, 40 ms apart. Unfold the steps and watch `TaskDuration`.

**In the app:** `StepList` in `src/screens/thread/trace.ts` draws no rows while the turn runs and its list is folded, which is how most people see it. That keeps the tab at about 30%, however long the list. For an unfolded list, see the fix below.

**Suggested change:** keep a cache for a component between its own redraws too, so that a keyed node that is the same is neither described nor patched again. Then say in the guides how to keep the rows of a long live list.

**Fixed in 0.8.2** ([pull request 65](https://github.com/adeptus-org/adeptus/pull/65)). `StepRow` is a keyed `Page.component` without `state`. In a production build, with a step every 40 ms, a tab with the list unfolded was 99% busy at 710 rows before and 55% now. A folded list still draws no rows.

## 24. An animation fills the recording of the DevTools panel, and its count stops at 5000

**Expected:** the 5000 events that the panel keeps are mostly those of the framework, and the number on its button says when there were more.

**What happened:** each change of an element's style counted as an event. Two gears that a script turned on each frame added about 120 a second, so 5000 was reached in about 40 seconds and pushed out the navigations and loads. The button then says exactly "5000" for good, which was taken for a real count.

**Reproduction:** a component with a `Page.ref` that sets `element.style.transform` in `requestAnimationFrame`, in a page with `adeptus({ devtools: true })`. Watch the number on the button.

**How it was checked:** in 10 seconds the number rose by 1208, while `get_trace` had no new event. With Reduce Motion, which stopped the gears, it rose by about 1 a second. The cause is likely the observer in `dist/Changes.js`, which watches all attributes. That part is read, not proven.

**Where:** no workaround, on `@adeptus/devtools` 0.8.2. The gears in `src/screens/parts/glyph.css` are turned by CSS now, which is better anyway.

**Suggested change:** join repeated changes of the same attribute of an element, or give changes of the page a limit of their own. Show "5000+" once older events are gone.

**Fixed in 0.8.3** ([pull request 71](https://github.com/adeptus-org/adeptus/pull/71)). In this app, two icons that a script turned for 10 seconds, over 601 frames, added 90 to the number instead of about 1200. Past 5000 the button should say "5000+", which was not tried here. `get_trace` never lost events to this, because it reads a list of its own.

## 25. `no-raw-control` asks for a `Collapsible` and a `Radio` that don't work without JavaScript

**Expected:** a control that the lint rule asks for does at least what the native one did. In the server's HTML, a `details` opens and a radio button can be chosen before the browser has loaded any JavaScript, or without it.

**What happened (0.8.3):** `adeptus-dom/no-raw-control` refuses `ui.el("details", …)` and `ui.el("input", { type: "radio" })` and names `Collapsible` and `Radio`. Neither works without JavaScript, and neither package guide says so:

- `Collapsible.Trigger` is a `<button type="button">`, and a closed `Collapsible.Panel` has `hidden`. Nothing opens it.
- `RadioGroup.Root` is a `<button type="button" role="radio">`. A click on a label around it goes to that button. The native radio button that `RadioGroup.Input` draws has `aria-hidden="true"` and `tabindex="-1"`, so the keyboard and a screen reader don't reach it.
- `Popover`, which suits a menu better than `Collapsible`, is no different: `Popover.Trigger` is a `<button type="button">`, and a closed `Popover.Content` has `hidden`, or isn't in the page at all without `keepMounted`.
- In WebKit with its default settings, Tab stops at a `summary` and passes over a `button`, so it no longer reached any fold or menu that had been a `details`. `src/design` gives the triggers of `Collapsible` and `Popover` a `tabindex` of 0, which brings them back.

**Reproduction:** draw a closed `Collapsible` and a `RadioGroup` as their examples do, and read the answer of `Testing.server(app).fetch("/")`:

```html
<div data-slot="collapsible" data-closed=""><button data-slot="collapsible-trigger" id="more-trigger" type="button" aria-expanded="false" data-closed="">Show</button><div data-slot="collapsible-panel" id="more-panel" hidden="" data-closed="">Hidden words</div></div>
<label><button data-slot="radio" role="radio" type="button" aria-checked="false" tabindex="-1" data-unchecked=""></button><input data-slot="radio-input" type="radio" name="plan" value="a" aria-hidden="true" tabindex="-1" style="…">a</label>
```

**Where:** `src/design/disclosure/disclosure.ts` is drawn with `Collapsible`, so its folds need JavaScript. Where scripting is off, its CSS shows all that is folded away. While the script is still on its way, or when it doesn't come, a closed fold can't be opened. `src/design/menu/menu.ts` is drawn with `Popover` and `RadioGroup`, so without JavaScript no menu opens and nothing else can be chosen. A form still sends the choices that it starts with, since the inputs of a closed menu are in the page. Where scripting is off, its CSS shows only those, and hides every button that would do nothing. That is the price of a lint without errors, which this app has now. `Dialog` and `Switch` have ways around it, a link and a submit button. These three have none.

**Suggested change:** let `Collapsible` draw a `details` with a `summary`, and `RadioGroup` native radio buttons that a label and the keyboard reach until the page is hydrated. `Popover` could send the browser's own `popover`, which a `popovertarget` on its trigger opens without a script. Until then, say in both guides which controls need JavaScript, and let the rule allow `details` and radio buttons, or take an option for it. The message also names "Radio", while the export of `@adeptus/ui/radio` is `RadioGroup`.

Items 26 to 30 come from turning on `adeptus-dom/no-imperative-dom` in this app, on 0.8.3. It had 125 findings.

## 26. `on` can't listen in the capture phase

**Expected:** the rule's advice, "use `on`", covers an element that hears what happens inside it.

**What happened (0.8.3):** `on` takes a handler for each event and no options, and listens in the bubble phase. Three things a parent needs don't reach it that way:

- `toggle` of a `details` and `scroll` of an element inside it don't bubble.
- A press has to be seen before the control's own handler, which can stop it or take the control off the page.
- A `wheel` or `touchmove` handler can't be marked as passive.

**Reproduction:** this never logs when the fold opens:

```ts
ui.el("section", { on: { toggle: () => console.log("folded") } },
  ui.el("details", {}, ui.el("summary", {}, "More"), "Hidden words"))
```

**Where:** `src/screens/place/back.ts` hears the scroll of the thread around a view. `src/screens/thread/focus.ts` hears a click before the control, which can take itself off the page, and `src/screens/parts/guard.ts` holds back a press on what only just appeared, before anything on the page hears it. `guard.ts` also hears `wheel` and `touchmove` as passive, since a phone's scrolling would wait for a listener that isn't.

**Suggested change:** let `on` take `{ handler, capture, passive }` beside a function, such as `on: { toggle: { capture: true, handler } }`.

## 27. Nothing takes the place of a listener on the window or the document

**Expected:** when the rule refuses a listener, the framework has another way to hear the event.

**What happened (0.8.3):** the rule flags `addEventListener` by the name of the event, whatever it is called on. It says to use `on`, but `on` belongs to an element that a view draws, and no view draws the window, the document or `visualViewport`. So these have no way that passes: a press outside a part that isn't a control of `@adeptus/ui`, a key for the whole page, `popstate`, `hashchange`, and the scroll of `visualViewport` that tells of a phone's keyboard.

The rule also goes by a literal name only. The same listener passes with its name in a variable, or as `Stream.fromEventListener`. This app has both from before, and didn't use either to quiet the rule.

**Reproduction:** `npm run lint` on this, in a `Page.ref`:

```ts
document.addEventListener("click", close, { signal })
```

**Where:** `noticeReturn` in `src/screens/place/back.ts`, `hashchange` in `src/screens/place/follow.ts`, `visualViewport` in `src/screens/shell/shell.ts`, the keys in `src/screens/dock/keys.ts` and `src/screens/voice/voice.ts`, what `guardOf` in `src/screens/parts/guard.ts` hears of the whole page, and `focusin` and `keyup` in `src/screens/thread/focus.ts`: the focus can go elsewhere after its control is gone, and then the pane hears nothing.

**Suggested change:** let a component say what it hears from outside, such as `Page.component({ window: { hashchange }, document: { keydown } }, …)`, ended with the component. Export the press outside that the controls of `@adeptus/ui` use. Tell a service whether a navigation came from Back or Forward. Until then, let the rule allow listeners on the window and the document that have the ref's `signal`.

## 28. Nothing holds many elements by name

**Expected:** a way to reach the elements that a view drew, once the rule refuses `querySelector`.

**What happened (0.8.3):** a `Page.ref` gets the one element it is on. To move the focus to the next tab, scroll to an answer or measure a list, an event of one element needs others. Each needs a ref that puts it into a registry, and takes it out again. This app wrote that registry once for a component and once more for the whole page.

It still can't hold what the app doesn't draw itself, such as the paragraphs of a Markdown answer. A reader's place in a conversation is told by those.

**Reproduction:** draw a list of links and give the focus to the next one when one is removed, without `querySelector`.

**Where:** `src/design/held.ts`, and `Landmarks` in `src/screens/parts/landmarks.ts` for the whole page. `blocksIn` in `src/screens/place/follow.ts` still searches.

**Suggested change:** a `Page.refs()` for a component's `state`: `refs.at(key)` goes on an element, and `refs.get(key)` and `refs.all()` read them in the order of the page. Let the rule allow a search inside a ref's own element that only measures, or say in the guide what to do about Markdown.

## 29. An app can't ask whether a dialog, menu or card is open

**Expected:** a key for the whole page, such as Escape to stop a turn, can tell whether a layer of `@adeptus/ui` will take it.

**What happened (0.8.3):** the controls close their top layer on Escape, so they know which is open. Nothing exported tells an app.

**Reproduction:** hear Escape on the document while a `Dialog` is open. The handler can only search the page for `[role='dialog']`.

**Where:** `nothingOpen` in `src/design/dialog/dialog.ts` searches the page for every kind of layer, and `covered` in `src/screens/parts/guard.ts` for dialogs. A popover has `role="dialog"` too, and leaves the page around it in sight. So `covered`, and `seen` in `src/screens/voice/voice.ts`, leave out this app's menus by their class.

**Suggested change:** export a service such as `Layers`, with the open layers and whether each covers the page, or only whether there are any.

## 30. An element takes one ref, and a behavior that needs a ref and handlers has no home

**Expected:** a behavior can be written once and put on any element, next to others.

**What happened (0.8.3):** two cases, both from replacing listeners with `on`:

- An element takes one `ref`. A second behavior on it needs one ref that does both.
- A ref that added its listeners was one value to put on an element. With `on`, it is a ref and several handlers that share state. That state has to be made in the `state` of a component, and each user puts both parts on the element. Where the element already has a handler for the same event, the user has to join them by hand.

Related: a component inside a form can't hear the form being sent, so the form has to be drawn by whoever keeps the draft.

**Reproduction:** move a `Page.ref` that adds `pointerdown`, `pointermove` and `pointerup` to `on`, and use it on two elements of different components.

**Where:** `held.ts` joins refs. `followFocus` and `keepFocus` in `src/screens/parts/focus.ts`, `showTab` in `src/screens/topbar/edges.ts` and `holdForDetails` in `src/screens/card/details.ts` are made in `state`. So are `answersOf` in `src/screens/parts/guard.ts`, `makeKeys` in `src/screens/dock/keys.ts` and `paneSection` in `src/screens/thread/focus.ts`, whose handlers do nothing until their ref tells them what to act on. `messageForm` in `src/screens/composer/keep-draft.ts` draws the form.

**Suggested change:** a `Page.behavior(options, (element, input) => ({ on, ref }))` with state of its own, and `use: [a(), b()]` on an element for several of them. `@adeptus/ui` already joins its own ref with the app's, in `partRef` of `dist/primitive.js`, so exporting that would help with refs.

## 31. The type of `routes` refuses a service that `appLayer` has, when a library needs it to build the handlers

**Expected:** `routes` can need, when they are registered, what `appLayer` provides. Or the guide says how to give it to them without building it twice.

**What the guide says:** `adeptus-fullstack/references/live-events.md` has a route read its services inside the handler, on purpose, and the type and its message say the same. For a handler that the app writes, that is right. It also says to supply what registration really needs with `Layer.provide`.

**What happened (0.8.3):** some libraries build the handlers themselves. `toHttpApi(...).layerFor(api)` of `@alchemy.run/domain` 2.0.0-beta.88 is a Layer that needs the domain when it is built, and the app has no handler to read it in. Two things then hide the way out:

- Only the type refuses it. `createServerEntry` builds the routes with `Layer.provideMerge(base)`, and `base` has `appLayer`. With a cast, the routes get the service at registration, built once.
- `Layer.provide(appLayer)` at the routes passes the type check. It builds nothing twice, because the entry builds both with one memo map, as long as it is the same Layer value. Neither the guide nor the message says so. It looks like a second database or a second owner of a file, so the agent avoided it.

**Reproduction:**

```ts
class Db extends Context.Service<Db, { readonly name: string }>()("Db") {}
export const appLayer = Layer.succeed(Db, { name: "one" })
// As a library does it.
const handlers = Layer.unwrap(Effect.map(Db, ({ name }) =>
  HttpRouter.add("GET", "/api/name", Effect.succeed(HttpServerResponse.text(name)))))

export const routes = handlers // Type error: 'Db' is not assignable to type 'RouteInput'. With a cast it answers "one".
export const routes = handlers.pipe(Layer.provide(appLayer)) // Works, with the same Db.
```

**Where:** `routes` in `src/app.server.ts` gives `personRoutes` the `appLayer` that way. Before, the app had a service for the finished handler only to avoid it, `PersonHttp` in `a7ad862`.

**Suggested change:** let `routes` need what `appLayer` provides, `HR extends RouteInput | A`. If the type stays strict on purpose, add to the guide and to the message that `Layer.provide(appLayer)` shares the services of the app, with a library's handlers as the example.

## 32. A document has no data when its layout and page read the same query and that is answered at once

**Expected:** a layout and its page can read the same query. It runs once for the document, its answer goes along with the HTML, and the browser keeps the page it was sent. The README says that routes which read the same query with the same arguments "share one entry".

**What happened (0.8.3):** they share it only while the read runs. `Cache.none`, the default on the server, keeps nothing. A read that ends without waiting is over before the second level asks, so the query runs again. The two answers are different objects, and `sharedReads` in `dist/server/document/RenderPayload.js` ships only what every reader got as the same object. The document then has `"entries":[]`. In the browser the first screen has nothing to draw, so the router takes the server's HTML away, draws the loading view, asks for the data once more, and draws the page. In this app the page was gone for 14 to 37 ms on nearly every load, and the query ran three times.

Nothing says so:

- `get_hydration_report` answers `adopted: true`, with `entries: 0`. It only means that the payload belongs to this session. `adeptus-verify/references/mcp.md` and the guide of the DevTools say that it shows whether the client adopted the server's HTML. Only `get_trace` tells: its first `dom-patch` has the `plan` "mount" and not "adopt".
- The dev server warns when it leaves a route's data to the browser for another reason, but not for this one.
- A query gets this fault by becoming faster. This app's waited for a file, until its answer came from memory. All of the tests passed, and an agent that tried every page as a user would saw nothing.

**Reproduction:** load `/` a few times, and look at `"entries"` in the source of the page:

```ts
class Names extends Query.Service<Names>()("mini/Names", { success: Schema.Array(Schema.String) }) {}
export const queries = [Query.endpoint(Names, { path: "/_data/names" })] as const
const query = () => Route.query(Names, {})
const home = Page.define({ path: "/", query, view: (page, ui) => ui.el("p", {}, page.data.join(", ")) })
const shell = App.layout({ path: "/", query, pages: [home], view: (page, ui) => ui.el("div", {}, String(page.data.length), ui.outlet()) })
export const app = App.define({ pages: [shell] })

// src/app.server.ts. With `Effect.yieldNow` before the answer, the document has it.
export const appLayer = Names.toLayer(() => Effect.sync(() => ["one", "two"]))
```

**Where:** no workaround was needed. `options` in `src/app.server.ts` has `cache: Cache.memory`, which is built anew for each request, so the second level finds the answer of the first. A test in `src/server.test.ts` reads what each page ships.

**Suggested change:** on the first screen, read each key once for all the levels of the branch, whatever the cache keeps, as `loadChain` already does after an action. Let the hydration report say whether the outlet kept the HTML. In development, warn when a document that was drawn has no data for one of its levels.

## 33. A new tag in the head stands in the page before it has its attributes

**Expected:** a page's `head` can name a font to preload without a word in the console.

**What happened (0.8.3):** `apply` in `dist/dom/outlet/HeadOwnership.js` puts a new tag into the page first, and then sets its attributes one by one. A `rel="preload"` so stands there without its `href`, and Chrome warns three times for each link: "`<link rel=preload>` has an invalid `href` value". The font is still loaded, once.

**Reproduction:** follow a link in Chrome to a page with this:

```ts
head: () => ({ links: [{ rel: "preload", as: "font", type: "font/woff2", crossorigin: "anonymous", href: "/font.woff2" }] }),
```

**Where:** no workaround. The only preload of this app is in the `head` of `src/screens/shell/shell.ts`. The server draws it, and the browser keeps those tags. It showed only while item 32 had them made anew.

**Suggested change:** set the attributes of a new tag before it goes into the page.

Items 34 to 37 come from drawing this app's folds with `Collapsible` instead of `details`, on 0.8.3 with `@ui-sdk/core` 0.1.0-beta.26. Each was reproduced in a small app of its own, in a production build. All but the last use this component:

```ts
const Fold = Page.component({ state: ({ id }: { readonly id: string }) => ({ open: false, fold: Collapsible.local({ id }) }) }, (_, __, ui) => {
  const { open, fold } = ui.state.value
  return fold.render({ open, onOpenChange: (next) => ui.state.update((s) => ({ ...s, open: next })) }, () =>
    Collapsible.Root(ui, fold, {}, Collapsible.Trigger(ui, fold, {}, "More"), Collapsible.Panel(ui, fold, { slotProps: { hiddenUntilFound: true } }, "Hidden words")))
})
```

## 34. A text that the browser found before the app started is folded away again

**Expected:** a link such as `/notes#:~:text=Hidden%20words` opens the fold that has these words, also when the browser finds them before the app has started. A `details` that it opened by then stays open.

**What happened (0.8.3):** the browser takes `hidden="until-found"` off the panel and scrolls to the words. Nothing hears its `beforematch` yet. Then the app takes over the page. Its first drawing has the fold closed, so `hidden` comes back, and the words are gone from under the reader. `preserveOpen` in `dist/renderer/template/TemplateDom.js` keeps what was opened before the app started, but only on a `details` and a `dialog`. It takes a script that comes later than the words, as on a long page. The app can't help it, since that drawing comes before any ref.

**Reproduction:** draw `Fold`, hold the script back for a second, and open the page with `#:~:text=Hidden%20words`. The panel is open until the script has run. With `ui.el("details", {}, ui.el("summary", {}, "More"), "Hidden words")` in its place it stays open.

**Where:** no workaround. It concerns every fold of `src/design/disclosure/disclosure.ts`.

**Suggested change:** when the first drawing has `hidden="until-found"` and the element in the page has no `hidden`, leave it so, and have the control open, as it does after a `beforematch`.

## 35. The first control in a page makes the browser lay out all of it again

**Expected:** a control that starts in a page from the server costs only what it changes.

**What happened (0.8.3):** the first part that can be hidden adds `<style id="ui-sdk-hidden">` with a rule in `@layer ui-sdk`. `appendStyle` in `dist/foundation/platform/style.js` of `@ui-sdk/core` puts it before everything else in the head. Chrome then lays out all of the page again, and gives "Fonts changed" as the reason for each text. When the browser is idle, `ui-sdk-popover-reset` goes in right after it, with the same effect. In a long conversation of this app that is twice 7,361 objects, and one took 11 ms by itself. The same rule at the end of the head cost nothing, and so did one without `@layer`. The rule is in `layer.css` too, which the guide has an app import first, so by then the page has it.

**Reproduction:** draw one `Fold` above 3,000 paragraphs, and record a load in the Performance panel. It has two layouts of all 6,010 objects. The second comes when the fold starts.

**Where:** the `head` in `src/screens/shell/shell.ts` draws a `meta` with the `id` of that style. The SDK puts its style in the place of what has the `id`, so it comes after the app's style sheets, and its next one after that. Neither has the page laid out again then.

**Suggested change:** put the style at the end of the head once the page has the layer `ui-sdk`, or let the server send it with the document.

## 36. No `Collapsible` sleeps, so many closed ones make a page slow to start

**Expected:** a closed fold costs little until somebody opens it. The SDK means it so: "Closed and uncontrolled, it waits for a press or a mounted panel."

**What happened (0.8.3):** `Collapsible.Panel` is in the page while it is closed too, with `hidden`. So there always is a mounted panel, and it wakes the control at once, also one without `open` and without `hiddenUntilFound`. Each closed fold then has 11 listeners and an observer of its own. A page with 320 of them and nothing else, the median of 20 loads:

| | Script | Memory | Listeners |
| --- | --- | --- | --- |
| `details` | 45 ms | 5 MB | 10 |
| `Collapsible` | 70 ms | 15 MB | 3,536 |

**Reproduction:** draw 320 `Fold`s, each with an `id` of its own, and compare with 320 `details` in the Performance monitor.

**Where:** no workaround. A conversation of this app with 120 turns has 320 folds. Drawn with `Collapsible`, its script takes 10 to 30 ms longer to start than with `details`, although the same change saved work elsewhere. With item 35 worked around, a load in a new window takes 2 to 5% more of the processor's time, 6 to 16 ms. `disclosure` draws its own root, since `Collapsible.Root` would only say again whether it is open.

**Suggested change:** let a closed panel sleep too. All it has to hear is `beforematch`, and one listener on the document can hear that for every panel of the page. Its size matters only once it opens.

## 37. The guides don't say what becomes of a first drawing that differs from the server's

**Expected:** to learn whether a view may draw what only the browser knows, such as what a reader had unfolded, when it takes over the server's page.

**What happened (0.8.3):** the README has a part about hydration, and wants a component's initializer "pure and deterministic". Neither it nor a skill says what comes of a difference. So the plan for these folds took it that the browser then throws the server's page away. Each fold got a ref that opened it after the first drawing, which made a page with 320 of them slower to start.

It isn't so. `patch` in `dist/renderer/template/TemplateDom.js` puts right what differs, such as a text, an attribute or one element more. Only an element of another kind is replaced. All others stay, the console says nothing, and `get_trace` has the `plan` "adopt".

**Reproduction:** the page shows "browser", in the `p` that the server sent:

```ts
view: (_, ui) => ui.el("p", {}, typeof document === "undefined" ? "server" : "browser")
```

**Where:** no workaround is needed. `turnFold` in `src/screens/place/folds.ts` counts on it: a fold that the reader had opened in this tab is open in the first drawing.

**Suggested change:** say in the part about hydration that the browser keeps the server's elements and puts right what differs. In development, name the first difference in the console, since most are mistakes.

Items 38 to 41 come from drawing this app's menus with `Popover` and `RadioGroup` instead of `details` and native radio buttons, on 0.8.3 with `@ui-sdk/core` 0.1.0-beta.26. The first three were reproduced in a small app of its own, in a production build.

## 38. A handler that prevents an event in its Effect comes too late for the control

**Expected:** a handler in the `attrs.on` of a part comes before the control's own, and keeps the event from it with `preventDefault()`. The SDK's guide has it so, under "Handle an Event First".

**What happened (0.8.3):** that holds for a plain function only. `mergeHandlers` in `dist/primitive.js` calls the app's handler, looks at `defaultPrevented`, calls the control's, and then returns what the app's gave. If that is an Effect, as in the examples of Adeptus, it runs only then, when the control has done its part. Neither the types nor the console say so, and the guide of `@adeptus/ui` doesn't speak of `preventDefault` at all. In this app, Enter on a choice in the message box sent the message.

**Reproduction:** go to "Free" with Tab and press Enter. The form is sent. With `keydown: (event) => event.preventDefault()` it isn't.

```ts
const Plan = Page.component({ state: () => ({ plan: RadioGroup.local({ id: "plan", name: "plan", defaultValue: "a" }) }) }, (_, __, ui) => {
  const { plan } = ui.state.value
  return plan.render({}, () => RadioGroup.Group(ui, plan, { attrs: { "aria-label": "Plan" } },
    RadioGroup.Root(ui, plan, { slotProps: { value: "a" }, attrs: { on: { keydown: (event) => Effect.sync(() => event.preventDefault()) } } }, "Free"),
    RadioGroup.Input(ui, plan, { slotProps: { value: "a" } })))
})
// In a page:
ui.el("form", { action: "/sent" }, Plan(ui, {}), ui.el("button", {}, "Send"))
```

**Where:** it takes no workaround, once one knows. `keydown` of a choice in `src/design/menu/menu.ts` is a plain function for this.

**Suggested change:** run the Effect before the control's handler, as far as it goes without waiting, and look at `defaultPrevented` after that. Otherwise say in the guide that a handler which prevents something has to be a plain function, and warn in development when an Effect prevents an event that the control has had already.

## 39. A popover hears Escape on its button only after everything around it

**Expected:** Escape closes the innermost thing that is open. What is around it can tell from `defaultPrevented` that the key was for that.

**What happened (0.8.3):** it does while the focus is in the content. While it is on the trigger, as with `initialFocus: "none"`, the popover hears the key on the document. By then every element around the trigger has heard it, with nothing prevented, and has done what Escape does there.

**Reproduction:** press "More", and then Escape. Both close. With the focus on "In it", only the popover does.

```ts
const Panel = Page.component({ state: () => ({ panel: true, open: false, more: Popover.local({ id: "more" }) }) }, (_, __, ui) => {
  const { panel, open, more } = ui.state.value
  return more.render({ open, onOpenChange: (open) => ui.state.update((s) => ({ ...s, open })) }, () =>
    ui.el("section", { on: { keydown: (event) => event.key === "Escape" && !event.defaultPrevented ? ui.state.update((s) => ({ ...s, panel: false })) : Effect.void } },
      panel ? "The panel is open" : "The panel is closed",
      Popover.Trigger(ui, more, {}, "More"),
      Popover.Content(ui, more, { slotProps: { initialFocus: "none" } }, ui.el("button", {}, "In it"))))
})
```

**Where:** `keydown` of the button in `src/design/menu/menu.ts` closes the menu and prevents the key. Without it, Escape on the button of a job's model closed the form around it, in `src/screens/crew/job-editor.ts`.

**Suggested change:** let the trigger of an open layer take Escape itself, as the content does.

## 40. A popover gives the focus to something that is out of sight in it

**Expected:** what gets the focus is in sight, as with the browser's own `focus()`.

**What happened (0.8.3):** `initialFocus` names what gets the focus when the popover opens. It gets it with `preventScroll: true`, so that the page doesn't jump. But a content that scrolls stays at its top as well, and the focus is somewhere below its edge.

**Reproduction:** press "Choose". "Item 25" has the focus, more than 800 pixels below the edge of the list, whether the mouse or a key opened it.

```ts
const List = Page.component({ state: () => ({ open: false, list: Popover.local({ id: "list" }) }) }, (_, __, ui) => {
  const { open, list } = ui.state.value
  return list.render({ open, onOpenChange: (open) => ui.state.update((s) => ({ ...s, open })) }, () => ui.el("div", {},
    Popover.Trigger(ui, list, {}, "Choose"),
    Popover.Content(ui, list, { slotProps: { initialFocus: "[aria-current]" }, attrs: { style: "height: 100px; overflow: auto" } },
      ...Array.from({ length: 30 }, (_, n) => ui.el("p", {}, ui.el("button", { ...(n === 25 && { "aria-current": "true" }) }, "Item " + n))))))
})
```

**Where:** `focusin` of the content in `src/design/menu/menu.ts` scrolls to what got the focus. On a low phone, the model that is chosen was out of sight without it.

**Suggested change:** once the focus is given, scroll the content, and nothing around it, until the focus is in sight.

## 41. A test can't press what a component draws

**Expected:** what a component does can be tested in process, as its page can with `Testing.router` and `Testing.server`.

**What happened (0.8.3):** `Testing` has nothing that presses a button or sends a key, and `adeptus-verify` goes to a browser for that. `describe` from `@adeptus/core/renderer/template` gives what is drawn, with its handlers and refs. But before a control of `@adeptus/ui` does anything, a test has to do what the renderer does, and no guide says what that is: describe the page over what was described before, so that the state stays, call `commit` of each ref after each drawing, run the ref on a stand-in for its element, and send the event from there outwards. With that, an open menu, its keys and what it saves can be tested in milliseconds.

**Reproduction:** test without a browser that `Fold`, from item 34, opens at a press.

**Where:** `acting` in `src/testing/drawn.fake.ts` does all of this for the tests of the menus and of the jobs. `src/testing/page.fake.ts` had a part of it before, for the pages of the app.

**Suggested change:** a `Testing.component(draw, { services })` that answers with what is drawn now and with a way to send it an event. A trigger and a radio button ask so little of their element that a stand-in for it is enough.

## What worked

- **The live-events guide changed the design for the better.** "Never start a job … on this GET", "start work in … a form action" and "keep prompts … out of URLs" led straight to the current shape: a form action starts the turn and redirects to `/turns/:id`, a server service owns the process, and the SSE `GET` only reads the turn's log and resumes after `Last-Event-ID`.
- **`routes` from `src/app.server.ts` removed the hand-written entry**, and the generated `ServerCheck` caught the missing-service case.
- **`createServerEntry` in tests** covered routes and actions together, as Adeptus's own `http-sse.test.ts` does.
- `Page.component` with `follows`, `RouterStatus.form(contract)` with `Form.field`, and the `@adeptus/ui` controls behaved as documented.

## Process notes on the agent's side

- **It first skipped `adeptus-core/SKILL.md`** and loaded the focused skills directly. The focused skills now open by pointing at the core skill's section 4, which covers this.
- **It called a performance concern the reason without measuring it.** A line in the interactions skill such as "measure with DevTools `get_trace` before moving work out of views" would set the expectation.
