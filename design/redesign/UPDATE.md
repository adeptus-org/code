# Update, December 23, 2026: History shows the state in color

Until now a line's color said which agent ran it, so with Claude helpers everything was moss, and finished work looked like running work. Now the color is the state: moss works, rose broke, dots wait, and grey has ended. The rules are in `SPEC.md`, section 7, "History's lines".

## Boards that changed

| Board | What is new |
|---|---|
| NextHistory | Colors, marks on the lines, the key, and the groups Working and Earlier |
| NextPhoneHistory | The same on a phone |
| NextRules | One sentence in "History is one row per event" |

The layout without a sidebar has the same History. Its boards are in `../no-sidebar`: NoSideHistory has every state, and NoSideHistoryYours is a real thread, in light and in dark.

## What to change in the app

1. The color of a line comes from the state of each stretch, not from the agent.
2. What has ended turns grey, and its outcome is a mark at the end of the line. The icon before "Merged", "Finished", "Not merged", "Waiting" and "Stopped" goes, because the mark says it.
3. A running line stops at its own dot. Today it continues to the top.
4. Helpers at work have their own group on top, with what they do on a second line, so a long name and a long sentence no longer share one.
5. A quote is one line instead of two.

## What stays the same

- The rows, their order, their words and what they open. That includes the kinds of rows in `PLAN.md`, numbers 64, 65, 89 and 97.
- "Didn't finish" gets the mark and the color of a failure. Waiting for the person gets those of waiting.
- `PLAN.md`, number 75: lines hide with more than 6 helpers in a narrow pane. The marks then stand before the words, so the color isn't lost.
- Now, the pulse, health and Stop. Both changes from earlier today are built.
- Slate still marks Codex, in the thread icons. It is only gone from History's lines.
