# Adeptus Code roadmap

## Vision

Adeptus Code is a local web app for working with Claude Code in a repository, in the spirit of T3 Code: start a thread, watch the agent think and call tools live, follow up, review what it changed, and commit. It runs on your machine against your signed-in Claude subscription, and works from a phone on the same network.

It also exists to prove that Adeptus holds up in a real product. Each feature below is chosen because a coding-agent UI needs it and because it pushes on a different part of the framework: server services, form actions, live updates, search params, optimistic changes and navigation.

## What works today

- **Threads.** The home page starts a thread with a prompt (a form action that redirects to `/t/:id`, with or without JavaScript).
- **Live turns.** A thread page streams the turn over server-sent events: the reply as Markdown, and a trace of every tool call on the turn's clock. Reloading or coming back replays it; a dropped connection resumes after the last event.
- **Follow-ups and stop.** A thread continues the same Claude session; a running turn can be stopped.
- **Sidebar.** The thread list updates live from a server feed when any turn starts or ends.
- **Commit.** The Changes panel's footer commits every change with a message, refuses while a turn runs, and shows git's own reason when it says no.
- **Changes panel.** The working tree's diff against HEAD, untracked files included. It updates live as files change, whether Claude, you or a commit changed them.
- **Phones.** The sidebar and Changes panel move into drawers on narrow screens.
- **Mode and model.** The composer picks Plan or Build and the model for each turn; each turn shows its mode, and a follow-up starts from the thread's last choice.
- **Threads survive a restart.** Each thread's log is kept in `.adeptus-code/threads/`; a turn the server was running when it stopped shows as stopped.

- **Step inspector.** A trace step opens its full input and result in a drawer addressed by `?step=`; Back closes it.
- **Rename and delete.** The thread header renames a thread at once (kept over a restart) and deletes it, stopping a running turn, with or without JavaScript.

## Backlog, ranked

Empty: every item has shipped and passed QA.

Known issue, low priority: when the server process is killed with SIGKILL, the `claude -p` it started keeps running until its turn ends, though the thread already shows as stopped. SIGTERM and SIGINT stop it.

Known issue, low priority: a second tab left open on a thread deleted elsewhere keeps showing it with no notice. A follow-up there is refused with "This thread is not on the server any more."

Known issue, low priority: without JavaScript, a finished thread's header still shows Stop and its trace says "Starting…", because the server draws the turn before its log streams.

Later, not needed for "Done when": filtering the sidebar by text (`?q=`), and keyboard shortcuts for New thread and switching threads.

## Done when

The app is in good shape, and exercises Adeptus well, when each of these has passed QA at desktop and phone widths, with `npm run typecheck` and `npm test` green:

- [x] Threads survive a server restart, with their full history and correct state.
- [x] Each turn runs in the mode and model chosen in the composer, and shows them.
- [x] The Changes panel updates live while a turn edits files.
- [x] Changes can be committed from the panel, with validation and error states.
- [x] A trace step opens in an inspector addressed by the URL, and Back closes it.
- [x] Threads can be renamed (optimistically) and deleted.

**Status: done.** Every item above passed QA on 2026-12-19, at desktop and phone widths, with typecheck and tests green.
