# Agent guide

This is an Adeptus `app` project: a full-stack TypeScript framework on Effect and Vite. Do not translate React or Next.js patterns.

Resolve each package path below from the app directory. If dependencies are hoisted, use the nearest ancestor node_modules containing that package. For example, run `node -p "require.resolve('@adeptus/core/package.json')"` to find the core package root.

Before writing code, read `node_modules/@adeptus/core/AGENTS.md`. It matches the installed version. `node_modules/@adeptus/ui/AGENTS.md` and `node_modules/@adeptus/devtools/AGENTS.md` cover the UI controls and DevTools. For Effect itself, read `node_modules/effect/AGENTS.md`.

## Skills

For a website brief, begin with the core skill. Use the project’s existing setup and branding. Read other skills as needed.

- `node_modules/@adeptus/core/skills/adeptus-core/SKILL.md`: pages, routes, links, data loading, navigation policy and components.
- For focused tasks, use `adeptus-routing`, `adeptus-data` or `adeptus-interactions` under `node_modules/@adeptus/core/skills/`.
- `node_modules/@adeptus/core/skills/adeptus-fullstack/SKILL.md`: server rendering, server services, form actions and queries.
- `node_modules/@adeptus/core/skills/adeptus-verify/SKILL.md`: tests and the DevTools MCP.
- `node_modules/@adeptus/ui/skills/adeptus-ui/SKILL.md`: `@adeptus/ui` controls.

The project prepare script links the installed skills into `.agents/skills/` and `.claude/skills/`. If install scripts were disabled, run `npx adeptus init` from the project root.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the Vite dev server |
| `npm run typecheck` | Generate the server imports with `adeptus sync`, then run `tsc --noEmit` |
| `npm test` | Run the Vitest tests in `src/**/*.test.ts` |
| `npm run build` | Build for production |
| `npm run preview` | Serve the production build |
| `npm start` | Run the built Node.js server |

Run `npm run typecheck` and `npm test` after every change.

## Files

- `src/app.ts`: the pages. `App.define` and `Page.define` from `@adeptus/core/web` declare URLs, data and views.
- `src/style.css`: global styles, included automatically.
- `src/app.test.ts`: a navigation test with `Testing.router` from `@adeptus/core/testing`. Add tests next to it.
- `src/server.test.ts`: the document the server answers, in process, with `Testing.server`.
- `src/app.server.ts`: server-only `appLayer`, built once for the server, and `services`, a Layer or a function from `Request` to a Layer built for each request.
- `src/**/*.actions.server.ts`: form action handlers, discovered by the Vite plugin.

## Inspect the running app

`npm run dev` serves the DevTools MCP endpoint at `http://localhost:5173/__adeptus/mcp`, registered as `adeptus` in `.mcp.json`. Update the port there if Vite prints another one. Open the app in a browser tab, call `list_tabs`, then `get_snapshot`, `navigate` and `get_trace`. Follow `node_modules/@adeptus/core/skills/adeptus-verify/references/mcp.md`.
