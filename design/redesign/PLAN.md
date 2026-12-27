# Redesign plan

How `SPEC.md` lands in this app: what each board changes, what the app doesn't record, where the two disagree, and what each commit holds. `SPEC.md` wins over this file.

The first version of the design is built and on `main`. `SPEC.md` is now the second version, and the next section says what that changes.

## The second version

### Where the app stands

| Part | State |
| --- | --- |
| Tokens, type, icons, buttons, sidebar groups, hover card, toolbar, transcript, Changes, phone home and sheets | Built, and they stay |
| Message box, question, approval and failure in the dock | Built. They stay for a commander and for a thread without a crew |
| A helper's actions and health, from its log | Built in `src/health.ts`. The sidebar, the hover card and a phone's details show them |
| Crew panel and the crew view's Now | Built, with the commander's plan and report and each helper's goals. A crew from before there were plans lists its helpers by their job |
| Asked and Answered between threads | Half built: pairs say Sent and Replied |
| Pulse, folding, the bar in a helper, the chip, "Passed on to" | Built |
| History | Built in `src/events.ts`, from the threads' logs |
| Plan, goals, report, notices | Not built |

### What goes

- The crew map, its code and its board. Gone. `?panel=map` still opens the crew view.
- The message box, "Fix it and merge", "Try the merge again" and "Try again" in a helper, and the server's `retry` for one.
- "Send this reply to the thread beside" when that thread is a helper.
- The list of messages in the crew panel. History has them.
- The rule that moved a helper's failure to Needs you once its commander stopped.

### What changes how agents run

Felipe approved all eight. Each needs a new tool, a new instruction, or wakes an agent.

Opus 5.6, Haiku, GPT-6.3 Astra and GPT-6.2 Sol were tried with stand-ins for these tools, on both plans. All 8 runs set a sensible plan, and 7 went on to start helpers with goals. All 8 marked only the goals they met. Told in general words that a helper was in circles, 4 of 8 stopped it, wrote to it and reported. Told the steps one by one, 16 of 16 did. **So every notice spells out its steps.**

| | Needed for | Proposal |
| --- | --- | --- |
| **A. Plan** | Steps, who has each, what each is based on | A `set_plan` tool for the commander: up to 40 steps, each with a title and the steps it is based on. `create_thread` names the step it starts. The commander sets the plan again when it changes |
| **B. Goals** | "2 of 3 goals" | `create_thread` takes 1 to 20 goals. The helper marks one with a `goal_done` tool, and the commander can undo it. **So "done" is an agent's word, not something the app measured**, except that the merge still needs the checks to pass |
| **C. Files** | Off its brief | `create_thread` takes the files or folders the helper may change. Without them, a helper is never Off its brief. Reading them from the brief's text doesn't work: of 24 real briefs, 8 named files, and 4 of the 5 helpers that could be compared had changed others |
| **D. Report** | The two sentences on top | A `report` tool for the commander, at most 240 characters, called when it is told of a change in health |
| **E. Health notices** | "The commander is told when it changes" | Tell it only when a helper starts to be In circles, Off its brief, Quiet or Running low, once per helper and turn, with changes that come together in one message. **Each notice wakes the commander, which uses the plan.** Waiting and Steady change too often to be worth a turn |
| **F. Reach a helper that works** | "Gives it new information", "restarts it" | A message to a busy helper reaches it at its next step. For one that must not take that step, a `stop_helper` tool lets the commander stop its own helper, then send the message. The helper keeps its session and files |
| **G. Asking** | Waiting for whom; Asked and Answered | `send_message` gets `needs_reply`. The sender then waits for that thread until a message comes back, which is the answer |
| **H. Queue the person's messages** | "Waiting for the commander" | A message to a commander that works is saved in its log and becomes its next turn, also after a restart. The same holds for a thread without a crew |

### What the app can record or work out without that

| Needed | How |
| --- | --- |
| Action log, with the first error of a failed check | From the log. `src/health.settings.ts` lists the commands that are checks. A check whose result is hidden, as in `npm test \| tail`, is drawn as another action |
| In circles, Quiet, Steady, Done | From the log |
| Waiting for background commands, the checks, or to start | From the log |
| Context used | New field on a turn's entries. Codex sends its size and limit. Claude Code sends the size with every message but its limit only when a turn ends, so a model's first turn shows no "Running low" |
| "From your message", and which order came from it | The person's message records the helper in its chip. A message the commander sends that helper in the same turn is the one passed on |
| Waiting, Working on it, Done on that card | From the queue and the helper's log |
| Which helper a command is for | It is in that helper's log already. The commander's thread shows it from there |

### Rules for a crew's approvals

"Approving a command" below holds in full. On top of it:

- The commander's dock shows the helper's request with its name, and posts the helper's thread, question and command. The server checks all three, as today.
- It shows at once, also while the commander works, and Stop stays in reach.
- With several requests, the oldest shows first with how many more wait. Each new one starts the time before a key counts again.
- The commander can't approve it, and neither can a message to the commander.
- A helper whose commander was deleted has no crew. It gets its own message box and approvals back.

### New commits

1. **Actions and health** from the log, as pure functions. Built.
2. **Only the commander takes instructions.** The server refuses a person's message, forwarded reply or retry to a helper that has a commander. The bar, the chip and @, "Passed on to" and "From your message". Helpers' approvals in the commander's dock, and Needs you only for commanders and single threads. Built.
3. **Pulse** in the sidebar and the hover card, with health, and folding past 5 helpers. Context used is recorded here. Built.
4. **Crew panel and Now.** Until there is a plan, Now lists the helpers by their job, without step numbers, goals or a report. Older crews always look like this. Built.
5. **History**, then the crew map goes. Built.
6. **Phone**: the bar, and Crew with Now and History. Built.
7. **Plan, goals, files, report and notices**: the tools, then goals, steps and long plans on screen. Built.

## How the app works today

- **Styling.** One hand-written `src/style.css`, with tokens as custom properties. Dark follows the system (`prefers-color-scheme`); there is no theme setting, and this plan adds none.
- **Views.** `src/app.ts` holds the pages and components. State that can be shared is in the URL (`?with=`, `?step=`, `?manage=`), so pages also work without JavaScript. Controls come from `@adeptus/ui`.
- **Thread list.** The `Workspace` query returns every recent thread as a `ThreadSummary`, plus the files changed in the main checkout and in each builder's worktree. `/api/events` tells the browser when to read again: when a turn starts or ends, and when files change.
- **Transcript.** The page reads the thread's log over `/api/turns/:id/events` into the `Turn` service. A second reader, `SideTurn`, serves the thread open beside it.
- **Questions and approvals.** An `ask` entry in the log. `/inbox` answers one through `answer`, which checks that the question is still the open one and sends a helper's result on to its commander. **Any ordinary message in the thread also closes it**, without approving anything. Only the server sets `ask.command`, and only the exact recommended text approves it.
- **Merges.** A helper in Build works in its own git worktree. After its turn, the server runs `npm run typecheck` and `npm test`, then fast-forwards the main branch. The log gets one `landed` entry: merged with a hash, nothing to merge, or held back with a reason.
- **Threads talking.** A commander starts helpers with `create_thread`. A helper's reply returns to the commander by itself. Any agent can also message any thread with `send_message`, at most 3 in a row before a person writes again. **Helpers really can message each other directly**, so the crew panel and the map draw those messages. Helpers can't start helpers, so there is one level.

## Boards

| Board | Components | Work |
| --- | --- | --- |
| NextPalette, NextCraft, NextRules | `src/tokens.css`, `src/style.css` | Replace the tokens and drop the tool, ok, warn and bad colors. Add the button, corner and padding formulas |
| NextIcons | `src/icons.ts`, `glyph` | Add the Octicons and the tile. Keep the app's gear and goggles, and change their colors and resting opacity |
| Sidebar in every board | `Brand`, `ThreadList`, `ThreadLink`, `familiesOf` | Replace. Grouping becomes a pure function in `src/groups.ts` |
| NextThread | `threadPage` header, `drawTrace`, `drawReply`, `History`, `ChangesPanel`, `commitForm` | Change. The panel becomes a slot that opens and closes |
| NextHover | `ThreadLink`; new `ThreadCard`, `HelperResults` | Add |
| NextDocks, NextApproval, NextMerge | `Composer`, `Progress`, `StopTurn`, `mergeStatus`, `InboxItem` | One `Dock` replaces the first four in a thread. `InboxItem` stays for `/inbox` |
| NextCrew | `CrewPanel` and the crew's query | Change: report, health, pulse and goals |
| NextPulse, NextMany | New `CrewNow`, in place of `CrewMap` | Add |
| NextHistory, NextPhoneHistory | New `CrewHistory` | Add |
| NextHealth | `src/health.ts`, new `Pulse` | Add |
| NextHelper, NextCommand, NextAsk | Header, `ExchangeCard`, `Dock`, `Composer`; new `HelperBar` and `PassedOn` | Change and add |
| NextPhoneHome | `newThread` page, `ThreadsDrawer`, top bar | Replace the drawer and top bar on phones |
| NextPhoneThread, Approval, Question, Merge | The same header and dock at phone size | Change |
| NextPhoneChanges, Details, Crew | New `Sheet` around `ChangesPanel`, `ThreadCard` and `CrewPanel` | Add |
| NextPhoneNew | `newThread` page | Change at phone size |

## What section 8 needs

| Needed | Recorded today | What I do |
| --- | --- | --- |
| Who started a thread, and when | Yes: `prompt.parent` and the time of its first prompt | Use it |
| When a helper worked | Yes: each turn's start and end | Use it |
| When a helper waited, and why | Partly: waiting for background commands, or, for a commander, for its helpers. A turn that hasn't started yet has a prompt and no `start`, which covers both a full queue and a slow start | Show the first two as Waiting, and the third as "Starting" |
| **Which thread a helper waits for** | **No.** An agent that needs another's work ends its turn and says so in words | Proposal G. Until then, no "for Saved preferences" |
| Merge state, time and hash | Yes: `landed` | Use it |
| Failed check and its first error | Partly: the reason names the check and keeps the last 3,000 characters of its output, so the first error can be gone | Record the check and its first error as optional fields on new `landed` entries. For older ones, show the kept text without calling it the first error |
| **Which check is running, and how long each took** | **No** | While checking before a merge, list both checks without marking one as running. No times on checks |
| Message sender, receiver, time and text | The sender is an ID inside the prompt's text. Messages to a busy thread are joined into one prompt, without their times. A reply a person forwards has only the sender's name | Record an optional `from` list on new prompts, with each message's thread, turn, time and text. In old logs, name a sender only when the text has exactly one. No old log is rewritten |
| **The message it answers** | **No** | Proposal G. Until then: a commander's job and its result are already paired. Between other threads, a message shows with the only one that its turn sent back, as "Sent" and "Replied" (conflict 35). Anything else shows as a message of its own |

Also on the boards and not recorded, so left out:

- **When a usage limit resets** ("Codex is back at 16:40"): the sidebar footer, the phone's model list and the failure text. A failure shows the agent's own words.
- **What a thread in the sidebar is doing now** ("Testing"). The row says Working. The crew panel does show it, from the log, while it is open.
- **Changes per thread in the main checkout.** Those threads share one set of files, so their toolbar counts the checkout's changes, as the panel does. The hover card shows changes only for a helper with its own worktree.
- **"Open full diff"** in the Changes panel's header. The app has no page that shows only a diff. The panel shows each file's diff, and says so when it cut a long one.
- **A question's title and its explanation as two fields.** An agent writes one text, so the dock shows one.

## Where the spec and the app disagree

The second version settled some of these. Their numbers stay, because commits and tests name them.

1. *Settled by the second version.* Only commanders and threads without a crew can be in Needs you. A helper's failure or blocked merge never is, also not after its commander stopped: the commander got the result and asks if it needs to.
2. **"Merge into Ship the settings page."** Work is merged into the main branch, not into the commander. The dock says "Merge into main", with the real branch.
3. *Settled by proposal H, and changed by steering.* A message written while a thread works waits in its log. The agent gets it at its next step. If it is for later, needs another mode, model or effort, or comes too late, it becomes a turn of its own when this one ends: before helpers' results, in the order written, also after a restart, and also after Stop. A thread without a crew says "Waiting for this turn to end" under it. A helper that is stopped before it reads what its commander passed on shows as "Never read", a state the board doesn't have.
4. **Some docks on the board lack a control the app has.** None is removed. Merged is a strip above the message box, so a merged helper can still get a follow-up. Checking keeps Stop. Turn failed keeps the model picker, since changing models is the way on after a usage limit. A commander waiting for its helpers keeps both its message box and a Stop, in the strip above it.
5. **The home screen on phones is the thread list, but `/` is New thread.** `/` keeps both: a phone shows the list, and `/?new=1` shows the form. Wider screens show the form at either address.
6. **Enter sends.** Today it is ⌘↵, which keeps working. Shift+Enter makes a new line. On touch keyboards Return makes a new line, since those have no Shift+Enter.
7. **Keys 1 to 3.** An agent can offer four answers, so a fourth gets key 4. In a split view the keys work only in the pane that has focus. Approvals have stricter rules, below.
8. **The project name has a chevron.** The app opens one project, so there is nothing to switch to and no chevron.
9. **Model, mode, cost and token counts leave the transcript.** The opened step list still shows them for each turn, because a thread can change models between turns.
10. **Copy link and Stop leave the header.** Copy link goes into the menu, Stop into the dock.
11. **"Open beside" is in the toolbar.** It opens the search palette, set to open its pick beside. The row's own button moves into the hover card.
12. **The Changes panel was always open on wide screens.** It now opens from the toolbar through `?panel=changes`, which the shell reads, so a link and Back work, and so does a page without JavaScript. It closes when you go to another thread. New thread keeps the button too.
13. **Text written for agents.** Prompts between threads, and those that carry an approval, hold IDs and instructions. The transcript shows only the message inside, or "Approved" and the command.
14. **Allo.** The app ships a 954 KB variable font. The design's three weights are 80 KB each and replace it. Japanese and Cyrillic keep the system font.

15. **A merge can be held back for reasons other than a check**: a conflict, uncommitted files, or a main checkout that isn't ready. The list of checks shows only for a failed check. Other reasons show in words, and "Fix it and merge" shows only when the helper can fix it.
16. **Two threads with the same name** had a second line with the words that differ. A row is now one line, so they differ by time, and by the last message in the card.
17. **The card needs a mouse or a keyboard, and JavaScript.** Without those, each row keeps its "Open beside" link, and every crew shows open where nothing could open it.
18. **A crew also opens while one of its helpers is on screen**, or no row in the sidebar would be marked as the open thread.
19. **"Inactive" is 11px**, like the other group headings and as SPEC.md sets labels. The board draws it at 13px, because its style for buttons overrides the heading's.
20. **While a thread works, Send appears beside Stop once something is typed.** The board has only Stop there. A touch keyboard needs a button, since its Return starts a new line. Enter sends too.
21. **A merge goes into a branch**, so the dock says "Merge into main", where the board names the commander. Merges from before this step don't say which branch.
22. **The dock can't tell which check runs now.** The checks run show a hollow dot and no "Running". Each shows "Passed" or "Failed" once the merge is decided.
23. **An approval keeps the line that says why it was held back**, such as "This deploys."
24. **"It resets at 16:40" is missing** from a usage limit, because no agent reports the time in a form the app keeps (question 4).
25. *Gone.* "Fix it and merge" and "Try the merge again" leave with the helper's message box. The commander sends the work back.
26. **The crew's tab stays open when you follow a link in it**, unlike Changes, so a person can go through the crew. In a drawer, which covers the page, a link closes it. A link to a message opens the turn that it started, through `#turn-2` in the address.
27. **A helper's line says what its tool does**, such as "Editing theme.ts", or a command in the agent's own words. The boards' longer sentences, such as "Applying the theme before the first paint", aren't recorded.
28. *Gone.* The crew panel no longer lists messages. History does.
29. **A focused message box has a thin moss line**, where SPEC.md asks every control for a 2px ring and the boards draw none. The message box has focus most of the time, so the full ring would always be there.
30. **A model's name, the crew's count and the tabs are weight 500**, as `redesign.css` sets it. The boards draw them at 400, because their style for buttons overrides it.
31. **A failed turn's reason shows only in the dock** while it is the newest turn. Once another turn follows, the transcript shows it.
32. *Gone with the crew map.*
33. *Gone with the crew map.*
34. *Gone with the crew map.*
35. **A pair of messages says "Asked" and "Answered" only when the sender said that it needs a reply.** Any other pair, and every pair from before that was recorded, says "Sent" and "Replied".
36. **On a phone the title opens the details** of a thread without a crew, since a finger held on a row can't be found by a keyboard or a screen reader. In a crew it opens the crew, whose ⋯ button leads to the details.
37. **"Open a thread beside" is in the details on a phone**, where its button has no room in the header.
38. **Rename and Delete in the details open the thread's page**, whose dialogs do both. Cancel leaves you in the thread.
39. *Gone.* The crew's sheet has the tabs Now and History in place of the map's button.
40. **A sideways phone gets the layout of a wide screen**, as before, with sizes for a finger. The sheets and the list as home are for screens up to 760px wide.
41. **Without JavaScript New thread on a phone shows the message box** instead of the cards. The ⋯ menu beside the title stayed there too, until December 27, 2026, when the menus came to need JavaScript.
42. **In a split view on a phone** the tabs stand between the way back and the changes, and each thread keeps its own title row and menu.
43. **A helper on the right of a split view names its commander too.** The link opens the commander in the helper's place, or alone when it is already on the left.
44. **The palette's list of keys is hidden on touch screens**, and its highlighted row is grey like a menu's, since moss marks what the person must answer.
45. **Health has six words, all for a helper at work or merged.** A helper whose turn ended otherwise isn't Steady, so it says what the app records: Failed, Stopped, Not merged or Finished.
46. **An action that is none of read, change or check**, such as `git commit`, has no bar in the design. It gets the small bar of a read, and the legend says "Read or other". In real logs that is most shell commands.
47. **"Same error" ignores the line number and the time**, since an edit above an error moves it. Another error of the same check starts the count again.
48. **The checks before a merge count as the helper's**, so work that is held back 3 times by one error is In circles. Checks that passed there have no bar, since a merge doesn't record them.
49. **Any number of helpers work at once, and a commander can give them any number of jobs.** Felipe removed both limits, 3 and 12. The person ends a crew with Stop.
50. **A helper that ran out of its plan can't be moved to another model.** "Try again" on another model leaves with its message box, so its commander starts a new helper.

51. **A helper that waits for an approval says so in its bar**, with "See the request" in the place of "Message the commander". Its own thread doesn't show the command, since only the commander's can answer it.
52. **The merge card names "main"**, not the commander, as the dock did. "Failed 3 times" comes with the pulse, which counts them.
53. **A message about a helper keeps the message box, also while the commander asks for an approval or its last turn failed.** That stands in a line above it, with a way there. The name then stays after sending, so the next message is about the same helper too, until × or "See the request". A message about a helper never counts as the answer to the commander's own question. Otherwise the message would answer the other request.
54. **A commander in Needs you keeps its count and chevron**, before its tile. The board shows neither, but then its helpers couldn't be folded.
55. **An action that isn't a read, a change or a check is drawn as a read**, and so is a check until its result is in. The spec gives those no height.
56. **A helper that waits for the person's answer is Waiting, with its dots.** The spec's Waiting is only for another thread, but its rows ask for a pulse on every waiting helper.
57. **A helper in circles keeps its pulse after its turn ends**, as on NextHover, where its work was held back. The spec shows a pulse only while it works or waits.
58. **The card quotes the commander's last message to the helper** where the board says what the commander did, since the app doesn't know that until there is a report.
59. **Failed, Not merged and Stopped helpers count as not done**, so a big crew never folds them. Neither does it fold the helper on screen.
60. **Until there is a report, the headline counts the helpers by health**, such as "1 done, 1 not merged, 1 steady". The board shows the commander's own words there.
61. **Now lists helpers in the order they were started, and the panel puts the least healthy first.** The first reads as a plan, the second as a list of what to look at.
62. **Past 7 helpers, Now folds the done ones** above the others. The panel folds them past 5, like the sidebar.
63. **The line under a step is the commander's last message to that helper**, as in conflict 58, and it goes once the work is merged.
64. **History says "Asked" and "Answered" only for a message that needs a reply.** Any other says "Wrote to".
65. **History has more kinds of rows than the spec lists**: finished without anything to merge, stopped, didn't finish, waiting for the person, and what the person wrote or decided. Without them a line would end, or go on after a wait, for no visible reason.
66. **The person's row quotes their words after "Asked the commander."** The board sums them up as "Asked for the settings page", which no log says.
67. **The line of work that came to nothing goes on in rose to the top while nobody takes it up again.** The design of December 23 reversed what stood here. When the helper runs again without a message, the rose ends where its turn began, or at its own row if no log says when.
68. **More than 5 lines side by side stand closer together**, so 13 helpers still leave room for the words.
69. **A row opens the turn of whoever did it.** A message opens the turn it started, as in its card.
70. **Waiting, Running low and Steady share a place in the order**, and keep the order in which they were started. The spec puts them one after another, but a healthy helper goes from one to the other all the time, and its row would swap under the pointer.
71. **A failed turn comes before In circles.** A helper that ran out of its plan after three failures needs the plan back first.
72. **A row with keyboard focus isn't folded** when its helper finishes, until the focus is on another row.
73. **The phone's Crew sheet keeps the ⋯ button**, which opens the details of the thread on screen. The board has no other way to them, since the title opens the crew.
74. **Without JavaScript a phone shows the crew view as a page**, since a sheet needs JavaScript.
75. **History hides the lines of more than 6 helpers in a pane under 360px.** They would leave no room for the words, which say the same. The marks then stand before the words.
76. **On a screen under 480px high, the crew view and the dock scroll as one page.** A request would otherwise leave the crew no room.
77. **A step without a helper belongs to the commander**, as on the board, also when it means to start a helper for it later. It says "Not started" while a step it is based on isn't done, and "Next" after that: no log says when the commander begins a step itself. It marks its own steps as done with `set_plan`.
78. **A step can have several helpers**, such as one that builds and one that fixes. Each has a row, and the number stands at the first. The step is done when all of them are.
79. **A helper without a step comes after the plan**, without a number, under the first sentence of its job.
80. **"Now, goal 13" shows only while the helper works or waits.** For one that rests, the goals it didn't reach are under "Not done". Now is the first goal that isn't marked, since no agent says which one it works on.
81. **The full list of goals stands under the job in the helper's thread**, where "See all 20 goals" leads. The spec names no place in it.
82. **The report keeps its time and isn't rewritten by the app.** When the commander doesn't call `report`, an old one stays, and its time says so.
83. **A stopped helper can be Off its brief.** What it changed is still there. It clears once the commander writes to it again.
84. **A file outside the project doesn't count as outside the brief**, such as a note in a temporary folder.
85. **What the server told the commander shows as a card**, "2 helpers need the commander", like the card of results. No board has it.
86. **The legend names "Changed outside its brief" only when such a bar is on screen.**
87. **In the panel and on a phone, a tap on the goals opens the helper**, like the rest of its row. The full list is in its thread. Only Now, which has room for it, opens the goals in place.
88. **A step that the commander calls done stays in view while one of its helpers still needs someone**, such as one that failed or waits for an approval.
89. **A question that gets no message back is settled by the server.** The one that asked gets the other's final reply, or hears why none comes. History then says "Didn't answer", and the card "No answer". A question stays open until its own answer or that word comes, whatever turns come between, and a question back doesn't answer it. **Stop on a commander ends every wait in its crew**: a helper that waited says "Stopped", and starts again only when its commander writes to it. Its work that was finished by then still reaches the commander.
90. **A turn that one helper starts in another belongs to their commander's crew.** It hears of trouble in it, and of its result when that was merged, held back or failed. A turn that only answered gives it nothing to do.
91. **An answer goes through after the last of the 3 messages**, since its question was let through. A new question with it doesn't. Two threads that each owe an answer both get to give it.
92. **"Stopped" wins over every kind of health**, also Off its brief. The design of December 23 reversed what stood here.
93. **A helper that the person stopped starts again only once they write to the commander.** The server refuses it before that, also in the turn the commander is in. What they wrote before the stop doesn't count, also when the commander reads it later. A message from any other thread is refused too, and that thread is told to go on without it.
94. **The commander hears of a stop before results and other news**, in a turn of its own once it is free. Stops that came before that turn share one card.
95. **What the person wrote to a commander while it worked still goes on after Stop**, as before. Stop ends the work, not their next message.
96. **A merge that is about to be recorded finishes**, since it can't be taken back halfway. The helper then says "Stopped", and its result says that the work was merged.
97. **In History a stop has no way back to the commander's line.** When the commander takes the helper up again, another line begins.
98. **A bar's card names an action that failed by what it tried**, "Tried to change src/a.ts". The spec has no words for one that isn't a check. It shows no lines then, since none changed.
99. **A wait without another thread keeps its own words**, such as "Waiting for an approval" or "Waiting to start". The spec only has "Waiting for" and the thread.
100. **An action that isn't a command says what the agent did**, such as "Sent a message". The log has only the ID of the thread it went to, so the card leaves that out.
101. **An action of less than half a second says "under 1 s"**, not "0 s".
102. **A check before a merge opens the turn it belongs to**, not a step. The server ran it, so the thread lists no step for it.
103. **In the panel the link of a row covers the row, and the pulse lies on top of it**, because a link can't hold another link. The row still opens the helper anywhere else.
104. **A bar's card shows the whole path of a file**, on more lines when it needs them. The two-line limit is for commands, whose start says the most. A path's end does.
105. **The hover card of a stopped helper says "Stopped, by you at 11:27"**, also when its work wasn't merged. The spec keeps the button out of the card, not the word.
106. **A command that failed says "failed" on its card, but not in rose**, since its bar isn't rose either. Only a check's failure says something about the work. One that was cut short says "didn't finish".
107. **A helper that a server restart stopped says "By a server restart"** and the time under Stopped.
108. **In History a helper waits when its health says so**, also for the checks before a merge or for commands in the background. Now says Waiting for the same ones. Such a wait has no event, so the helper keeps a row of its own on top of Earlier, with the ring and "29 min so far". Any other wait has the ring at its own event.
109. **A wait that ended keeps a dot of 7px instead of its ring**, like the question of Theme switch on the board. A ring is only for who waits now.
110. **A helper that waits after its work was merged or held back has both marks.** Its line goes on in dots, since it isn't over.
111. **History's key counts helpers by their newest mark**, so one that was merged before and works again counts once, as working. NoSideHistoryYours says "4 done" for a crew of five with three at work, which counts the marks in view. By the spec it is "2 done". A helper that failed last counts only among the failures.
112. **A failure that is folded into one row counts once in the key**, also when it came 3 times, as on the board. The key says "failed" instead of "failed checks" when one of them is a turn that didn't finish, and on a phone always.
113. **The commander's own failure, stop and open question get their mark on its line**, which stays grey. The key counts only helpers, but every failure.
114. **"Asked" keeps its words and its icon** while it waits. The board says "Waiting for Saved preferences" there, but the update leaves the words of the rows as they are.
115. **With more than 5 lines side by side the marks shrink with the room between them**, so that one never covers the next line.
116. **On a phone a wait's dots are 6.7px apart instead of 6**, three to a line of words, so that they go on evenly from row to row.

## Tabs in the layout without a sidebar

`design/no-sidebar/BRIEF.md` has one tab per project. On December 23, 2026 Felipe asked for one per thread, and that wins. Later that day they decided that the tabs are all the conversations, as in a browser, and that nothing else lists them. The look of the tabs is that of `design/no-sidebar/TABS.md` and its board `NoSideTabs`, from the same day.

117. **A tab is a commander or a thread without a crew.** A helper has none: its commander's tab is the open one. A helper whose commander was deleted stands on its own, so it gets one.
118. **Every conversation has a tab, in the order they were started, the newest at the end.** What happens in a thread never moves its tab. A thread opened beside another one has its own tab too. *Replaces: opening a thread adds its tab at the end.* *145 adds: the person can close it.*
119. *Replaced by 118: a thread that needs the person always has a tab, like every other.*
120. **Only New thread's tab can be closed.** To close another one would be to archive it, and there is no such thing yet. Delete is in the thread's own menu. `TABS.md` puts Close on every tab, but it was written before 118: whether the others can be closed is Felipe's to decide. Until then an open tab that can't be closed has nothing at its end. New thread's is always the open one, so its button always shows, and its name never gets shorter. Closing it opens the newest conversation. Closed with the mouse, the other tabs keep their places until the pointer leaves the bar. Closed with a key, the newest one takes the focus. *Replaces: closing a tab only takes the tab away.* *Replaced by 145, except for how New thread's own closes.*
121. **New thread is a tab only while it is open.** Its draft stays for the next time, with its mode, model and effort, also after a reload and in the other layouts. It is kept in this browser tab under `adeptus-code:draft:new`. It goes once its thread has started, not when the start is refused. The tab becomes the thread's in one step when it starts, so the two never show together.
122. *Replaced by 118: the cookie `adeptus-code-tabs` is gone. The tabs come from the server's threads, so every browser has the same ones.*
123. **The server lists the 50 newest threads and every older one that needs the person**, with its commander if it is a helper, so those stand under Needs you in the sidebar too. A question or a command waits however old it is. A failure or held work counts for 72 hours, as everywhere. Without a sidebar it sends every other thread too, apart from the list, with only what a tab needs: no prompts, pulse or goals. It reads each log once after it starts, as it did before, and then looks at what it has in memory. A thread is always in one of the two, so it has one tab, and moves between them without changing its place.
124. *Replaced by 135: tabs shrink to 124px, or more with a state, and then the strip scrolls.*
125. **A tab's card starts with the thread's name when the thread asks something**, since its tab may cut it. The board has only the question. A thread that asks nothing shows its name and its commander's report, or else its last message. A card opens when the pointer moves on its tab, not when a tab scrolls under a resting pointer. Safari then sends a move of 0px, which doesn't count.
126. **New thread has no board.** It has the left part of NoSideNow: the title row, what the modes do and the link to connect plans under it, and the message box at the bottom. The title is plain text on every screen, since the tabs are the list of threads.
130. **The open tab is in sight from the first paint.** Where none is open, the newest is. `scroll-initial-target` starts the strip there, before any script. A browser without it holds the tab at the right edge with `position: sticky` until the script has scrolled to it: there the tab stays put, but the tabs around it still change once. Both are off once the script has measured the strip, or Chrome would scroll again to each tab that opens, also to one in sight. The page loads the font of the tabs first, or their names would move them once it comes. It stays in sight when any tab changes its width: the strip scrolls only as far as that needs, so an open tab at the end doesn't move at all. Once the person has scrolled it out of sight, the strip stays where they left it until another tab opens.
131. **The strip fades where more tabs follow.** If a tab past that edge needs the person and its sign can't be seen, the edge has a button with how many do. It scrolls to the nearest one, and keeps the focus while there is another. A tab that gets the focus scrolls clear of both edges. The button is moss, also when a hidden thread failed.
132. *Replaced by 135: the open tab is filled, and the one under the pointer only has an edge.*
133. **The strip is one stop for the Tab key**, at the open tab, or without one at the newest. The arrow keys, Home and End go from tab to tab, so 80 tabs don't stand between the keyboard and the page.
134. **"Plans" at the end of the bar leads to Connect your plans**, which only the list under the title did before. New thread is the plus after the tabs, and "Reopen last pair" is on New thread. ⌘K finds a thread by its name.
135. **The open tab and the page below it are one surface**, with one line around both, as `TABS.md` has it. It also has the sizes: a bar of 46px, and tabs of at most 280px that shrink to 72px, 112px when they need the person and 120px when they are open, before the strip scrolls. Four things it leaves open:
     - The strip fades with a mask and not with a color over it, so the page's line shows again under an open tab that is half out of sight. The page's corner is square only while the first tab is open and the strip is at its start.
     - The open tab shows no state and no tile, since its page says them. On a narrow window the switch of parts still has the tile.
     - A state in words goes away when it would leave less than 48px for the name.
     - "Plans" and the switch of parts stay at the end of the bar, and the green mark is gone. The fixed tab of main and the marks of threads where nobody works are in `MAIN.md`, and wait for Felipe.
136. **A conversation's Changes, against NoSideChanges.** The files are in the order of their paths, and the first one's diff is open. A long line of a diff wraps, since the panel has no scrollbar to show that there is more, and a mark for a screen reader says that a file is new or deleted. Below 460px of room, as on a phone, the helper's name goes under the path. "Merge into main" can be focused while it is off, so the keyboard reaches the reason too. The words also name the helpers whose work isn't in the branch, which a merge would leave out.
137. **The way to the view of main is a command in ⌘K**, "What is on main" with the branch's real name, in both layouts and on a phone. It shows once a conversation has a branch of its own. The page is `/main`. The command stays when the fixed tab comes. *143: the fixed tab is the other way there.*
138. **The view of main, against NoSideMain.** The bar above it is today's, since the marks and the fixed tab are the next step. "Merging" and a refusal are in the row of the conversation. The menu with "Put away" shows left of the button while the pointer or the focus is at the row, and always on a touch screen. "Your changes in the main folder" stands apart below both groups, isn't counted as a conversation, and opens to its files and the form. After a merge or a "Put away" the focus goes to the headline, which a screen reader says again. *143 and 144: the bar now has both.*
139. **What waits is sorted by when the conversation began**, after those that can be merged. The board doesn't say which age counts, and this one never changes, so no row moves by itself.
140. **Merges older than a week share one fold, "Earlier"**, so the list of days stays short. A merge that a reset took off main isn't below the line, and its conversation says "Its merge isn't on main any more" above it.
141. **What the view says besides the board's sentences.** "Reading what is on main…" until git has answered for everything after a start: it never says "Everything is on main" before that. "Everything is on main, except what you put away." "2 commits not pushed" when none of them is a merge of the app. In the layout with a sidebar, which knows the newest 50 threads, a line says so.
142. **Older threads**: one with unmerged work of its helpers is a row without "Put away", which needs a branch. An older thread that worked alone in the main folder isn't listed, since nothing says what it committed.
143. **Main has the first tab**, with the branch's real name and "4 not on it", or only the name when everything is on it. The count is that of the headline of `/main`. It is there once a conversation has a branch of its own, can't be closed and never gets narrower. It scrolls away with the other tabs: fixed at the left it would take a fifth of a narrow bar for good, and need a second edge for the fade. Until git has answered, its count keeps its place without showing, sized by what the logs say, so no tab moves.
144. **A mark takes the icon's place** in the tab of a conversation with a branch where nobody works: cross, square, ring or check, the first that applies. The tab's label and its card have the words. The check needs everything at once: nothing ahead of main, every merge still there, no helper with work outside the branch, and an answer from git that is newer than the last turn. Where one of these is missing there is no mark. After a reset takes its merge away, git counts it as ahead again, so it is a ring or a cross. One that asks keeps its icon and tile, and so does one put away. A turn that failed has the cross and keeps its tile. Such a tab has no "Stopped" or other word any more, also before the mark is known.
145. **Every tab can be closed**, except main's and one that needs the person. It only hides the tab: the server keeps it in the thread's log, as it keeps "Put away", so all browsers show the same tabs. The tab is back when the conversation asks, fails or is held back a third time, and when the person opens it or writes to it. That it became ready brings nothing back: main's tab counts it. A second browser that has the conversation open keeps its tab until it leaves. *Replaces 120, and in 118 that every conversation has a tab.*
146. **How closing feels.** The open tab has Close at its end. A resting one has it under the pointer or with the focus, over the state and the end of the name, so no width changes. With the mouse a closed tab leaves its place empty until the pointer leaves the bar. A tab of 72px shows only its icon and Close then: the whole name is in its card. The Tab key goes from a tab to its Close, and Delete or Backspace on a tab closes it too, which Safari needs, since its Tab key skips buttons. The focus goes to the next tab, or else to the one before. Closing the open one opens that one, or else main, or else New thread.
147. **A closed conversation whose crew still works has no sign.** Main's tab counts it, the view of main lists it under "On its way", ⌘K finds it, and it comes back by itself when it needs the person. A sign would bring back what they just took away. For older threads, which main doesn't count, ⌘K is the only way until they need the person.
148. **"Close the ones that are over"** is in a small menu after the plus, the end of the strip, as nothing on the boards has a place for it. It closes only tabs with a check, and the server leaves out any that isn't over by then. It is there once a conversation has a branch.
149. **The title of a conversation** has the check or the ring with its words. "Done, without changes" shows too, which the boards don't have. A cross or a square doesn't: the thread below says why. A phone shows neither.
150. **The card "Merged into main"** stands below the turn it came after and stays there when the conversation goes on. Each helper since the merge before has a row. Without helpers its head has the lines. Until git has told them, a row has none, and never "No changes". It also says when the merge isn't on main any more, and when to run `npm install`.
151. **A helper of a conversation with a branch says "Finished"** in Now, History, its own thread, its results and its changes. The merge is a row of the commander in History, "Merged into main", with a check on its line, which the board doesn't draw. A helper of an older thread did merge into main, so it still says "Merged".
152. **What the server tells a commander about the checks** is a card as its other messages are: why, a line of the failure, and "Try 1 of 3". The prompt records the reason and the try. Logs from before that are known by the old text, so they have the card too.
153. **One that was held back can be checked again.** In Changes the button says "Check again and merge", with why it was held under it. In the view of main that is in the row's menu, above "Put away", and "Pick up" stays its button. No turn starts for it. It is off, or not in the menu, while the worktree has something that isn't committed, which a conflict in the files is too, while a helper has work that isn't in the branch, and while somebody asks. The words then say so. While the checks run, both say "Checking", and the row stays in its place. After that it is merged, or has the new reason.
154. **The branch and "Own worktree" stay under the title**, which NoSideMainDone and NoSideChanges don't have. Felipe asked for them.
155. **The check comes back when a conversation is merged again** after a reset took its first merge away: only the newest merge counts, together with nothing being ahead of main.
156. **Work left at a helper** has its branch first in the row of the view of main, then whose it is, on two lines if it has to. Changes says it once, with what to do.
157. **The view of main without branches**, which only its URL opens then, says that conversations work in the main folder and that it lists what helpers still have to merge.
158. **Merges wait for each other.** One that waits says "Waits to merge" in its row, its title and its tab, and "Waiting" on its button; the one whose turn it is says "Merging", or "Checking" if it had been held back. All keep their places in the view of main until they are merged. The tab and the title keep the ring of "Ready to merge" meanwhile, since it still isn't on main.
159. **No row moves under the pointer.** While it is over the rows that aren't on main, each keeps its place, whatever becomes of it: one that left says "On main" or "Put away" there, and new ones come last. Everything goes where it belongs once the pointer leaves, or after a touch, once the page is left. The numbers above count what is true. With the keyboard nothing is held, since the focus moves with its row.
160. **Between a turn and its checks** a conversation is "Working" under "On its way", also while git is still read for it, and never something to pick up.

## History's lines, after the first test

127. **"Answered" and "Didn't answer" don't count as working again in History.** The server also writes them for a helper that failed or was stopped. After a failure they are a dot on the rose. After a stop the helper has no line, so the dot is on the line of the one that asked.
128. **In History a line begins where the message came that started its turn.** A helper asked by another after its work was in has a line from that question on, once something comes of it. When the message came while it was still busy, its line goes on through the mark.
129. **A screen reader hears which question in History is still open**: "still waiting for the answer" after the row's words, or "still open" when it waits for the person.

## Approving a command

- Every control in a question or an approval posts `answer` with the thread, the question and the command, never `reply`.
- The whole command shows, wrapped. When the dock is taller than the thread, the whole dock scrolls from its top. The buttons come after the command and never stick to the screen, so reaching them means passing all of it. This holds on phones and without JavaScript.
- If the message box had focus when the approval appears, focus goes to the dock's own text field, so a key being typed can't approve.
- A key counts only when it is pressed fresh, without a modifier, after that command has been on screen for a moment, with no other key pressed in that time, with the whole command and its button in view, and in the focused pane.

## Which dock shows

The first that applies: working, then approval or question, failed, checking, not merged, and the message box, with a strip for merged or for waiting helpers. A question asked during a turn shows once the turn ends. Esc stops a turn only when nothing else is open to close.

## Commits of the first version

Tokens, parts, sidebar, thread, dock, crew, crew map, phone, and the screens without a board. All are on `main`. The commits of the second version are at the top.

**Fixture.** `npm run fixture` copies this checkout to a temporary folder and starts a dev server there with the boards' threads. Stand-ins for Claude Code and Codex make threads really run, message each other and merge. It never touches your threads, files or Git history.

`npm run fixture -- 5310 cases` adds long titles, crews of one and ten, and a command of 20 lines. `empty` has no threads.

**Checks after each step**, from the brief: type check, lint and tests; screenshots at 1440 × 920 and 390 × 844 in light and dark; each beside its image in `screens/`, with every difference in spacing, size, color, corners and alignment fixed and compared again; long titles, one helper, 13, none, a plan of 20 steps, a helper with 20 goals, one with 2 actions and one with 2,000, an empty list and a 20-line command; only the keyboard, and Reduce Motion.

**The report at the end**: what each step built, screenshots, what differs from the design and why, what is left out for lack of data, and questions.

**The branch is in its own worktree**, `../adeptus-code-redesign`. Builders can merge only while the main checkout is on `main`, so switching it would stop them.

## Questions for Felipe

1. **Should the app read usage limits from Claude and Codex, to show when a plan is back?** Recommended: later, as its own feature.
2. **Can `/inbox` go?** It stays until he confirms.

Decided earlier: a commander hears how work it sent back went, and a helper in trouble doesn't count as Needs you.
