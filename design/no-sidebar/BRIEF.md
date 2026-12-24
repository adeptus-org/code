# No sidebar: the commander and its crew side by side

The next step after `design/redesign`. Date: December 23, 2026. Canvas: https://claude.ai/artifact/HQ7rrpJRLxiw3x7JGGR21a, page "No sidebar".

The person runs one commander per project. Helpers don't take messages, so a list of chats has almost nothing left to list. Without it, the commander's conversation and its crew fit on one screen.

`design/redesign/SPEC.md` still holds for everything this file doesn't mention: colors, type, buttons, icons, docks, the pulse and its cards, health, goals, Stop, History, merges and approvals. Use the parts that are built. Add no colors.

## Boards

Each is in `boards/` as HTML and in `screens/` as an image.

| Board | What it shows |
|---|---|
| NoSideNow | A project: the commander on the left, its crew on the right |
| NoSideHelper | A helper opens in the crew's place, and the commander stays |
| NoSideAway | In another project, when the first one needs the person |
| NoSideHistory | The History tab. Its rules are in `design/redesign/SPEC.md`, "History's lines" |
| NoSideTabs | The tabs by themselves, and every state they can have. Its rules are in `TABS.md` |
| NoSideHistoryYours, NoSideHistoryYoursDark | History with a real thread, only the right part |

To compare: `design/redesign/screens/NextPulse.png` is the same crew with the sidebar.

## How it works

**Top bar, 46px.** The tabs, a plus to open another one, and search on the right. The open tab and the page below it are one surface, see `TABS.md`. A resting tab has the commander's icon, its name and one short state in `text3`: the worst health in the crew ("1 in circles"), or else how many helpers work ("3 helpers"). When it needs the person, the tile that the sidebar uses takes the state's place. These boards show a tab per project. Felipe has since decided on a tab per thread.

**A tab's card.** Pointing at the tab of another project, or focusing it, shows what it asks, the whole command if there is one, and the commander's report. It has no buttons. The person approves inside the project.

**One surface, two parts**, 8px from the window, with a 1px line between them.
- *Left, 440px:* the job's title and menu, the commander's thread, and its dock.
- *Right, the rest:* the tabs Now, History and Changes, with the +/− lines at the end. The report is 17px. The columns of a row in Now are 16, 230, 248, the rest, 152 and 54, with 16px between them, so the pulse has 28 bars. "Based on" moves to the helper's line.

**A helper.** Opening one replaces the right part. It has "Crew" to go back, the helper's name with a switch to another one, its +/− lines and Stop. Under that are its pulse, goals and health, then its thread. It needs no bar at the bottom: the commander's message box is always there, and gets the helper's chip when a helper opens. The chip can be removed, and a message that is already being written stays as it is.

**The phone** stays as it is.

## Build it in two parts

**Part 1: one project.** The layout above, with a single tab. The app opens one project today, so this needs no new data. Keep today's layout as the default and put this one behind a switch, because the person works in this app every day. Remove the sidebar only when they say so.

**Part 2: several projects.** Tabs that work, each with its own state, and cards for the ones that aren't open. The app opens one project today, so first show a plan: how it finds and remembers projects, what runs for each, and how one page hears from all of them. **Wait for an answer before building it.**

## Not drawn yet: propose, then ask

1. **Other threads in the project.** Decided on December 23, 2026: each commander and each thread without a crew has a tab, whatever its age, and the title opens no menu. `design/redesign/PLAN.md` 117 to 126 and 130 to 134 has the rules.
2. **A thread without a crew.** Suggestion: Changes on the right, and no Now or History.
3. **A narrow window.** Both parts need about 1200px. Suggestion: below that, one part at a time, with a switch between Commander and Crew.
4. **Open beside.** The right part is now taken.
5. **When a job ends**, does the same commander take the next one, or does a new one start? Don't build anything that assumes either.

## Check

As in `design/redesign/PROMPT.md`: type check, lint and tests, and each screen beside its image at 1440 × 920, light and dark. Also a dock with a long command at 440px, 13 helpers, a plan of 20 steps, a long project name, and only the keyboard. Use the fixture, never the person's own threads.
