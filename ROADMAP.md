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

1. **Side-by-side threads.** A thread page opens a second thread beside it, at `/t/:id?with=<other>`, from an "Open beside" link on each sidebar row. Both panes stream their turns live at the same time, and each has its own header, trace, step inspector, follow-up composer and Stop, so you can talk to both conversations at once. The server runs two turns at once, one per thread. The second pane closes (drop `?with`) or becomes the main thread (go to `/t/<other>`). On phones the two panes become tabs. The server draws both panes, so the pair works without JavaScript. *Adeptus: two live streams owned by one page, page services with one instance per pane, components that follow a stream picked by their props, a streamed resource for the second thread, form actions for a thread other than the page's own, pending and refusal states kept per pane.*
2. **Threads message each other.** Each pane can send a message to the thread beside it, which arrives there as a follow-up, in both directions. You can forward a reply with "Send to the thread beside", and the agents can do it themselves through a tool the server gives the Claude CLI, so one conversation can hand work to the other and hear back. *Adeptus: one action that changes the other pane's live state, both streams reacting to one write, and server services shared by the CLI's tool and the page.*

### Is Adeptus ready for this?

Mostly, with one structural limit. What fits as it is: live state in `SubscriptionRef` services that a page `provides`, `follows` that receives the component's props (so a pane can follow the stream its props pick), search params for the second thread, and one page scope that closes both streams on leave. The limits: a layout has one outlet and there are no parallel routes, so the split is one page drawing two panes rather than two routed pages. Page services are per page, not per component, so the turn state becomes a two-instance service keyed by pane. And a page's actions take the page's params, so the second pane's forms post to the other thread's URL. None of this needs a framework change; if one turns out to, Felipe decides.

Known issue, low priority: when the server process is killed with SIGKILL, the `claude -p` it started keeps running until its turn ends, though the thread already shows as stopped. SIGTERM and SIGINT stop it.

Known issue, low priority: a second tab left open on a thread deleted elsewhere keeps showing it with no notice. A follow-up there is refused with "This thread is not on the server any more."

Known issue, low priority: without JavaScript, a thread's latest turn shows as "Starting…" with Stop and no reply, because the server draws the turn before its log streams. A no-JS user doesn't see the answer to a follow-up, in either pane of a split. Fixing it means drawing the turn from its log on the server.

Known issue, low priority: without JavaScript, a split page on a screen 1180 px or narrower can't reach the Changes panel, whose drawer needs JavaScript. On wider screens the panel stays beside the two threads.

Later, not needed for "Done when": filtering the sidebar by text (`?q=`), and keyboard shortcuts for New thread and switching threads.

## Done when

The app is in good shape, and exercises Adeptus well, when each of these has passed QA at desktop and phone widths, with `npm run typecheck` and `npm test` green:

- [x] Threads survive a server restart, with their full history and correct state.
- [x] Each turn runs in the mode and model chosen in the composer, and shows them.
- [x] The Changes panel updates live while a turn edits files.
- [x] Changes can be committed from the panel, with validation and error states.
- [x] A trace step opens in an inspector addressed by the URL, and Back closes it.
- [x] Threads can be renamed (optimistically) and deleted.
- [ ] Two threads run side by side on one screen, both live at once, addressed by the URL, each taking its own follow-up, Stop and step inspector.
- [ ] The two threads send each other messages, by the user's hand and by the agents' own tool.

The first six items passed QA on 2026-12-19. The last two are the split view.
