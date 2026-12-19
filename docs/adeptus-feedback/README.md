# Adeptus skills: where an agent went wrong

An agent (Claude Opus 5.5 in Amp) is building this app on Adeptus, linked to a local checkout of the framework (`npm run link:adeptus`). This file records where the skills and packages led it wrong, so they can be fixed in the Adeptus repository. Each open item says what the agent read, what went wrong, and a suggested change.

Adeptus `main` (through `ffa6b818`) addresses every finding from the first two rounds, and this app no longer carries a workaround for any of them. Two findings are open.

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

## What worked

- **The live-events guide changed the design for the better.** "Never start a job … on this GET", "start work in … a form action" and "keep prompts … out of URLs" led straight to the current shape: a form action starts the turn and redirects to `/turns/:id`, a server service owns the process, and the SSE `GET` only reads the turn's log and resumes after `Last-Event-ID`.
- **`routes` from `src/app.server.ts` removed the hand-written entry**, and the generated `ServerCheck` caught the missing-service case.
- **`createServerEntry` in tests** covered routes and actions together, as Adeptus's own `http-sse.test.ts` does.
- `Page.component` with `follows`, `RouterStatus.form(contract)` with `Form.field`, and the `@adeptus/ui` controls behaved as documented.

## Process notes on the agent's side

- **It first skipped `adeptus-core/SKILL.md`** and loaded the focused skills directly. The focused skills now open by pointing at the core skill's section 4, which covers this.
- **It called a performance concern the reason without measuring it.** A line in the interactions skill such as "measure with DevTools `get_trace` before moving work out of views" would set the expectation.
