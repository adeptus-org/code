# Adeptus Code roadmap

## Vision

Adeptus Code is a local web app for working with Claude Code in a repository, in the spirit of T3 Code: start a thread, watch the agent think and call tools live, follow up, review what it changed, and commit. It runs on your machine against your signed-in Claude subscription, and works from a phone on the same network.

It also exists to prove that Adeptus holds up in a real product. Each feature below is chosen because a coding-agent UI needs it and because it pushes on a different part of the framework: server services, form actions, live updates, search params, optimistic changes and navigation.

## What works today

- **Threads.** The home page starts a thread with a prompt (a form action that redirects to `/t/:id`, with or without JavaScript).
- **Live turns.** A thread page streams the turn over server-sent events: the reply as Markdown, and a trace of every tool call on the turn's clock. Reloading or coming back replays it; a dropped connection resumes after the last event.
- **Follow-ups and stop.** A thread continues the same Claude session; a running turn can be stopped.
- **Sidebar.** The thread list updates live from a server feed when any turn starts or ends.
- **Changes panel.** The working tree's diff against HEAD, untracked files included.
- **Phones.** The sidebar and Changes panel move into drawers on narrow screens.

What's missing: threads live only in memory and vanish on every restart, turns always run read-only in plan mode, the Changes panel goes stale while the agent works, and there is no way to commit, inspect a tool call, or tidy the thread list.

## Backlog, ranked

1. **Threads survive a restart.** Write each thread's log to disk under `.adeptus-code/threads/` and load it when the server starts. A turn that was running when the server stopped shows as stopped. Without this, history is useless and every code edit wipes the app. *Adeptus: a server service in `appLayer` that owns files for the server's lifetime.*
2. **Mode and model in the composer.** Replace the static chips with real controls: Plan (read-only) or Build (may edit files), and a model choice (default, Opus, Sonnet, Haiku). The choice posts with the prompt, each turn shows the mode and model it ran with, and a follow-up defaults to the thread's last choice. *Adeptus: typed form inputs with literal unions, `@adeptus/ui` controls inside a form, validation.*
3. **Live Changes panel.** The panel refreshes on its own when an edit tool finishes and when a turn ends, so you watch the diff grow as Claude works. *Adeptus: a live server feed invalidating a layout resource, without reloading the page.*
4. **Commit from the Changes panel.** A commit message field and Commit button under the diff. It refuses an empty message or a clean tree with a clear error, shows a pending state, and refreshes the panel and branch when done. *Adeptus: form actions on a layout-level control, typed refusals, invalidation after a write.*
5. **Step inspector.** Clicking a trace step opens its full input and result. The open step lives in the URL (`/t/:id?step=<id>`), so it can be shared, and Back closes it. *Adeptus: search schemas, typed links, history and focus.*
6. **Rename and delete threads.** From the thread header: rename shows the new title at once (optimistic) and keeps it on the server; delete removes the thread and, when it was the open one, moves to New thread. *Adeptus: optimistic actions, redirects after a write, error rollback.*

Known issue, low priority: when the server process is killed with SIGKILL, the `claude -p` it started keeps running until its turn ends, though the thread already shows as stopped. SIGTERM and SIGINT stop it.

Later, not needed for "Done when": filtering the sidebar by text (`?q=`), and keyboard shortcuts for New thread and switching threads.

## Done when

The app is in good shape, and exercises Adeptus well, when each of these has passed QA at desktop and phone widths, with `npm run typecheck` and `npm test` green:

- [ ] Threads survive a server restart, with their full history and correct state.
- [ ] Each turn runs in the mode and model chosen in the composer, and shows them.
- [ ] The Changes panel updates live while a turn edits files.
- [ ] Changes can be committed from the panel, with validation and error states.
- [ ] A trace step opens in an inspector addressed by the URL, and Back closes it.
- [ ] Threads can be renamed (optimistically) and deleted.
