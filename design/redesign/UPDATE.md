# Update, December 23, 2026: stop one helper

A person can stop one helper without stopping its crew. The helper stops right away. Its commander is told to leave it stopped until the person asks for it again. The rules are in `SPEC.md`, section 7, "Stopping one helper" and "Stop in Now".

## Boards that changed

| Board | What is new |
|---|---|
| NextStop, new | Every state, light and dark: the row in Now (at rest, pointer, keyboard focus on the row, keyboard focus on Stop, after Stop, waiting), the bar in the helper's thread on desktop and phone (works, waits, stopped), and the card for one and for two helpers |
| NextStopped, new | The commander's thread after a stop: the card, and Stopped in the sidebar |
| NextHelperStopped, new | Inside a stopped helper: "You stopped this helper at 11:27", and a bar with only Message the commander |
| NextPhoneHelper, new | A helper that waits, at 390px, with Stop in its bar |
| NextPulse | Each helper that works or waits has a Stop in its row, drawn with the pointer on Theme switch. The rows are 1110px wide instead of 1060, to keep a place for it |
| NextMany | The same rows. Redirects has the pointer on it, and Translations is stopped, here and in the sidebar |
| NextHistory, NextPhoneHistory | Theme switch was stopped: a row "Stopped by you", and its line ends there |
| NextDocks | The bar without Stop is also the one for a stopped helper. Only its caption changed |
| NextRules | A new rule, "You can stop one helper". "Only the commander takes instructions" no longer says that Stop is only inside the helper |

`redesign.css` has the rules that show and hide Stop in a row.

## Two rules that replace earlier decisions

- A stopped helper says Stopped in Now, also when it is Off its brief. `PLAN.md`, number 92, has the second there.
- A helper that waits for another thread's answer has Stop in its bar, like one that works.

## What stays the same

- Colors, type, icons and buttons. Stop is the plain button that the bar already had, and the card is built like the card of helper results.
- Only the commander takes instructions. A helper still has no message box.
- Stop on the commander stops the whole crew.
- NextHelper: its bar already had Stop.
- NextPhoneCrew and NextPhoneHome: no Stop in a list.
- The crew panel, the hover card, health, the pulse, the goals and folding.
