# Adeptus Code roadmap

## Vision

Adeptus Code is a local coding workspace. Start with Claude, ask GPT to review the work in the same conversation, or open a second conversation alongside it. Each thread keeps its history when you change models, move it to another panel or restart the server. Use the official agents with your own plans and review changes before committing.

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
- **Side by side.** A thread opens a second one beside it at `?with=`; both stream live and each takes its own follow-ups, Stop and steps. The server runs two turns at once, one per thread, and turns away a second follow-up to a thread that is busy.

## Backlog, ranked

1. **Finish the agent inbox.** Manual forwarding and live pickup passed QA. A busy recipient currently holds the tool call open until the CLI times out. Accept messages immediately, batch them for the next turn and preserve the three-hop limit. Test simultaneous sends, a recipient busy for over a minute, cancellation and deletion. Keep permission checks in the server: a message starts work and cannot count as a read-only lookup.
2. **Separate threads from provider sessions.** Keep the existing event log as the record of each thread. Read old logs as Claude sessions. Record each turn's provider, requested and actual model, session and history position. Keep older logs on disk when they drop out of the recent list.
3. **Make history portable.** Project visible prompts, replies and relevant tool outcomes into `effect/ai` `Prompt` parts. Resume each provider with only the intervening context it missed. Treat imported results as context, never executable calls. Exclude private reasoning and credentials. Test cold starts, interruption and repeated switches without duplicating turns.
4. **Recover the workspace.** Keep `/t/:id?with=:other` canonical. Key panel state and drafts by thread ID. Restore both on reload, swap and Back, and offer the last pair from home. An explicit deep link wins. A missing sibling must leave the other pane usable. Check independent streams and cleanup on mobile and desktop.
5. **Add Codex alongside Claude Code.** Adapt Codex app-server events to the same turn stream. Let each composer select a signed-in agent and model. Test stop, resume, missing login and usage limits. Never silently switch to API billing.
6. **Switch providers per turn.** Ask Claude, review with GPT, then resume Claude in the same thread. Verify context after restart. Run a mixed pair concurrently, exchange messages both ways and verify that stopping one leaves the other live.
7. **Evaluate an Effect-native agent.** Separately test `Chat.streamText` with bounded steps, typed tools, approvals, interruption and persisted history. Try the official ChatGPT plan authorization flow only with consent. Verify streaming and a tool round against the plan's request restrictions before offering it. Keep Claude subscription access inside Claude Code. Record the go/no-go decision rather than shipping an unverified provider.

Claude Code and Codex each own their tool loop. Share Effect `Toolkit` handlers through MCP with them and directly with a native `Chat`. `needsApproval` pauses native generation but does not enforce policy on direct MCP calls. Keep the server responsible for authorization and delivery. Do not run a second model loop around a CLI.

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
- [x] Two threads run side by side on one screen, both live at once, addressed by the URL, each taking its own follow-up, Stop and step inspector.
- [ ] The two threads send each other messages, by the user's hand and by the agents' own tool.

- [ ] Older bookmarks still load after more than 50 conversations. Existing Claude threads resume without migration by hand.
- [ ] A split link restores both conversations and their independent drafts, including after pane reversal. Home can reopen the last pair.
- [ ] Both official agents stream, stop and resume on the user's own plan. Sign-in and limit failures leave the thread intact.
- [ ] Claude → GPT → Claude preserves visible context exactly once across restarts. A mixed pair can work and message concurrently without granting extra permissions.
- [ ] The native Effect AI experiment has a documented decision with tested capabilities and remaining restrictions.

The first seven items passed QA on 2026-12-19. Each new item goes through typecheck, tests, self-review and QA before the next one. Report framework gaps to Adeptus intake with a minimal reproduction.
