# Adeptus Code roadmap

## Vision

Adeptus Code is a local coding workspace. Start with Claude, ask GPT to review the work in the same conversation, or open a second conversation alongside it. Each thread keeps its history when you change models, move it to another panel or restart the server. Use the official agents with your own plans and review changes before committing.

It also exists to prove that Adeptus holds up in a real product. Each feature below is chosen because a coding-agent UI needs it and because it pushes on a different part of the framework: server services, form actions, live updates, search params, optimistic changes and navigation.

## Next milestone: build Adeptus Code with Adeptus Code

Felipe builds this app in Amp today. This milestone is the smallest version that lets him move that work here. He gives one goal to a commander thread. It creates a worker thread for each job, reacts when each one finishes, and asks him only for decisions that are his.

### Build in this order

1. **Child threads (done).** A Build agent can create a thread with a brief, a title and a model. The child nests under its parent in the sidebar and keeps running when nobody has it open. When its turn ends, its result returns to the parent once and wakes it, also after a restart. A message from the parent is another job, and neither jobs nor results spend a message hop. A child can't create threads. A parent can give any number of jobs, and they all run at once. Stop on the parent stops its children, also while it only waits for them.
2. **A stable copy to work in (done).** `npm run stable` builds the last commit and serves it on port 5180 against this repository, with its own threads folder. Editing `src/`, building or restarting the dev server never ends its turns. Running the command again replaces it, and waiting threads resume at once. A version that fails to build or start leaves the running copy alone, and agents inside the copy can't replace it.
3. **Access without a person to ask (done).** New threads start in Build: the agent's own automatic review decides what runs, so checks, commits, a dev server and ordinary commands need nobody. Full access skips the review, and Plan only reads. A helper never gets more access than the thread that asked. `AGENTS.md` says what the commander decides alone, including pushing to main once checks and QA pass.
4. **A worktree for each builder (done).** Builders work in parallel without touching the same files. Changes shows the selected thread's worktree. Finished work merges back only after its checks pass.
5. **Connect a plan from the app (done).** "Connect Claude" and "Connect ChatGPT" on `/connect` start each official sign-in and show its state, so nobody has to open either tool. Nobody has finished a real sign-in through the page yet.
6. **A browser and a dev server for each builder (done).** Every turn that builds has a headless Chrome of its own and keeps its screenshots outside the repository. A builder runs the dev server from its worktree on its own port and sees its edits live. Still to do: show those screenshots in the thread, and stop servers an agent started with `nohup` or `&`, which outlive the turn.
7. **An inbox (done).** `/inbox` lists what needs Felipe: questions agents asked with their `ask_user` tool, and threads that failed. Each has a recommended answer to send with one tap, and a box for his own. A helper can't ask him a question; it goes to the thread that gave it the job.
8. **Standing orders.** Code enforces what the commander may do alone; the agent only proposes the next step. Done so far: Claude and Codex ask the server before each shell command, in every mode. It holds back force-pushes, deleting remote branches, deploys and publishing, and puts the exact command in the inbox. "Yes, run it once" lets that thread run that command one time. A helper's request goes to Felipe too, and the result still returns to its lead. Each thread has one request at a time; a second one is refused until he answers the first. This stops an agent acting on its own judgement, not one trying to get around it: a script that deploys under a harmless name isn't recognised. Still to do: the other rules in `AGENTS.md`, such as pushing main only after checks and QA pass.
9. **Steering.** A message to a busy thread waits until its turn ends. It should reach the running turn, with "Send when it finishes" as the other choice, and a commander should be able to steer its helpers. Stop still wins over older messages.
10. **A time limit on browser calls.** A page that freezes holds a turn for ever. The agent should be told that the page froze instead.
11. **One branch per conversation (the server's part is done, and off).** With `ADEPTUS_CODE_BRANCHES=1`, a new conversation works in its own worktree and branch, its builders merge into that, and the server checks the whole once the crew is done. A person's merge puts it on `main` as one commit. Threads from before keep working as they did. Still to do: the screens with Merge and "Put away", and a run with the real Claude Code and Codex before it is on by default.

Build all of this on Adeptus and Effect. T3 Code is a reference for how such a product behaves; none of its code is used here.

### Done when

- [x] From one message, a commander creates a builder and a QA thread, receives both results, sends a failed check back to the same builder, and reports the outcome. Nobody relays a message.
- [ ] Children finish with no browser open. A restart loses no result that was waiting to be delivered and repeats no finished work.
- [ ] Two builders edit the same file in separate worktrees, and both changes land or the conflict is reported.
- [ ] The stable copy keeps its turns running while the dev server restarts and a new version is built.
- [ ] The commander fixes these open bugs, passes QA and pushes, without a message from Felipe: a failed Stop shows nothing; a stale "already running" refusal stays in the second tab; the layout error screen is unstyled; "Could not load this thread. Try again." has no button and doesn't recover by itself.
- [ ] What a test of 56 agents at once found on 2026-12-23 is fixed. The first two come from `recent` in `src/turns.server.ts`: the server looks only at the newest 50 threads, helpers included. After a restart, an older commander isn't told that its helpers stopped until someone writes to it. Running threads that are older are missing from the sidebar and ⌘K. After a restart, a stopped helper shows the wrong working time. Helpers of a big crew are created one after another, at 1 to 3 seconds each.
- [ ] Felipe completes one real feature here without opening Amp.

## After that: delegate across projects

Start a project from a brief, give it a team of persistent threads, and follow one request across repositories until the original project verifies the result. A project owns its repository and threads. A delegation is a specific assignment between threads, with its own status and a way back. Opening two panes is optional.

### The first workflow to prove

Use Adeptus Code itself to coordinate work between this repository and the Adeptus framework repository. When the Adeptus Code builder finds a framework bug, it sends a reproduction to the framework's intake thread. That thread starts work in the Adeptus checkout, investigates, and asks its own QA thread to verify a fix.

QA sends evidence back to intake, which returns the verified revision and upgrade instructions to Adeptus Code. The builder updates the dependency and reruns the original reproduction before closing the issue. While waiting for the fix, the builder can keep working with a tracked workaround.

### Build in this order

1. **Create or open a project.** New Project creates a fresh directory and initializes Git without overwriting files. Open Project registers an existing repository. A brief starts the first build in that directory. Support a repository without a first commit. Keep existing `/t/:id` links and logs working. Scope Claude, Codex, file search, Changes, commits, watchers and caches to the owning project. Show the target repository before a write, including in split view.
2. **Give each project standing roles.** Offer Builder, QA (functional checks), Chaos QA (failures and recovery in an isolated copy), and Manual QA (browser and visual review, with a person asked when needed). Create only the roles the user enables. Each keeps its own history, model and permissions. Creating a role costs no turn. Allow delegation to a new one-off helper or an existing role, even outside the 50 recent threads.
3. **Link projects explicitly.** A project owner chooses a destination thread such as `Adeptus / Framework intake`. Agents can discover and address only allowed destinations. Send a focused request with provenance, reproduction, expected result and selected evidence. Never inherit another project's session, credentials or write access. Opening a project or a split view grants no messaging rights.
4. **Track the work to completion.** Persist each assignment and its parent, sender, destination and outcome before dispatch. An idle recipient starts automatically; a busy one queues. Waiting releases the agent slot. A result returns once to the requester without spending another delegation hop. Bound new work by depth and total turns, reject cycles, and let the user stop a chain. Recover queued work on restart and surface interrupted runs for review rather than silently rerunning writes.
5. **Show who is waiting on whom.** Use the sidebar and thread timeline to show queued, running, waiting, needs you, completed, failed and cancelled work. Open either end beside the other, including across projects. Link to the evidence and revision from the original request. A failed check returns to the owner with a reason; it cannot silently mark upstream work complete.

### Done when

- [ ] From an empty directory, create a project, run its first build and commit, then reopen it after restart. Existing projects, logs and bookmarks are unchanged.
- [ ] Run two repositories side by side with identically named files. Each agent, diff, file picker and commit targets only the intended repository. An unlinked project cannot be addressed.
- [ ] Delegate functional, chaos and manual checks independently. Each role resumes its own history, and repeated requests do not create duplicate workers. Chaos tests cannot interrupt the active workspace.
- [ ] Complete Adeptus Code → Adeptus intake → framework QA → Adeptus intake → Adeptus Code, including a failing check, a fix, and a successful retest in this app. Verify that no one has to relay a message manually.
- [ ] Exercise a busy recipient, duplicated delivery, restart, cancellation, permission refusal and a cycle. No lost queued requests, duplicate results, runaway turns or automatic replay of interrupted writes.

## What works today

- **Threads.** The home page starts a thread with a prompt (a form action that redirects to `/t/:id`, with or without JavaScript).
- **Live turns.** A thread page streams the turn over server-sent events: the reply as Markdown, and a trace of every tool call on the turn's clock. Reloading or coming back replays it; a dropped connection resumes after the last event.
- **Follow-ups and stop.** Claude Code and Codex resume their own sessions. QA verified both signed-in plans, live replies, cancellation, and recovery from sign-in and usage errors without API fallback.
- **Sidebar.** The thread list updates live from a server feed when any turn starts or ends.
- **Commit.** The form below the uncommitted files of the main checkout commits all of them with a message, whoever made them, refuses while a turn runs, and shows git's own reason when it says no.
- **Changes panel.** Changes belong to helpers. A helper shows its worktree's diff while it works or is held back, and after that what it merged. A commander lists its helpers that changed files, each with its state and count, and opens the changes of each. The uncommitted files of the main checkout, untracked files included, are one folded line below them, labelled with the branch and as shared by all threads there; a thread without helpers shows them open. They count on no thread's button. It updates live. What a merge from before 2026-12-23 changed comes from git's reflog, so it can be lost once git forgets it, and the panel then says so. Still open: a commander's file counts can be too high for some seconds when helpers merge close together.
- **Branch and checkout.** Below the title of every thread stand its branch and whether that is the main checkout or its own worktree, in both layouts and on phones. It follows a `git switch` and shows a detached HEAD. The full path is in the tooltip.
- **Reading place.** Coming back to a conversation shows it where the reader left it, whichever way they come and also after a reload, for as long as the browser tab is open. The page's own pane and the one beside each keep their own place. One left at its end still follows new text. Everything that was unfolded, in any turn, is unfolded again. A page opens only once the whole conversation is loaded, also the one beside, so it is at its place from the first moment; until then the page before stays and the link that was followed is dimmed. If it can't be loaded, the page before stays and the link turns red; an address opened by itself shows a page with a link to try again. Small faults for later: a running thread that is opened again within a second of its last load can add up to a second of new text just after it opens; while helpers work, the open conversations are loaded again at each change of a thread, about 0.6 MB for a pair of 80 and 200 turns; there is no time limit, so a server that never answers leaves the link dimmed; Back to an earlier `#turn-N` of the same conversation doesn't go to that turn; a reload on a slow machine whose app takes more than 1 s to start shows the conversation's start before its place; in a running thread, unfolded steps that still fit on the screen scroll away as new text arrives; when following has stopped, nothing says that there is newer text below.
- **Plans.** New thread asks only for a plan that isn't connected, by name. The server keeps the last answer of both agents and asks again after a minute, so the page never waits for them. An agent that doesn't answer isn't taken for signed out: a turn asks twice, then says so and doesn't start. Still open: a Claude turn that ends unexpectedly shows the last line of stderr, such as an "unrecognized_model" warning, as if it were the reason. Small: `/connect` can say "Connected" after a turn has failed because the plan isn't connected, when the program then stops answering, since a failed turn doesn't update the remembered state; with a silent program, a link to `/connect` stays on the old page for up to 15 s with no sign of loading.
- **Redesign.** `design/redesign/SPEC.md` is built: the grouped sidebar, one dock for messages, questions, approvals and merges, and the crew view. `design/redesign/PLAN.md` lists where the app differs from the boards and why. Still open: in Safari's engine, closing a thread's Details on a phone sends focus to the page instead of back to the title.
- **Design system.** Buttons, fields, menus, dialogs, drawers, tabs, messages and the other shared parts live in `src/design`, and every screen is built from them. AGENTS.md lists what is there. QA passed it on 2026-12-23. Older faults it found, still open: a rename in another tab replaces the name being typed; a turn that starts in another tab closes an open mode menu and takes the focus from Send.
- **Crew view.** Now shows each step of the commander's plan with its helper, goals, health and pulse, a bar for every action that says what it was. History replaced the crew map. Only the commander takes instructions; a person can stop one helper or the whole crew. Both QA threads passed it on 2026-12-23.
- **Time and tokens of a crew.** Each helper in the crew shows how long it worked and the tokens it used, and the top of the crew their sum. A running helper counts on by itself. Its card also says how many tokens came from the cache. QA passed it on 2026-12-23, with real Claude and Codex turns. A connection that dies silently is noticed after about 36 seconds, or as soon as the page shows again. Still open: after a crash a running turn's time ends at its last log entry; a restart can show a running turn as failed ("claude exited with code null") instead of stopped, in 6 of 36 tries; opening a helper at `localhost` without the sidebar leads to `127.0.0.1`; four tabs with running turns can block each other, cause not confirmed.
- **Crew rules.** A one-line request is enough. A commander does questions and small changes itself, gives larger ones to builders, and has a separate helper test them after the merge. Nothing that a tester does is merged, and what it finds goes back to the builder. Claude and GPT both follow this. Functional QA passed it on 2026-12-23. Still open: a GPT commander can wait for its helpers inside its turn instead of ending it, so it hears nothing meanwhile; a builder that renames its branch and leaves uncommitted changes is held back once more than it needs to be.
- **Layout without a sidebar, part 1.** "Hide the sidebar" in ⌘K puts the commander on the left and its crew, a helper or the changes on the right; "Show the sidebar" goes back. At the top each conversation has a tab with its own state, oldest first, and that is the only list of them; `design/redesign/PLAN.md` 117 to 126 and 130 to 135 has the rules. The sidebar stays the default. `design/no-sidebar/BRIEF.md` has the brief; its part 2, several projects, isn't started. The open tab and the page are one surface with one line around both, from `design/no-sidebar/TABS.md`. QA passed all of it on 2026-12-23, in Chromium, WebKit and Firefox, but not in Safari itself or on a touch screen. Small faults for later: in WebKit and Firefox the open tab can move up to 2.5px while the page loads; a removed chip returns after a reload when nothing is written; deleting a helper leads to New thread; the changes button comes early in the Tab order; only in development, the console warns about a preload with an invalid address in this layout, and about hover cards that were "asked to close".
- **One branch per conversation.** Off by default: `ADEPTUS_CODE_BRANCHES=1 npm run stable` turns it on for new conversations. Each gets a worktree and a branch, its builders merge into that branch, and the person merges the whole into main, from Changes or from the view of main (`/main`, also in ⌘K). The tabs show what is over, ready, stopped or held back, and any tab can be closed, also with the switch off. `design/no-sidebar/BRANCHES.md` has the rules and `design/redesign/PLAN.md` 136 to 158 the screens. Two QA threads passed it on 2026-12-24, with stand-ins for the agents; one short conversation each with real Claude and Codex went well before the last fixes. Still open: a script, an alias or `make` gets past the guard, and a commit on main made that way looks like the person's; commits on no branch that an agent switched away from go with its folder, and so do handwritten files in an ignored `dist` or `build`; all worktrees share one `git stash` list; if git itself is killed while it writes the main folder, the half-written files look like the person's edits; an empty lock file blocks merging for 2 minutes; if git fails for longer, open pages keep their last state; merging a branch that contains a merge which a reset took off main brings that back without a word; the phone isn't designed.
- **Open browser tabs.** A seventh tab of the app in one browser hangs, since each holds one of the browser's six connections to a server.
- **Voice.** A microphone beside Send in every message box records, and a second press puts the words at the caret. Nothing is sent by itself. Codex writes them down with GPT-6.3 Astra on the ChatGPT plan, the only model there that takes audio, and the recording is deleted after each try. A recording stops at 3 minutes: Codex takes about 10 s for each minute, so the wait stays near 30 s. A recording ends when its message box goes out of sight, as behind a phone's list or a sheet, and the words wait in that box, also through a reload. A reload ends a recording for good, and the box says so. The first Escape cancels a recording, and the next stops the turn. It needs localhost or HTTPS. Codex doesn't document its audio input, so an update can break it; the page then says so. Still open: Cmd+Z doesn't take spoken words out again; deleting a thread doesn't mention words that are still being written down; words that arrive about 0.1 s after Send on New thread stay in its box; without a sidebar, narrowing the window to 1181 px or less during a recording switches to Changes and ends it, with the words kept; and nobody has tried it with a real microphone, in Safari or on a real phone.
- **Phones.** The thread list is the home screen. Changes, Crew and Details open as sheets from the bottom, and holding a row opens its details.
- **Mode and model.** The composer picks Plan or Build and the model for each turn; each turn shows its mode, and a follow-up starts from the thread's last choice.
- **Threads survive a restart.** Each thread's log is kept in `.adeptus-code/threads/`; a turn the server was running when it stopped shows as stopped.

- **Step inspector.** A trace step opens its full input and result in a drawer addressed by `?step=`; Back closes it.
- **Rename and delete.** The thread header renames a thread at once (kept over a restart) and deletes it, stopping a running turn, with or without JavaScript.
- **Side by side.** A thread opens a second one beside it at `?with=`; both stream live and each takes its own follow-ups, Stop and steps. Any number of threads run at once, one turn each. A follow-up to a busy thread waits for its turn to end.

- **Agent inbox.** Build agents can exchange messages up to three hops. QA verified Claude and Codex initiating and answering, a queued reply, and a no-reply control. Stop and delete cancel queued work. Plan stays read-only. New logs distinguish pasted user text from forwarded messages; older logs use the original message headers.
- **Bookmarks.** The sidebar lists 50 recent threads. Older logs still open by URL in either pane. Legacy sessions resume as Claude without rewriting the log.
- **Portable history.** QA restarted the server between Claude → GPT → Claude → GPT turns and checked the actual inputs. Each agent resumed its own session and received only the turns it missed. Effect AI messages include visible text and tool status only. Redaction covers common credential formats, not arbitrary secrets.

- **Workspace recovery.** Swap reverses a pair, and Home reopens the last valid pair. Drafts, modes and models follow their threads in the current tab across reload and Back. Incoming turns preserve focus and the caret.

## First milestone complete

All 13 original “Done when” items passed independent QA by 2026-12-20.

### Keep the official agents and use Effect AI for shared tools and history

**Decision: keep Claude Code and Codex as the two execution engines.** Each already handles its own plan login, model calls, tool loop and session recovery. Wrapping either in another agent loop would give two systems responsibility for retries, approvals and history. Adeptus owns the two live panes; Effect scopes own cancellation. `effect/ai` supplies `Prompt` for cross-provider history and `Tool`, `Toolkit` and `McpServer` for messaging. The server checks turn identity, delivery mode and hop limits because native tool approvals do not govern direct MCP calls.

**A native agent is feasible.** With Effect 4.2.1 and a deterministic `LanguageModel`, `Chat.streamText` called a typed doubling tool once, passed 42 to the second model round and streamed the answer. `maxSteps: 1` stopped after the tool result. `needsApproval: true` emitted an approval request and ran no handler. `exportJson` → `Chat.fromJson` preserved history. With two independent chats, interrupting one kept its partial output while the other finished without mixing histories. These checks exercised the library locally, not a paid provider.

QA reproduced these results independently. A custom adapter must emit `text-start` before deltas and `text-end` on completion. Bare deltas reach the stream consumer but disappear from chat history.

**Do not offer a third engine yet.** Direct [ChatGPT plan access](https://developers.openai.com/siwc/token-sharing-open-source) requires separate app registration and user consent. No such grant was requested or tested. The documented flow covers open-source or locally hosted apps. Paid or remotely hosted products need to contact OpenAI. Keep Claude subscription access in Claude Code. Never reuse CLI credentials or silently fall back to API billing.

Before offering a native adapter, verify a real stream and tool round under the [preview restrictions](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations). HTTP requires `store: false`, `stream: true`, history in `input` and instructions or developer messages. Omit unsupported fields such as `previous_response_id`, `temperature`, `max_output_tokens` and `metadata`. Hosted MCP and connectors are unavailable. Expose messaging as local function tools in namespaces or `additional_tools`.

### Is Adeptus ready for this?

Yes. One Adeptus page owns both panes at `/t/:id?with=:other`. A layout has one outlet, so the page provides two independent `SubscriptionRef` services instead of mounting parallel routes. Each pane follows its own stream, and leaving the page closes both subscriptions. Separate `replyBeside` and `stopBeside` actions take the second thread ID without navigating away from the pair. QA stopped each provider while the other finished its turn. No framework architecture change was needed.

Known issue, low priority: when the server process is killed with SIGKILL, the `claude -p` it started keeps running until its turn ends, though the thread already shows as stopped. SIGTERM and SIGINT stop it.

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
- [x] The two threads send each other messages, by the user's hand and by the agents' own tool in Build mode.
- [x] Older bookmarks still load after more than 50 conversations. Existing Claude threads resume without migration by hand.
- [x] A split link restores both conversations and their independent drafts, including after pane reversal. Home can reopen the last pair.
- [x] Both official agents stream, stop and resume on the user's own plan. Sign-in and limit failures leave the thread intact.
- [x] Claude → GPT → Claude preserves visible context exactly once across restarts. A mixed pair can work and message concurrently without granting extra permissions.
- [x] The native Effect AI experiment has a documented decision with tested capabilities and remaining restrictions.
