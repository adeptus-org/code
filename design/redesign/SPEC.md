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
| Dock | The box at the bottom of a thread: message box, question, approval, failure or merge |
| Tile | A 24px colored square behind an icon. It means the thread needs the person |

Use these words in the UI. Never show thread IDs, or text written only for an agent.

## 2. Boards

| Board | Shows |
|---|---|
| NextThread | Thread, sidebar, Changes panel |
| NextHover | Helper results in a thread, hover card on a sidebar row |
| NextMerge | A helper whose merge is blocked |
| NextApproval | Approval in the dock |
| NextCrew | Crew panel open on a commander |
| NextCrewMap | Crew map |
| NextHelper | Inside a helper, exchange between threads |
| NextDocks | Every dock state, both themes |
| NextIcons | One icon per state, both themes |
| NextPalette | Tokens, both themes |
| NextCraft | Corners, buttons, padding and optical centering |
| NextRules | The rules in sections 5 and 7, as a board |
| NextPhoneHome, Thread, Approval, Question, Merge, Changes, Details, New, Crew | Phone, 390 × 844 |

## 3. Color

Only the 14 tokens in `redesign.css`. No other hex value anywhere in the UI. Edges of buttons are calculated from a token, see 5.

- Moss (`accent`, `accent-text`, `accent-soft`, `on-accent`): the main action, what the person must answer, what went well, added lines, and Claude's thread icon.
- Rose (`fault`, `fault-soft`): what failed or was removed.
- Slate (`codex`): Codex's thread icon and its lane on the crew map. Nothing else.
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

**Color of a button.** One token in `--c`. The light top edge, dark bottom edge and pressed state are calculated with `oklab(from var(--c) ...)`. Use `oklab`, not `oklch`: with `oklch` the greys turn pink. Only buttons that commit to something get edges (Build, Stop, Commit, Approve, Merge). Toolbar icons, the model picker and Send are flat.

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
| Not merged | git-branch with x-circle-fill at its corner | rose tile |
| Checking and merging | git-merge-queue | neutral tile in the dock, bare elsewhere |
| Merged | git-merge | moss, bare |
| Waiting for another thread | hourglass | text3, bare |
| Crew button | workflow | text2 |

Every icon that carries meaning has a word beside it or an accessible label.

## 7. Screens and behavior

**Sidebar.** Groups in this order: Needs you, Working, Recent, Inactive. Needs you shows its count. A row is one line. A thread that needs the person gets a second line that says why, and a tile.

**Crew in the sidebar.** Helpers hang under their commander on a tree line. The crew moves as one block to the group of its most urgent member, so a helper is never listed away from its commander. Urgency: needs you, working, recent, inactive. The count beside "Needs you" counts threads, not crews. The crew opens by itself while anyone in it works or needs the person. Closed, the commander's row shows the most urgent state and the number of helpers. If the person closes or opens it, keep their choice.

**Toolbar.** Title, menu, space, crew button with the number of helpers (only in a crew), open beside, changes with its +/− count. In a helper, the title starts with its commander: "Ship the settings page › Theme switch". The first part goes to the commander. The chevron after the second part switches to another helper.

**Transcript.** Steps collapse into one grey sentence, such as "Read 2 files, searched, edited 1, ran 1 command", which opens to the full list. Model, plan and mode are not repeated in the transcript. Helper results are one card, "2 helpers finished", with a row per helper: icon, linked name, its last sentence, then Merged with the hash, or Not merged.

**Exchange between threads.** One card in both threads: the other thread's name and the time, then Asked and Answered, and a link to the same moment on the other side.

**Hover card.** Opens after 400 ms, or on keyboard focus, beside the row. It shows the last message, model and commander, changes, time and tokens, merge state, and Open beside and Copy link. It closes after 150 ms or with Esc. It never holds anything the person can't reach another way.

**Side panel.** One slot with two tabs, Crew and Changes. A thread without a crew has only Changes.

**Crew panel.** The commander and its helpers as a tree, each with its state and one line about what it is doing. Below, the messages between them, with sender, receiver and time. The button in its header opens the crew map.

**Crew map.** One lane per thread, commander first, time from left to right, a line for now. A lane leaves the commander where the helper was started and returns where it merged. Solid is working, dashed is waiting. The lane takes the agent's color. Numbered arrows are messages and match the list below. A lane name opens that thread. Give the graph a text description for screen readers. The list below holds the same messages, so nothing is only in the drawing. When a crew is too long for the width, scroll the graph sideways and keep the names in place.

**Dock.** The message box. Its button carries the mode (Plan, Build, Full) and its chevron changes it. Enter sends. While a turn runs, the button becomes Stop, and Esc stops. A question, an approval, a failure or a blocked merge takes the place of the message box, and a text field stays as its last row, with the word Send. Keys 1 to 3 pick an answer, only while no text field has focus.

**Approval.** The whole command, wrapped, never scrolled or shortened. Approve and "Don't run it" are the same button twice, side by side. Neither is filled.

**Merge.** A list of checks. The failing one is open at its first error. Then the merge with its state. "Fix it and merge" sends the error back to the helper.

**Phone.** The thread list is the home screen: a large project name, search on the right, "Start a thread" at the bottom. No drawer. In a thread: back with the count of threads that need the person, title with one line of state, and changes. In a helper, that line is "Helping" and its commander's name. Changes, Details and Crew are sheets over the thread; drag down, tap outside or press Close to dismiss. A long press on a row opens Details. A tap on the title of a thread in a crew opens Crew. New thread: write first, at 22px, then mode, model and effort.

**Accessibility.** Everything works with a keyboard, with a visible focus ring (2px `accent`, 2px away). Sheets and dialogs hold focus and give it back. Respect Reduce Motion. State is never shown by color alone.

## 8. What the crew needs from the data

- For each thread: the thread that started it, and when.
- For each helper: intervals of working and waiting, and which thread it waits for.
- The merge: state, time, hash, failed check and its first error.
- Each message between threads: sender, receiver, time, text, and the message it answers.

Show only what the app really records. Never invent a time, a state or a message to fill a board.

## 9. Not designed yet

Side by side view, dialogs, plan connection, step details, command palette, tablet and phones under 390px wide. Give them the new tokens, type, corners, buttons and icons. Keep their layout and behavior as they are.
