# Redesign plan

How `SPEC.md` lands in this app: what each board changes, what the app doesn't record, where the two disagree, and what each commit holds. `SPEC.md` wins over this file.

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
| NextCrew | New `CrewPanel` and `Crew` query | Add |
| NextHelper | Header; new `ExchangeCard` | Change and add |
| NextCrewMap | New `CrewMap` | Add |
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
| **Which thread a helper waits for** | **No.** An agent that needs another's work ends its turn and says so in words | Leave it out. No "Waits for Saved preferences" |
| Merge state, time and hash | Yes: `landed` | Use it |
| Failed check and its first error | Partly: the reason names the check and keeps the last 3,000 characters of its output, so the first error can be gone | Record the check and its first error as optional fields on new `landed` entries. For older ones, show the kept text without calling it the first error |
| **Which check is running, and how long each took** | **No** | While checking, list both checks without marking one as running. No times on checks |
| Message sender, receiver, time and text | The sender is an ID inside the prompt's text. Messages to a busy thread are joined into one prompt, without their times. A reply a person forwards has only the sender's name | Record an optional `from` list on new prompts, with each message's thread, turn, time and text. In old logs, name a sender only when the text has exactly one. No old log is rewritten |
| **The message it answers** | **No** | A commander's job and its result are already paired. Between other threads, a message shows with the only one that its turn sent back, as "Sent" and "Replied" (conflict 35). Anything else shows as a message of its own |

Also on the boards and not recorded, so left out:

- **When a usage limit resets** ("Codex is back at 16:40"): the sidebar footer, the phone's model list and the failure text. A failure shows the agent's own words.
- **What a thread in the sidebar is doing now** ("Testing"). The row says Working. The crew panel does show it, from the log, while it is open.
- **Changes per thread in the main checkout.** Those threads share one set of files, so their toolbar counts the checkout's changes, as the panel does. The hover card shows changes only for a helper with its own worktree.
- **"Open full diff"** in the Changes panel's header. The app has no page that shows only a diff. The panel shows each file's diff, and says so when it cut a long one.
- **A question's title and its explanation as two fields.** An agent writes one text, so the dock shows one.

## Where the spec and the app disagree

1. **Whose trouble is it?** The boards count a failed helper under Needs you even while its commander looks at it. Felipe decided that who can fix it decides. An approval is only his, so it shows at once. A failure or a blocked merge is the commander's first: the row keeps a rose mark without a tile, and moves to Needs you only once the commander and all its helpers have stopped. A helper's question always goes to its commander, never to him. The rule is `needOf` in `src/groups.ts`; `/inbox` keeps its own until it goes.
2. **"Merge into Ship the settings page."** Work is merged into the main branch, not into the commander. The dock says "Merge into main", with the real branch.
3. **"Add something while it works."** The server refuses a message during a turn. The field still takes a draft, which is kept, and its placeholder doesn't promise more. See question 3.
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
20. **While a thread works, Enter does nothing and the text stays as a draft**, since nothing sends it later yet (question 3). So the box says "Write your next message" where the board says "Add something while it works".
21. **A merge goes into a branch**, so the dock says "Merge into main", where the board names the commander. Merges from before this step don't say which branch.
22. **The dock can't tell which check runs now.** The checks run show a hollow dot and no "Running". Each shows "Passed" or "Failed" once the merge is decided.
23. **An approval keeps the line that says why it was held back**, such as "This deploys."
24. **"It resets at 16:40" is missing** from a usage limit, because no agent reports the time in a form the app keeps (question 4).
25. **"Fix it and merge" becomes "Try the merge again"** when there is nothing for the helper to fix. Both build, even if the helper last made a plan, and the commander hears the result.
26. **The crew's tab stays open when you follow a link in it**, unlike Changes, so a person can go through the crew. In a drawer, which covers the page, a link closes it. A link to a message opens the turn that it started, through `#turn-2` in the address.
27. **A helper's line says what its tool does**, such as "Editing theme.ts", or a command in the agent's own words. The boards' longer sentences, such as "Applying the theme before the first paint", aren't recorded.
28. **The crew panel lists messages sent to a thread, not jobs or results.** The tree already shows those. A message still waiting for a busy thread shows once that thread reads it.
29. **A focused message box has a thin moss line**, where SPEC.md asks every control for a 2px ring and the boards draw none. The message box has focus most of the time, so the full ring would always be there.
30. **A model's name, the crew's count and the tabs are weight 500**, as `redesign.css` sets it. The boards draw them at 400, because their style for buttons overrides it.
31. **A failed turn's reason shows only in the dock** while it is the newest turn. Once another turn follows, the transcript shows it.
32. **The crew map says "Waiting", not for whom**, since no agent records it (question 5). A lane is dashed whenever its thread waits: for background commands, for its helpers, for an answer, for the checks before a merge, or between two turns.
33. **The map has its own address, `?panel=map`**, so Back, a link and a page without JavaScript work. It counts "not merged" where the board says "needs you", since a held merge is the commander's to fix first.
34. **The line for now shows only while someone works or waits.** A finished crew ends at its last turn. The times under the map go from minutes to days, so that the crew fits in about the page's width.
35. **A pair of messages says "Sent" and "Replied"**, where the boards say "Asked" and "Answered". No log says whether a message is a question or answers one, and guessing from the words showed wrong pairs. A pair is one message that started a turn and the only message that turn sent back. Anything else shows as single messages.
36. **On a phone the title opens the details** of a thread without a crew, since a finger held on a row can't be found by a keyboard or a screen reader. In a crew it opens the crew, whose ⋯ button leads to the details.
37. **"Open a thread beside" is in the details on a phone**, where its button has no room in the header.
38. **Rename and Delete in the details open the thread's page**, whose dialogs do both. Cancel leaves you in the thread.
39. **The crew's sheet keeps the button for the map**, which the board doesn't show. It would be out of reach otherwise.
40. **A sideways phone gets the layout of a wide screen**, as before, with sizes for a finger. The sheets and the list as home are for screens up to 760px wide.
41. **Without JavaScript a phone keeps the ⋯ menu beside the title**, since a sheet needs JavaScript, and New thread shows the message box instead of the cards.
42. **In a split view on a phone** the tabs stand between the way back and the changes, and each thread keeps its own title row and menu.
43. **A helper on the right of a split view names its commander too.** The link opens the commander in the helper's place, or alone when it is already on the left.
44. **The palette's list of keys is hidden on touch screens**, and its highlighted row is grey like a menu's, since moss marks what the person must answer.

## Approving a command

- Every control in a question or an approval posts `answer` with the thread, the question and the command, never `reply`.
- The whole command shows, wrapped. When the dock is taller than the thread, the whole dock scrolls from its top. The buttons come after the command and never stick to the screen, so reaching them means passing all of it. This holds on phones and without JavaScript.
- If the message box had focus when the approval appears, focus goes to the dock's own text field, so a key being typed can't approve.
- A key counts only when it is pressed fresh, without a modifier, after that command has been on screen for a moment, with the whole command and its button in view, and in the focused pane.

## Which dock shows

The first that applies: working, then approval or question, failed, checking, not merged, and the message box, with a strip for merged or for waiting helpers. A question asked during a turn shows once the turn ends. Esc stops a turn only when nothing else is open to close.

## Commits

Each leaves typecheck, lint, tests and the app working.

1. **Tokens.** `src/tokens.css` is the only file with hex values, and a test checks that. Fonts, type scale, corners, and `src/icons.ts` from `@primer/octicons` (one SVG file per icon, since its main module puts every icon in the bundle).
2. **Parts.** Styles for button, split button, icon button, tile, dock frame, panel, sheet and hover card, over the controls `@adeptus/ui` already has. `src/parts.ts` holds only what those lack. Existing screens move to them where they already have the same control.
3. **Sidebar.** `src/groups.ts` with tests, then the rows, crew tree and hover card. Threads get the fields these need: why a turn failed, tokens and time worked.
4. **Thread.** First the data: `from` on prompts and the merge result of each turn. Then the toolbar, one-sentence steps, messages without agent text, helper results and the Changes panel with line numbers. The panel opens as a drawer below 1181px and in a split view, as today.
5. **Dock.** All the states, with the rules above. The "needs you" link to the Inbox goes away here, once the dock can answer. `/inbox` keeps working.
6. **Crew.** The `Crew` query, read again every few seconds while its panel is open, then the panel, helper title and exchange card. The crew button appears here.
7. **Crew map**, as a commit of its own.
8. **Phone.** List as home, header, sheets, long press, New thread. Every "New thread" link goes to `/?new=1`. "Connect your plans" and "Reopen last pair" stay on the list.
9. **The rest.** Split view, dialogs, plan connection, step details, palette, tablet and narrow phones get the new styles in their current layout.

**Fixture.** `npm run fixture` copies this checkout to a temporary folder and starts a dev server there with the boards' threads. Stand-ins for Claude Code and Codex make threads really run, message each other and merge. It never touches your threads, files or Git history.

`npm run fixture -- 5310 cases` adds long titles, crews of one and ten, and a command of 20 lines. `empty` has no threads.

**Checks after each step from 3 on**, from the brief: type check, lint and tests; screenshots at 1440 × 920 and 390 × 844 in light and dark; each beside its image in `screens/`, with every difference in spacing, size, color, corners and alignment fixed and compared again; long titles, one helper, ten, none, an empty list and a 20-line command; only the keyboard, and Reduce Motion.

**The report at the end**: what each step built, screenshots, what differs from the design and why, what is left out for lack of data, and questions.

**The branch is in its own worktree**, `../adeptus-code-redesign`. Builders can merge only while the main checkout is on `main`, so switching it would stop them.

## Questions for Felipe

None of these blocks a step: each has a default that changes nothing about how agents run.

1. **When you press "Fix it and merge", should the commander hear how it went?** Decided: yes. It comes with the dock, in step 5.
2. **Should a helper in trouble count as "Needs you" while its commander is still dealing with it?** Decided: no. See the first point above.
3. **Should a message sent during a turn wait and go out when the turn ends?** Recommended: yes, after the redesign. The server already queues messages between agents that way. Until then the text stays in the box as a draft.
4. **Should the app read usage limits from Claude and Codex, to show when a plan is back?** Recommended: later, as its own feature.
5. **Should a helper be able to say which thread it waits for?** It needs a new tool for agents. Recommended: only if the crew map feels incomplete without it.
