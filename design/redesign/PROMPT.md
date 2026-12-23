Implement the Adeptus Code redesign in this repo.

The design is in `design/redesign/`. Read these first, in this order:
1. `SPEC.md`, all of it. It wins over everything else.
2. `redesign.css`, for tokens and formulas.
3. The images in `screens/`. View every one. Start with NextPulse, NextMany, NextHealth, NextCommand, NextAsk, NextHelper, NextThread and NextDocks.
4. `boards/<name>.html`, when you need an exact size. They are static mockups, so port their values and don't paste their markup into the app.

## Before you write code

Read AGENTS.md, then find out how the app does each of these today: styling and themes, the thread list, the transcript, the message box, approvals and questions, the merge flow, how a thread starts and talks to other threads, and what is logged for each tool call.

Then write `design/redesign/PLAN.md` with:
- each board, the components it touches, and whether you change, replace or add them
- what section 8 of the spec needs that the app doesn't record today
- anything in the spec that conflicts with how the app works

Ask the oracle to review the plan. Then continue without waiting for me, except in the cases under "Stop and ask".

## Order of work

Work on a new branch, `redesign`. Make one commit per step, and keep the app working after each one.

1. Tokens, fonts, type, corners and icons. Replace old colors everywhere, so no hex value is left outside the token file.
2. Shared parts: button, split action button, icon button, tile, thread icon, dock frame, panel, sheet, hover card, pulse.
3. Sidebar, with crews as trees and the grouping rule. Write the grouping as a pure function and test it.
4. Thread: toolbar, transcript, helper results, Changes panel.
5. Dock: ready, working, question, approval, failed.
6. Commander only: take the message box out of helpers, add the bar, the chip and the "Passed on to" card, and send a helper's questions and approvals to its commander.
7. Health: turn the action log into pulse bars and one health word. Write both as pure functions and test each row of the health table.
8. Crew panel, then the crew view with Now and History, then the helper's own thread.
9. Phone.
10. The screens in section 9 of the spec: new styles only, same layout.

## Rules

- This is a redesign of the interface. Keep the app's behavior, routes, keyboard shortcuts and data, unless the spec changes them.
- Use the stack, patterns and libraries already here. `@primer/octicons` or its framework package is the only new dependency you may add without asking.
- Approve and "Don't run it" must look equal, and the whole command must be visible before anyone can approve it.
- Show only what the app really records. If data for the crew is missing, leave that part out and list it in PLAN.md. No fake data outside tests and fixtures.
- The person can only message a commander, or a thread without a crew. Block it on the server too, not only in the UI. Stop still works on a helper.
- Helpers may ask each other questions directly if the code allows it today. They never give each other orders.
- Health and progress are calculated, never guessed by a model. The commander writes only its plan, goals, orders and report.
- Draw one level of helpers. If the app allows deeper levels, keep the data and list the deeper helpers under the same commander.
- The dock replaces the Inbox. Remove the Inbox from the navigation, but keep its route and code until I confirm.
- Phone body text stays 13px, and text fields are 16px.

## Stop and ask me when

- a step needs a database migration, or a change to how agents run or to the commander's instructions. Bring all of these to me together, after PLAN.md, with what you propose for each
- the spec and the app conflict in a way that would remove a feature
- you want a color, a dependency or a screen the design doesn't have

Carry on with the steps that don't depend on the answer.

## Check your work

Create a development fixture with the same threads as the boards: a commander with four helpers (done, in circles, steady, waiting), an approval, a question, a failed turn and a finished thread. After each step from 3 on:

1. Run the type check, lint and tests.
2. Open the app and take screenshots at 1440 × 920 and 390 × 844, in light and dark.
3. Put each one beside its image in `screens/` and list the differences in spacing, size, color, corners and alignment. Fix them and compare again.
4. Test with long titles, one helper, 13 helpers, no helpers, a plan of 20 steps, a helper with 20 goals, an empty list, a helper with 2 actions, one with 2,000, and a command of 20 lines.
5. Use only the keyboard, and turn on Reduce Motion.

## When you finish

Reply with what you built per step, the screenshots, what differs from the design and why, what is left out for lack of data, and the questions you have for me.
