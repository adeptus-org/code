# Adeptus Code redesign: spec

Order of authority when two sources disagree: this file, then `boards/*.html`, then `screens/*.png`.
Boards are static HTML. Open them in a browser and inspect them for exact sizes. The threads, times and file names in them are sample data.

## 1. Words

| Word | Meaning |
|---|---|
| Thread | One conversation with Claude Code or Codex |
| Commander | A thread that started other threads |
| Helper | A thread started by a commander |
| Crew | A commander and all its helpers |
| Pulse | A strip with one bar per action of a helper |
| Health | One of six words for how a helper is doing, always with its reason |
| Goal | A result the commander expects from a helper, written when it starts it |
| Plan | The commander's steps, who has each one, and which steps each is based on |
| Dock | The box at the bottom of a thread: message box, question, approval, failure or merge |
| Tile | A 24px colored square behind an icon. It means the thread needs the person |

Use these words in the UI. Never show thread IDs, or text written only for an agent.

## 2. Boards

| Board | Shows |
|---|---|
| NextThread | Thread, sidebar, Changes panel |
| NextHover | Helper results in a thread, hover card on a sidebar row |
| NextMerge | Inside a helper whose work isn't merged |
| NextApproval | Approval in the dock |
| NextCrew | Crew panel, beside the commander's thread |
| NextPulse | Crew view, Now tab: the plan, with a pulse per helper |
| NextMany | Crew view with 20 steps, 13 helpers and up to 20 goals each |
| NextHistory | Crew view, History tab |
| NextHealth | The six kinds of health |
| NextHelper | Inside a helper: read, stop, or message the commander |
| NextCommand | Telling the commander about one helper |
| NextAsk | A helper needs the person, so the commander asks |
| NextBar | What each kind of bar says when the person points at it, both themes |
| NextStop | Stopping one helper: the row, the bar and the card in every state, both themes |
| NextStopped | The commander's thread after the person stopped a helper |
| NextHelperStopped | Inside a helper that the person stopped |
| NextDocks | Every dock state, both themes |
| NextIcons | One icon per state, both themes |
| NextPalette | Tokens, both themes |
| NextCraft | Corners, buttons, padding and optical centering |
| NextRules | The rules in sections 5 and 7, as a board |
| NextPhoneHome, Thread, Approval, Question, Merge, Changes, Details, New, Crew, History, Helper | Phone, 390 × 844 |

## 3. Color

Only the 14 tokens in `redesign.css`. No other hex value anywhere in the UI. Edges of buttons are calculated from a token, see 5.

- Moss (`accent`, `accent-text`, `accent-soft`, `on-accent`): the main action, what the person must answer, what went well, added lines, and Claude's thread icon.
- Rose (`fault`, `fault-soft`): what failed, is stuck or was removed.
- Slate (`codex`): Codex's thread icon and its line in the history. Nothing else.
- Everything else is neutral. There is no orange or amber.
- Words on `accent-soft` use `accent-text` or `text2`, never `text3`, which is too faint there.

## 4. Type and size

- Allo for the UI, JetBrains Mono for code, paths, commands, hashes and +/− counts. Turn ligatures off in code (`font-variant-ligatures: none`), so `--` and `=>` show as typed.
- Body 13px, line height 1.5. Second lines, times and labels 11px / 16px. Weights 400, 500, 600.
- Text fields on the phone are at least 16px. Touch targets on the phone are at least 44px.
- Sidebar 272px. Side panel 372px. Toolbar 48px. Transcript at most 680px wide, dock at most 712px.

## 5. Corners, buttons, centering

**Corners.** Inner radius = outer radius − border − padding.
- Desktop: surfaces 18, everything inside 9. Phone: docks 24, everything inside 15. Sheets 24 on the top corners.
- Never go below half the outer radius. At twice the outer radius away, an element uses its own radius.

**Color of a button.** One token in `--c`. The light top edge, dark bottom edge and pressed state are calculated with `oklab(from var(--c) ...)`. Use `oklab`, not `oklch`: with `oklch` the greys turn pink. Only buttons that commit to something get edges (Build, Stop, Commit, Approve, Message the commander). Toolbar icons, the model picker and Send are flat.

**Padding of a button.** It depends on what sits at each end. Copy the formulas from `.fit`, `.ico` and `.tx` in `redesign.css`.

| | Desktop, 32px tall | Phone, 44px tall |
|---|---|---|
| Icon at the end | 6 | 12 |
| Text at the end | 13.1 | 18.2 |
| Gap between icon and text | 6.7 | 12 |
| Icon only | 32 × 32 | 44 × 44 |

A button that fills its row (`.wide`) centers its content instead.

**Centering.** An icon alone in a tile or a button is centered by the circle around it. Offsets at 16px, scale them with the icon:

| Icon | x | y |
|---|---|---|
| alert | 0 | −1.19 |
| git-merge | +0.82 | 0 |
| git-merge-queue | +1.0 | −0.61 |
| plus | +0.25 | +0.25 |
| kebab-horizontal | 0 | +0.5 |
| chevron-down | 0 | +1.12 |
| "Not merged" mark, at 14px | −1.93 | −1.64 |

In a line of text, icons are not moved.

## 6. Icons

GitHub Octicons, 16px set (`@primer/octicons`, MIT). The thread icon is the app's own: gear for a thread, goggles for a helper. Its source is `reference/thread-icon.html`; use the app's component if it already has one. It moves while the thread works, and stays still when the person has Reduce Motion on.

| State | Icon | Look |
|---|---|---|
| Question | question | moss tile |
| Approval | terminal | moss tile |
| Turn failed | alert | rose tile |
| Not merged | git-branch with x-circle-fill at its corner | rose, bare. No tile, because the commander handles it |
| Checking and merging | git-merge-queue | neutral tile in the dock, bare elsewhere |
| Merged | git-merge | moss, bare |
| Waiting for another thread | hourglass | text3, bare |
| Stopped by the person, in History and in the helper's thread | square-fill | text3, bare |
| Crew button | workflow | text2 |

Every icon that carries meaning has a word beside it or an accessible label.

## 7. Screens and behavior

**Sidebar.** Groups in this order: Needs you, Working, Recent, Inactive. Needs you shows its count. A row is one line. A thread that needs the person gets a second line that says why, and a tile.

**Crew in the sidebar.** Helpers hang under their commander on a tree line. The crew is listed in the group of its commander, so a helper is never listed alone. Only a commander, or a thread without a crew, can be in Needs you. Beside each working or waiting helper is a pulse of its last 12 actions, 58 × 16, with its health as an accessible label. A merged helper shows the merge icon instead, and a stopped one the word Stopped, 11px in `text3`. The crew opens by itself while anyone in it works. If the person closes or opens it, keep their choice.

**Only the commander takes instructions.** A helper has no message box, on any screen. In its place is a bar: "Only the commander gives [name] instructions", Stop, and Message the commander. A finished or stopped helper has no Stop. Message the commander opens the commander's thread with the helper's name as a chip in the message box and focus after it. The person can also add a chip by typing @. The commander decides what to do with the message. When it passes it on, its thread shows a card: Passed on to, the helper, the time, the exact words, and Waiting, Working on it or Done. The helper's thread shows the same words as a card from the commander, marked "From your message". If the commander can't read the message right away, show "Waiting for the commander" under it. Stop is the one thing the person does to a helper directly. See the next section.

**Stopping one helper.** See NextStop. The person can stop one helper while the rest of the crew keeps going.
- *Where.* In its row in Now, and in the bar of its own thread. Nowhere else: not in the sidebar, the crew panel, the hover card or a list on the phone.
- *When.* While the helper works or waits, for whatever reason. Not once it has finished, failed or stopped, and never for a step that the commander does itself.
- *What happens.* It stops right away, without a question first. Its goals, its files and its branch stay as they are. If it had asked for an approval, that request goes away. A helper that waits for its answer hears that none is coming.
- *The commander* is told that the person stopped it, and to leave it stopped until the person asks for it again. The person asks in a message to the commander.
- *The commander's thread* shows a card, "You stopped a helper", built like the card of helper results: the thread icon, the helper's name, "It stays stopped until you ask for it again.", then Stopped and the time. The row opens the helper. When several are stopped before the commander's next turn, they share one card, "You stopped 2 helpers".
- *The word* is Stopped everywhere, never in rose, because nothing broke. In Now it takes the place of the health, in `text2`, with "By you at 11:27" under it. It wins over every kind of health, also Off its brief. In History the helper gets a row, "Stopped by you", and its line ends there.
- *Stop on the commander* still stops the whole crew.

**A helper that needs something** asks its commander. The commander answers if it can. If it can't, it asks the person in its own dock and names the helper: "Run this command for Settings tests?" The commander never approves a command for the person. The answer goes back to the helper by itself. A failed check goes back to the helper first, with what the commander knows.

**Toolbar.** Title, menu, space, crew button with the number of helpers (only in a crew), open beside, changes with its +/− count. In a helper, the title starts with its commander: "Ship the settings page › Theme switch". The first part goes to the commander. The chevron after the second part switches to another helper.

**Transcript.** Steps collapse into one grey sentence, such as "Read 2 files, searched, edited 1, ran 1 command", which opens to the full list. Model, plan and mode are not repeated in the transcript. Helper results are one card, "2 helpers finished", with a row per helper: icon, linked name, its last sentence, then Merged with the hash, or Not merged.

**Exchange between threads.** One card in both threads: the other thread's name and the time, then Asked and Answered, and a link to the same moment on the other side.

**Hover card.** Opens after 400 ms, or on keyboard focus, beside the row. For a helper it shows the job, the pulse, the goals, model and commander, changes, time and tokens, health with its reason and what the commander did, and Open beside and Copy link. It closes after 150 ms or with Esc. It never holds anything the person can't reach another way.

**Side panel.** One slot with two tabs, Crew and Changes. A thread without a crew has only Changes. Crew shows the commander's report and a row per helper: name, health, pulse and goals, the least healthy first. The button in its header opens the crew view.

**Crew view.** Two tabs, Now and History.
- *Now* starts with the commander's report: two sentences at most, on who is fine, who isn't, and what it already did about it. It is rewritten when someone's health changes, not on every action. Below are the steps of the plan in order: the step, who has it, what it is based on, the pulse, the goals and the health. When the commander stepped in, its action is a line under that step. A step opens its helper.
- *Stop in Now* is the plain 32px button with the word Stop, at the right end of the row, centered on the pulse. It shows while the pointer is on the row, and while the row or the button has keyboard focus. Its place, 54px wide, is always kept, so nothing moves and no text is covered. For that, the rows are up to 1110px wide, in the columns 16, 264, 356, the rest, 164 and 54, with 20px between them. In the keyboard order it is the last stop of its row, and its label names the helper: "Stop Theme switch". While it is hidden it can't be clicked. On a screen without hover it isn't shown, so the person opens the helper and stops it there. After Stop, focus goes to the step in the same row.
- *History* has one row per event, newest at the top: started, asked, answered, not merged, sent back, merged, finished, waiting, stopped. A row says how long the work took and opens the turn behind it. The same failure several times in a row is one row with a count. See "History's lines".

**History's lines.** The color of a line is the state of the work, never the agent. What ended turns grey, so moss is only what works right now.

| State | Line | Mark at its newest end |
|---|---|---|
| Working | `accent`, 2.5px | A breathing dot, 9.5px, on a 17px disc of `accent` at 24% |
| Waiting, for anything | `text2`, 2.5px up to where the wait began, then dots, 2px with 6px between, to the top | A 13px ring, `text2` |
| Not merged, or failed | `fault`, 2.5px, from the failure until the commander sends the work back or the helper starts again. To the top when nobody has | A 15px disc, `fault`, with a cross |
| Merged, or finished | `text3` at 50%, 2px, and back to the commander | A 15px disc, `accent`, with a check |
| Stopped | `text3` at 50%, 2px. No way back to the commander | A 15px disc, `text3`, with a square |

- *One helper, several colors.* Each stretch keeps its own state. Once the work is sent back, the new stretch has the new state and everything before it turns grey, except a failure's rose. When the helper is done, only the marks and the rose stretches keep a color.
- *The commander's line* is `text3` at 80%, 2px. It is never moss, also while the commander works. Its dots, and those for a question or an answer, are 7px, `text3`.
- *A running line ends at its own dot.* It doesn't continue above it.
- *Two groups.* "Working" holds a row for each helper that works now, with its name, "47 min so far" in `accent-text`, and what it does on a second line. Everything else is under "Earlier". Without a helper at work, there are no group names.
- *The key* is one line above the list: the mark, a count and a word for each state that appears, such as "3 working, 4 done". It counts helpers, except "2 failed checks", which counts failures. Leave out a state with none.
- *Rows.* An outcome's mark is on the line, so the row only has the word. "Not merged" is in `fault`. Rows of the commander are in `text2`, weight 500, so what the helpers did stands out. A quote is one line, `text3`, then "…".
- Columns are 22px apart, 18 on a phone. A mark cuts the line under it with a 2px gap in the color of the surface.

**Pulse.** One bar per action, newest on the right, 4px wide with 5px between. All bars are centered on one line. Read: 28% of the height, `text3`. Change: 58%, `text2`. Check passed: 100%, `accent`. Check failed: 100%, `fault`. A change outside the brief: 58%, `text`. Waiting: one 2.6px dot per 20 seconds, `text3`, at most 10. Quiet: a flat `fault` line. Never draw a bar that isn't an action in the log. When the same check fails with the same error 3 times, underline that part and write "Same error 3 times". The strip has a text label with the health and its reason. New bars push the strip left; with Reduce Motion they just appear.

**One bar.** See NextBar. Pointing at a bar shows a small card above it that says what the action was.

| Bar | First line | Second line |
|---|---|---|
| Read | Read, and the file | Time, and how long it took |
| Change | Changed, the file, and its +/− lines | The same. Outside the brief, also "Its brief doesn't name this file" |
| Check | The command, then passed or failed. A failure adds its first error | The same. From the second time on, "3rd time with this error" |
| Another action | The command, at most two lines, then "…" | The same |
| Still running | The same line, in the present: "Running npm test" | "8 s so far" |
| Waiting | "Waiting for" and the thread | Since when, and how long |
| Quiet | "No action for 6 min" | Since when, and the last action |

- *Where.* In every large pulse: Now, the crew panel and the hover card. Not in the sidebar, where the bars are too thin to point at and the hover card has them larger. Not on a phone, where the helper's thread lists the same actions.
- *Target.* Each bar answers in its full 9px step and 4px above and below the strip, so there is no gap between two bars. A wait and a silence each answer as one piece. The bar in focus gets a `line` background.
- *Card.* At most 320px wide, `raised`, 1px `line`, radius 9, 6px above the target and centered on it. Keep it 8px from the edges of the window, and put it under the pulse when there is no room above. It covers what is near it and moves nothing.
- *Timing.* It opens after 100 ms, then follows the pointer from bar to bar without a delay. It closes at once, or with Esc. The pointer never lands on the card.
- *Click.* A bar opens the helper's thread at that action.
- *Keyboard.* The pulse is one stop. It starts at the newest bar, Left and Right move, Home and End go to the ends, and Enter opens the action. A screen reader hears the words of the card. In a row of Now the order is: the step, the pulse, the goals, Stop.
- *New bars.* While a card is open, it stays with its action as the strip moves left, and closes when that action leaves the strip.
- Show only what the log has. Leave out a missing duration or line count.

**Health.** Checked in this order, the first match wins:

| Health | What the app sees | What the commander does |
|---|---|---|
| Done | Merged | Nothing |
| In circles | The same check failed with the same error 3 times, with no pass between | Gives it new information, or takes over |
| Off its brief | It changed files its brief doesn't name | Asks why, or sends the work back |
| Quiet | Its turn is running, but no action came for 5 minutes | Asks what is happening, then restarts it |
| Waiting | It asked another thread for something and has done nothing since | Hurries the thread it waits for |
| Running low | It has used 80% of its context | Asks for a summary and starts a fresh helper |
| Steady | None of these | Leaves it alone |

Keep 3, 5 minutes and 80% in one settings file, because they will be tuned. A long command that is still running is not Quiet. The app works out health; the commander is told when it changes. Stopped isn't a health: it says what the person did, so it is shown instead of one.

**Progress** is goals done, "2 of 3 goals". Never a percentage.
- Up to 6 goals: one mark per goal, 14 × 6, 3px apart.
- More than 6: one bar, 65 × 6, filled in proportion, with the count beside it. It never gets wider.
- A click on the progress opens the goals under the row in three parts: Now (one), Next (at most 3), Just done (at most 2), and "See all 20 goals", which opens the full list in the helper's thread. One row is open at a time.
- The commander aims for 7 goals or fewer per helper. When a job needs more, it first considers splitting it between helpers.

**Long plans and big crews.** See NextMany.
- Up to 7 steps: show them all, as in NextPulse.
- More than 7: steps in progress stay open in plan order, in the shorter row of NextMany. Steps that are done fold into one line ("8 steps done, Steps 1 to 8"), and so do steps that haven't started. If done steps aren't next to each other, still use one line and leave out the numbers. The report starts with the count.
- A step that needs attention, or whose helper was stopped, is never folded.
- Sidebar and Crew panel: with more than 5 helpers, list the ones that aren't done, least healthy first and stopped ones last, and fold the rest as "8 done".
- If more than 12 helpers work at once, the page scrolls. The report stays at the top.

**Dock.** The message box. Its button carries the mode (Plan, Build, Full) and its chevron changes it. Enter sends. While a turn runs, the button becomes Stop, and Esc stops. A question, an approval or a failure takes the place of the message box, and a text field stays as its last row, with the word Send. Keys 1 to 3 pick an answer, only while no text field has focus.

**Approval.** The whole command, wrapped, never scrolled or shortened. Approve and "Don't run it" are the same button twice, side by side. Neither is filled.

**Merge.** A list of checks in the helper's thread. The failing one is open at its first error. Then the merge with its state. Below it, what the commander told the helper to do.

**Phone.** The thread list is the home screen: a large project name, search on the right, "Start a thread" at the bottom. No drawer. In a thread: back with the count of threads that need the person, title with one line of state, and changes. In a helper, that line is "Helping" and its commander's name, and its bar has two rows: the sentence, then Stop and Message the commander, both 44px high. That is where a phone stops a helper. The list and the Crew sheet have no Stop. Changes, Details and Crew are sheets over the thread; drag down, tap outside or press Close to dismiss. A long press on a row opens Details. A tap on the title of a thread in a crew opens Crew, with the tabs Now and History. New thread: write first, at 22px, then mode, model and effort.

**Accessibility.** Everything works with a keyboard, with a visible focus ring (2px `accent`, 2px away). Sheets and dialogs hold focus and give it back. Respect Reduce Motion. State is never shown by color alone.

## 8. What the crew needs from the data

- For each thread: the thread that started it, and when.
- The plan: steps, who has each one, and which steps or answers each is based on.
- For each helper: its brief, its goals and which are done, and the files its brief names.
- An action log for each helper: time, kind (read, change, check, other), the file or command, how long it took, the lines a change added and removed, and the result. For a failed check, its first error, so two failures can be compared.
- Which thread it waits for and since when, and how much of its context it has used.
- Who stopped a helper, the person or the commander, and when.
- The merge: state, time, hash, failed check and its first error.
- Each message between threads: sender, receiver, time, text, the message it answers, and the message from the person that caused it.
- The commander's report and its time.

Goals, plan, health and the report are probably new. The commander's own instructions must ask it to write the plan, the goals and the report. Show only what the app really records. Never invent a time, a state, a bar or a goal to fill a screen.

## 9. Not designed yet

Side by side view, dialogs, plan connection, step details, command palette, tablet and phones under 390px wide. Give them the new tokens, type, corners, buttons and icons. Keep their layout and behavior as they are.
