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

## Adeptus framework bugs

When you hit a bug or missing capability in the Adeptus framework, do not stop to ask the owner. Add a minimal workaround so you can keep going, with a comment that starts with `ADEPTUS-WORKAROUND:` and a short description of the problem, such as `// ADEPTUS-WORKAROUND: Link drops search params on redirect`.

This app exists to try out Adeptus in a real product, so every workaround is a possible improvement to the framework. In the same commit, add it to `docs/adeptus-feedback/README.md` as an open item: what you expected, what happened, a minimal reproduction, the Adeptus version, where the workaround is, and the change to Adeptus you suggest. Add an item too when the framework made you write the same code again and again, or when its guides led you wrong, even without a workaround. First check that the fault isn't in this app.

Then report it with send_thread_message to the Adeptus intake thread, https://ampcode.com/threads/T-01a28e6a-7769-73b4-9a5f-c02ba11c33d6. Include what you expected, what happened, a minimal reproduction, the Adeptus version (`node -p "require('@adeptus/core/package.json').version"`), and your own thread URL.

It is an Amp thread: from a thread in Adeptus Code you can't reach it, so the feedback file is the report. Name the new items in your reply.

When the intake thread reports that a fix has landed, update Adeptus, remove the matching `ADEPTUS-WORKAROUND` (find them with `rg ADEPTUS-WORKAROUND`), mark its item in the feedback file as fixed, and run `npm run typecheck`, `npm run lint` and `npm test`.

## Visual QA

After a change that users can see, such as a page, layout, style, or copy change, message the QA thread, https://ampcode.com/threads/T-01a28ee4-e080-7640-9a89-42ba8c28ed2b, with send_thread_message. Say what changed, which URLs show it, and your own thread URL. That thread checks it in a browser, fixes visual problems, and writes the prompts that keep the design in sync: the Claude Design canvas, https://claude.ai/artifact/HQ7rrpJRLxiw3x7JGGR21a, with a copy in `design/redesign`. It is an Amp thread: from a thread in Adeptus Code you can't reach it, so skip this and say in your reply what is visible.

## Leading work in Adeptus Code

These rules are for a thread of this app that a person started and that gives work to other threads with `create_thread`. Felipe has agreed to them, so don't ask him again for what they allow.

- Decide yourself what to build next from `ROADMAP.md`, how to split it, and what goes back to a builder.
- Don't push `main` by yourself. Felipe pushes it, or asks you to. Then use a plain `git push origin main`, once `npm run typecheck` and `npm test` pass on it.
- Ask Felipe first about: deleting data or branches you didn't make, anything that costs money, passwords and accounts, and changes to the Adeptus framework itself.
- Deploying, publishing, a force-push and deleting a remote branch need his approval too. For a plain `git push --force`, `git push --delete`, `npm run deploy`, `cf deploy`, `wrangler deploy` or `npm publish`, run the command by itself: the server holds it back and puts it in his inbox, so don't ask separately. The server knows commands only by name. For any other way to deploy or publish, such as a script whose name doesn't say so, ask him with `ask_user` first. Either way, don't try another route: finish what doesn't depend on it and end your turn.
- Stop and ask him when QA fails the same change three times.
- Ask him with the `ask_user` tool, with the answer you recommend. It reaches his inbox. Keep going with work that doesn't depend on it.
- A thread that another thread created never pushes. It commits, and the server merges its work.
- In a conversation with a branch of its own (see below), you don't merge into `main`, commit there or change the main folder either. Commit on your branch. Once your crew is done, the server checks the whole, and Felipe merges it.

### A branch for each conversation

`ADEPTUS_CODE_BRANCHES=1`, off by default, gives each new conversation a worktree and a branch, named after its first message. `design/no-sidebar/BRANCHES.md` is the plan. What a conversation is gets decided at its first message and stays so: older ones go on in the main folder, and their builders merge into `main`. Your instructions at the start of a turn say which kind yours is, and they win over this file.

- **All helpers** work in the conversation's one worktree, on its branch. Builders, testers and reviewers take turns there, in the order of the plan's steps, so a commander creates them all at once and the server starts each. Helpers in Plan mode don't wait. In the main folder, older conversations go on with a worktree for each builder.
- **A builder's turn** is over once its work is committed and passes the type check and the tests. If not, it gets it back, at most three times. After that the line waits, until its commander tells it what to do or takes its work out with `set_aside`.
- **A test** comes once all the builders are done, and a review, if the Reviewer is on, before the merge. The server tells the commander when to start each, unless it did so already, and keeps the pass or fail that such a helper gives with its `verdict` tool. A builder's step counts as done, and the conversation is ready to merge, only after the pass. Turning the job off in Crew lifts that. After three fails in a row Felipe is asked.
- **The commander** commits or undoes its own edits before it creates a helper, and changes no files while one works there.
- **When the crew is done**, the server brings `main` into the branch and runs all checks there. If that fails, it tells the commander, at most three times, and then waits for Felipe.
- **Try it** with `npm run fixture -- <free port> empty branches`, never with this repository's own threads.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev -- --port 5176 --strictPort` | Start the Vite dev server with DevTools and the MCP endpoint |
| `npm run typecheck` | Generate the server imports with `adeptus sync`, then run `tsc --noEmit` |
| `npm run lint` | Check the practices of Effect, Adeptus and `@adeptus/ui` in `src`, as `vite.config.ts` turns them on, and the usual mistakes everywhere |
| `npm test` | Run the Vitest tests in `src/**/*.test.ts` |
| `npm run build` | Build for production |
| `npm run preview` | Serve the production build |
| `npm start` | Run the built Node.js server |
| `npm run stable` | Build the last commit and serve it on port 5180, with its own threads. Only a person runs this: it replaces the copy that agents may be running in. In `.adeptus-code/stable` it deletes only its own older builds (`scripts/leftovers.ts`) |

Run `npm run typecheck`, `npm run lint` and `npm test` after every change. Lint has to end without an error. A message names what to write instead. Don't turn a rule off, neither in `vite.config.ts` nor with a comment: ask Felipe first. One thing is still open there: `adeptus-dom/no-imperative-dom` is an error, but only warns in the eight files that `vite.config.ts` names, because Adeptus has no way yet for what they do (items 26 to 30 in `docs/adeptus-feedback/README.md`). Take a file off that list once it has no finding left, and add no other. Don't quiet a rule by writing the same thing so that it isn't seen, such as an event's name in a variable.

Effect's rules come from `@effect/tsgo`, and are named `effecttsgo/…`. All that Effect has on by default are errors in `src`, with its tests. `src/server` and `src/domain` have six more, which keep promises, `async` functions and the system's clock out of what isn't a test. The page of a rule is in `node_modules/@effect/tsgo/docs/rules/`. Lint runs `vp` through `effect-tsgo`, which brings an Oxlint with these rules. Never run `effect-tsgo patch`: it changes `node_modules`, which worktrees share. Each version of `@effect/tsgo` fits only some versions of TypeScript and of the Oxlint and tsrs in `vite-plus`, as its README lists, so update them together. The modules of Effect that have no stable version yet and that this app uses are listed in `tsconfig.json`. When lint names another, look for a stable one first, and else add that module there, never all of `effect`.

Run `npm test`, `git add` and `git commit` as commands of their own: chained to others, they can be refused.

## Files

Adeptus looks for these at the root of `src`, so they stay there:

- `src/app.ts`: puts the app together, and nothing else: `app` from the shell, the `queries` that the browser may read, and `client`, the services that the whole app shares in the browser. The server needs its own of each in `src/app.server.ts`.
- `src/style.css`: only the list of the style sheets, included automatically. Their order decides which of two rules wins.
- `src/app.server.ts`: server-only `appLayer`, built once for the server, and `services`, a Layer or a function from `Request` to a Layer built for each request.

Everything else has a folder:

- `src/design/`: the design system, the parts that every screen is built from. See below.
- `src/screens/`: what only the pages draw or use, a folder for each screen or large part. See below.
- `src/model/`: types and logic that the pages and the server share, such as `threads.ts`, `turn.ts` with the events of a turn, `prompt.ts` and `crew.ts`. It imports nothing from the other folders.
- `src/domain/`: the model of the app's data in `@alchemy.run/domain`: aggregates with their commands and events, views, policies, and the `Domain.Api` that publishes them. Each file is named by its kind, such as `Crew.aggregate.ts`. It imports only `@alchemy.run/domain`, `effect` and `src/model`. Only `src/server` and tests import it: never `src/model`, and never anything that the browser loads. `src/domain/imports.test.ts` checks both.
  - It decides one thing so far: the jobs of a crew. `Crew/` has a file for each block, `AdeptusCode.model.ts` puts them together, and `PersonApi.api.ts` says what a person reaches. Everything else about a conversation is still in its thread's log.
  - The rules themselves stay in `src/model/crew.ts`, which the pages use too. `decide` calls them, and gives each refusal a rejection of its own with the words that the page shows.
  - An event is kept for good, with what its schema had then. Only add optional fields, and never take a model out of `Model` in `src/model/threads.ts`. When the `evolve` of a view changes, raise its version: nothing warns of that.
- `src/server/`: what runs only on the server. Adeptus refuses to load anything in it in the browser. Keep the `.server.ts` suffix too: `src/design/design.test.ts` goes by it.
  - `refused.server.ts`: `Refused`, the error of whatever the server refuses, with the words for the person or the agent as its `message`. Never fail with a bare string: that has no stack, so a test or a log can't say where it came from. The rejections of the domain have a `message` too. The error becomes text only where it leaves the server: `says` in `turn.actions.server.ts` for the forms, `asking` in `messages.server.ts` for the agents' tools, and `guardRoute` there for the check before a command. Code that acts on one refusal and not on another needs a class of its own, such as `NoText` in `voice/`, which has a status.
  - `agents/`: running Claude Code and Codex, their accounts, instructions and browser, and the guard over their commands.
  - `git/`: git, the worktrees and the state of the working tree.
  - `turns/`: the turns and their history, the reads behind the pages, messages between threads, and the form actions in `turn.actions.server.ts`. Adeptus finds `*.actions.server.ts` anywhere in `src`.
    - `turns.server.ts`: the `Turns` service. `makeTurns` is one closure that owns the threads, their locks and what runs. Only what needs those goes in there.
    - `log/`: what a thread's log says, in functions that read its entries and nothing else, a file for each subject: `log` for the basics, `asks`, `times`, `work` with the merges, `stops`, `resumes` after a restart or a plan that ran out, `state`, and `crew` with the verdicts.
    - `run.server.ts`: the type of a thread that the server has in memory. `notes.server.ts`: what the server writes to the agents.
    - `routes.server.ts`: the event streams at `/api/events` and `/api/turns/:id/events`, and `sameApp`, which keeps other sites out.
    - `crews.server.ts`: runs the domain for `Turns`. `CrewPost` brings its news there, since the two can't know each other. It also keeps `crew.json`.
    - `person.server.ts`: the client of `PersonApi` for the forms and pages, and the same as plain HTTP under `/api/person`, with its document at `/api/person/openapi.json`. A request needs the header `sec-fetch-site: same-origin`.
    - A crew has two places. The domain decides. The `crew` entries in the log, and `crew.json` for the usual one, are copies: the turns go by them, an older version of the app reads them, and a domain that lost its file gets its crews back from them. Each copy that the domain decided says `decided`. An older version leaves that out, so a newest copy without it is newer than the domain, which takes it over in `settleCrew` and `takeUsual`. One with it that differs is only late. Write them only with `copyCrew` and `writeUsual`, and at the start of a conversation.
    - Import from the file that defines a name. `log/` imports nothing from the rest of `turns/`.
  - `domain/`: the host of the model in `src/domain`. It runs it in this process and keeps it in one SQLite file, `domain.db`, beside the threads folder. It knows no word of the model.
    - `host.server.ts`: `layerDomainHost(file)`, which stands where Alchemy's guides have `Domain.InMemory` or a cloud. The objects in memory, their calls and their one timer. With `replace`, a file that is broken is put aside under another name, for a domain that has copies.
    - `storage.server.ts`: an object's storage and its transactions. `store.server.ts`: the file, its lock and its alarms, and `domainFile` for its place.
    - `savings.fake.ts`: a small model for the tests. `other.fake.ts`: another process with it, to kill.
    - Before you change `src/domain` or this folder, read `node_modules/@alchemy.run/domain/skills/alchemy-domain/SKILL.md`. Its parts about a monorepo, deploying and foldkit don't apply here. Never run `alchemy deploy`, `alchemy dev` or a sign-in.
    - `alchemy` and `@alchemy.run/domain` stay at the same exact version. The host builds on parts of them that can change in any release, so run its tests after an update.
  - `voice/`: writing down a recording.
- `src/testing/`: the stand-ins that tests share, `*.fake.ts`. In `page.fake.ts`, `run` puts what a drawn element hears and its ref on a stand-in, and `hold` only the ref, so that the page finds the stand-in. In `drawn.fake.ts`, `acting` draws a part on a page of its own and sends it presses and keys, which the controls of `@adeptus/ui` hear too.

A test goes beside what it tests. Those that open pages of the whole app are at the root of `src`:

- `src/app.test.ts`: a navigation test with `Testing.router` from `@adeptus/core/testing`. Add tests next to it.
- `src/server.test.ts`: the document the server answers, in process, with `Testing.server`.

Import a file by its relative path. Only `src/design` has an index file, and there are no path aliases.

### The screens

The main file of a folder has its name, such as `inbox/inbox.ts`. Its CSS and its tests are beside it.

| Folder in `src/screens/` | What it has |
| --- | --- |
| `shell/` | The layout around every page, with `narrow.css` and `phone.css` for all of the screens |
| `sidebar/`, `card/` | The list of threads, and a thread's card and its sheet of details |
| `topbar/`, `sides/` | The bar of tabs, and the styles of the layout without a sidebar |
| `thread/` | The page of a thread: its head, messages, replies, trace and history, and the thread beside it |
| `composer/`, `dock/`, `voice/` | The message box, with its models and drafts. What stands around it or takes its place. The recording |
| `crew/`, `pulse/` | The crew of a conversation: now, history and jobs. The strip of bars of what a helper did |
| `changes/` | The Changes panel, its files, diffs, merge and commit |
| `new-thread/`, `inbox/`, `connect/`, `main/` | A page each |
| `palette/`, `place/` | The search. Where a reader left a conversation, and what they unfolded in it |
| `parts/` | Small things that several screens use, a file for each: the form actions, links, words, times, icons of agents, focus, and the guard against a press on what only just appeared |

- **A new page** gets a folder with its `Page.define`, and its place in `pages` in `shell/shell.ts`. If it has actions, bind them in `src/server/turns/turn.actions.server.ts`.
- **A new part** goes into the folder of the screen that draws it. Once a second screen needs it, it moves to `parts/`, in a file named after what it does, or to `src/design` if it knows nothing about threads.
- **Imports go one way:** `parts/`, then the parts of a screen, its page, `shell/`, and `src/app.ts`. Nothing in `src/screens` imports `src/app.ts`, except tests. For a link to a thread use `threadHref` in `parts/links.ts`, not `app.href`, which needs the whole app.
- **The focus and other parts of the page:** don't search for them. A part that takes the focus from elsewhere is a landmark, by a name in `parts/landmarks.ts`. `LinkAway` is a link that gives its focus to one, and `writeIn` goes to a pane's text field. `followFocus` and `keepFocus` in `parts/focus.ts` are made in a component's `state` and keep the focus when what has it goes away. After a press in a menu that is the menu's button, not what was pressed. A form with a draft is drawn with `messageForm` in `composer/keep-draft.ts`, a thread that is read live with `paneSection` in `thread/focus.ts`, and what scrolls its turns with `conversation` in `place/follow.ts`. What folds away in a turn is drawn with `turnFold` in `place/folds.ts`, which keeps it as the reader left it. A list of answers makes `answersOf` in `parts/guard.ts` in its `state` and marks each button with its `answering`, so that the guard knows where it stands. The dock's keys find its field, its Stop and its command in the `parts` of `makeKeys` in `dock/keys.ts`.
- **No state in a module**: every visitor of the server would share it. What one component needs is its `state`. What several share is a service, in the file that writes it: given with the `provides` of the page or of `shell/shell.ts`, such as `WayBack` in `place/back.ts`, or with `client` in `src/app.ts` when a query reads it too, such as `Held` in `src/model/turn.ts`. What the whole server shares is in a service that a Layer builds once, such as `Git` in `src/server/git/git.server.ts`, or in the closure that owns it. A few files still have a `Map`, `WeakMap` or `WeakSet` in the module, which lint doesn't see. Don't add another.
- **A new style sheet** needs a line in `src/style.css`, before the ones for narrow windows and phones.
- `src/screens/screens.test.ts` fails when files import each other in a circle, and when a style sheet isn't listed.

### The design system

A new screen uses what `src/design` has before it writes its own. Import it only from `src/design`, its one entry. Each component has a folder of its own with its code and its CSS, such as `button/button.ts` and `button/button.css`. A new one needs a line in `index.ts` and in `index.css`, where the order counts. What isn't a component stays directly in `src/design`.

| Part | What it has |
| --- | --- |
| `tokens.css`, `base.css` | Every color, radius, shadow and font. The page's defaults and the focus ring |
| `icons.ts` | `icon`, by name. Add a new icon here |
| `held.ts` | `held`, made in a component's `state`: holds elements by name with a ref, to focus, scroll or measure them later. Use it instead of `querySelector` |
| `keyed.ts` | Gives a control its `id` as its key. Only for the library itself |
| `button/` | `Button`, `buttonLink`, `IconButton`, `iconLink`, `split`, the key hints, and `Press` for a button that a screen draws itself |
| `field/` | `TextField` with a label and an error, and `TextInput` for one line without an error |
| `switch/` | `Switch`: on or off at once. It sends the form around it, so it works without JavaScript |
| `menu/` | `choices`, a menu to choose from, and `actions`, one of links and buttons. `choiceGroup` is one thing to choose, in such a menu or in the page, with all of its choices, also under several titles (`menuGroup`). All of them need JavaScript, but a form sends what is chosen without it too, also in a closed menu |
| `dialog/`, `drawer/`, `float/` | `Dialog`, `ConfirmDialog` and `dialogForm`. `Drawer`, also as a phone's sheet. `Tooltip` and `HoverCard` |
| `panel/` | `toolbar`, `panelHead`, `tabs` for views that each have a URL, and `spacer` |
| `disclosure/` | `disclosure`: content that folds away below a line. It needs JavaScript to open, and a page without it shows all of the content |
| `tile/` | `tile`, the colored square of a state, and `notMerged` |
| `text/` | `notice` for what became of an action, `codeBlock`, and `unseen` for a screen reader |

- The library knows nothing about threads, turns, crews or agents. It gets its data and labels as arguments and imports only packages. A part made for one feature stays beside its screen and is built from the library.
- What a second place needs moves into the library. Don't add a variant that nothing uses.
- The place of a part, and the room around it, are the screen's: give it a `class`, or select it by where it stands.
- `src/design/design.test.ts` fails when a color is written outside `tokens.css`, when the library imports from the app, and when a screen imports a control of `@adeptus/ui` that the library already wraps.

## Inspect the running app

Check every change that users can see, and every change to loaders, queries, navigation or streams, against the running app with the Adeptus DevTools. Use them before screenshots or ad hoc scripts. Read `node_modules/@adeptus/devtools/AGENTS.md` and `node_modules/@adeptus/core/skills/adeptus-verify/references/mcp.md` for the full tool list.

- **Dev server:** run it on port 5176: `npm run dev -- --port 5176 --strictPort`. `vite.config.ts` keeps `adeptus({ devtools: true })`. Vite prints `➜ MCP: http://localhost:5176/__adeptus/mcp`, which is registered as `adeptus` in `.mcp.json`. If Vite prints another port, update `.mcp.json`.
- **In a worktree** (a folder under `.adeptus-code/worktrees/`, where conversations with a branch and the builders of older ones work): port 5176 belongs to the main checkout and doesn't show your edits. Run your own server on the port that your instructions name, or else on a free one, such as `npm run dev -- --port 5300 --strictPort`. In a conversation with a branch, the DevTools are already set to that port: call them with the `devtools` tool of `adeptus-code`, also after a restart of the server. On any other port, call its `/__adeptus/mcp` yourself. Don't change `.mcp.json`. Run it with your shell tool's own background option or session, never with `nohup` or `&`, which leave it running after your turn. Start it as a command by itself, with nothing before it, after it or piped: in any other form Codex keeps it in its sandbox, where it crashes with `EMFILE` when a page loads. Stop your server before your turn ends, or the turn stays open for four more minutes.
- **Panel:** the inspector panel loads in any browser tab of the dev server on `localhost`. On a LAN address over plain http (a phone through `HARNESS_HOSTS`), the app still works, but the inspector stays off, because it needs a secure context.
- **Browser:** building turns in Adeptus Code have `browser_*` tools, for a headless Chrome of their own. Take a screenshot at phone and desktop width and read the image before you call visible work done.
- **MCP client:** the endpoint answers only loopback requests whose `Origin` is the dev server, such as `http://localhost:5176`. If your session has neither the `adeptus` tools nor `devtools`, call it over JSON-RPC: `initialize` first, then send its `mcp-session-id` header with every `tools/call`.
- **Loop:**
  1. Open the page in a browser tab on `localhost`, then call `list_tabs`.
  2. After a hard reload, call `get_hydration_report` and expect `adopted: true` with 1 or more `entries`. With 0, the browser threw the server's page away and drew it again, whatever `adopted` says (item 32 in `docs/adeptus-feedback/README.md`).
  3. Call `navigate` with `{ "href": "/t/<id>" }`. The argument is `href`, not `path`. Then call `wait_for_idle`.
  4. Read `get_console` for errors, `get_trace` with `view: "summary"`, then `get_bottleneck`.
  5. `invalidate` with `keys` reloads a query on screen, such as `harness/Workspace`.
  6. After any `set_chaos_rule`, call `clear_chaos_rules`, then `release_all_held`.
- **`get_dom` lists hidden elements too.** Its outline includes elements under `display: none`, such as the narrow-screen top bar at desktop width. Confirm what is on screen with a screenshot at the width you care about.
- **Threads are kept on disk** in `.adeptus-code/threads/`, one `<id>.jsonl` log each. Editing a file that the server loads, such as a screen, `src/app.ts` or any server file, restarts the server's services: a running turn ends as stopped, and every thread is still listed.
