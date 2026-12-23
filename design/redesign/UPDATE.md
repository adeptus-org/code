# The design changed: update the redesign

You built, or are building, the first version of this design. `SPEC.md`, `boards/` and `screens/` in this folder are now the second version. Build on the work that exists. Don't start over, and don't redo what still matches.

## Read first

1. `PLAN.md`, which you wrote. The answers and decisions in it stand, unless this file or the new `SPEC.md` changes that exact point.
2. `git diff` of `SPEC.md`, then all of the new `SPEC.md`.
3. These images in `screens/`: NextPulse, NextMany, NextHealth, NextCommand, NextAsk, NextHelper, NextHistory, NextCrew, NextPhoneCrew, NextPhoneHistory, NextDocks, NextHover.
4. `PROMPT.md`, only for its sections "Rules", "Stop and ask me when" and "Check your work". They apply here too. Skip its order of work.

## What is different

- **The pulse is the crew view.** One bar per action, one health word, and goals done. It replaces the crew map. History, one row per event, is its second tab.
- **Only the commander takes instructions.** A helper has no message box, only Stop and "Message the commander". Block messages from the person to a helper on the server too.
- **Only commanders, and threads without a crew, can be in Needs you.** A helper's question or approval that needs the person shows in its commander's thread and names the helper. The approval rules in PLAN.md still hold in full: the whole command, the exact helper and command it is for, and no approval by an ordinary message.
- **Long plans fold.** See NextMany for 20 steps, 13 helpers and 20 goals.
- **"Fix it and merge" is not something the person presses in a helper.** The commander sends the work back. A person who wants to step in writes to the commander.

## Do this

1. Look at the branch and write down what is built, what is half built and what isn't.
2. Update `PLAN.md`: what stays, what changes, what goes, the new commits, and which of its numbered conflicts no longer apply. List every piece of data the new design needs that the app doesn't record, such as goals, the plan's steps, the commander's report, and what a helper waits for.
3. Stop and show me that list, with what you propose for each. Goals, the plan and the report change the commander's instructions, so I decide on them before you build them. Carry on with the parts that don't depend on my answer.
4. Build it in small commits, and check each one as `PROMPT.md` says.
5. When the crew view and History work, remove the crew map's code, its address and `NextCrewMap` from `boards/` and `screens/`. Send old links to the crew view.
