# Adeptus skills: where an agent went wrong

An agent (Claude Opus 5.5 in Amp) is building this app on Adeptus, linked to a local checkout of the framework (`npm run link:adeptus`). This file records where the skills and packages led it wrong, so they can be fixed in the Adeptus repository. Each open item says what the agent read, what went wrong, and a suggested change.

Adeptus `main` (through `ffa6b818`) addresses every finding from the first two rounds, and this app no longer carries a workaround for any of them. Three findings are open.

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
| `ui.outlet()` draws a wrapper the guides never mention | Open, item 2 |
| A live feed can't refresh a query without reaching for router internals | Open, item 3 |

## 1. Developing against a linked checkout needs three Vite settings

**What the agent did:** to iterate on Adeptus and this app together, it replaced `node_modules/@adeptus/{core,ui,devtools}` with symlinks to `../adeptus/packages/*`.

**What was wrong:** Node, Vite and TypeScript follow a symlink to its real path. The Adeptus runtime then resolved `effect` from `../adeptus/node_modules`, so server rendering loaded two copies of `effect` next to each other. Making it work took three settings in `vite.config.ts`, applied only while the packages are linked:

- `resolve.preserveSymlinks: true`, so imports resolve from the link path and the app's own `effect` and `@ui-sdk/core`;
- `ssr.noExternal: [/^@adeptus\//]`, because otherwise Vite hands the packages to Node during server rendering, and Node follows the link;
- `optimizeDeps.force: true`, because the plugin always pre-bundles `@adeptus/core`, so a rebuilt `dist` doesn't show up until Vite's cache is cleared.

`tsconfig.json` also needs `preserveSymlinks: true`. Separately, the app loads the packages' built `dist`, so a source change in Adeptus shows up only after `npm run build:framework`.

**Suggested change:** have the `adeptus()` plugin detect linked `@adeptus/*` packages and apply those settings itself, or ship an `adeptus link <path>` command that links the packages and writes them. A sentence in the contributing docs about rebuilding `dist` would cover the rest.

## 2. `ui.outlet()` draws a wrapper the guides never mention

**What went wrong:** the thread screen is a full-height grid of sidebar, page and panel, with the page drawn by `ui.outlet()`. The page's root didn't fill its column, because `ui.outlet()` draws the page inside a `<div data-router-outlet>`, and that `div` is the grid item. Finding it took measuring the DOM in a browser.

**Suggested change:** one sentence where the core skill introduces `App.layout`: "`ui.outlet()` renders the active page inside `<div data-router-outlet>`; style it when the layout uses grid or flex."

## 3. A live feed can't refresh a query without reaching for router internals

**What the agent did:** the sidebar's thread list is a layout query (`Workspace`). When a turn ends in the browser, the page's `Turn` service should mark that query stale so the sidebar shows "done". `Workspace.invalidate({})` needs `Cache | Loads`.

**What went wrong:**

- A `Page.ref`, which starts the feed, can't use those services. The client check reports "The browser has no layer for these services".
- A page's `provides` layer can. The agent captured them there with `Effect.context<Effect.Services<ReturnType<typeof Workspace.invalidate>>>()`, because `Cache` and `Loads` are exported only from `@adeptus/core/advanced`, which is for adapter authors.
- Taking them at layer build broke the service's unit test, which builds the layer without a router. The agent split out a `makeTurn(onEnd)` constructor to keep the test simple.

**Suggested change:** add "refresh a query when the feed reports a change" to `live-events.md`, showing which context can call `invalidate`. Better, give page services a public handle for this, for example an `Invalidate` service from `@adeptus/core/web` that a service can depend on and a test can provide.

## What worked

- **The live-events guide changed the design for the better.** "Never start a job … on this GET", "start work in … a form action" and "keep prompts … out of URLs" led straight to the current shape: a form action starts the turn and redirects to `/turns/:id`, a server service owns the process, and the SSE `GET` only reads the turn's log and resumes after `Last-Event-ID`.
- **`routes` from `src/app.server.ts` removed the hand-written entry**, and the generated `ServerCheck` caught the missing-service case.
- **`createServerEntry` in tests** covered routes and actions together, as Adeptus's own `http-sse.test.ts` does.
- `Page.component` with `follows`, `RouterStatus.form(contract)` with `Form.field`, and the `@adeptus/ui` controls behaved as documented.

## Process notes on the agent's side

- **It first skipped `adeptus-core/SKILL.md`** and loaded the focused skills directly. The focused skills now open by pointing at the core skill's section 4, which covers this.
- **It called a performance concern the reason without measuring it.** A line in the interactions skill such as "measure with DevTools `get_trace` before moving work out of views" would set the expectation.
