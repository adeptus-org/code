# The crew of a conversation

December 24, 2026. Asked for by Felipe: a new conversation opens at a place where he picks which helpers work on it and which model each one uses. It stands beside Now, History and Changes. No new colors.

It is called **Crew**. "Settings" would sound like the whole app, and "Strategy" is the plan, which is in Now.

## Decided with Felipe on December 24

These win over the rest of this file and over the boards.

- **One worktree for the whole crew, and one writer at a time.** In a conversation with a branch of its own, every helper works in the conversation's worktree, and no helper gets a second one. The row of the builder says "Writes the code."
- **Builders queue in the order of the plan.** Each starts from the finished work of the one before. The server holds the others back and starts the next one by itself. Parts that should run in parallel become conversations of their own, each with its commander, branch and tab.
- **A builder's work is committed before the next one starts**, so that each one's work can be seen, sent back or undone by itself. The server then runs the type check and the automatic tests. If they fail, the builder gets it back before the line moves on.
- **Helpers in Plan mode don't queue.** They only read, such as one that researches the code, and run beside a builder. Any number of them can work at once.
- **A builder that is stuck** holds up the line. The commander first tries to unblock it. If it can't, it commits the unfinished work and reverts it, so that the branch's history keeps it. It lets the next one go if that doesn't depend on it, and tells the person.
- **The tester runs once, when all the builders are done**, and not after each one. It takes a turn in the line too, since it needs files that stay still. This replaces "After each builder" everywhere, also as a choice for a job of your own: the choice is "After the builders". What the tester finds goes back to the builder, and the tester then checks only the fix.
- **The steps of the builders count as done** once that test has passed. The reviewer comes after it, before the merge.
- **Older conversations**, which work in the main folder, keep a worktree for each builder, so nothing unfinished lands on main.
- **The tester's model is always the one in the Crew tab.** Its menu has no "Commander decides", and a commander can't name another. At first it is Sonnet 5.6 at medium effort.
- **A model set for another job wins too** over one that the commander names. The helper starts on the set one, and the commander is told.
- **"Read and run" isn't Plan mode**, which has no browser and, for Codex, a read-only sandbox. The turn is in Build mode, without Claude's edit tools. For both agents the server compares the worktree before and after, and tells the commander which files changed. It deletes nothing.
- **Any number of helpers can work at once.** Felipe removed the limit of 3 on December 24, 2026.
- **The domain decides both the usual crew and a conversation's crew.** It keeps them in `domain.db` beside the threads folder. `crew.json` there and the conversation's own log have copies.

## Boards

| Board | What it shows |
|---|---|
| NoSideNew | A new conversation, which opens at Crew. It replaces number 126 of `PLAN.md`, which had no board |
| NoSideCrew | The same place while the crew works, with the menu of a model open |
| NoSideCrewJob | Adding a job of your own |

## How it works

- **A job is a rule for the commander.** It starts only helpers whose job is on, and each with the model and effort set here. The server enforces it when a helper is started. Words in a prompt aren't enough.
- **The person doesn't have to do anything here.** The usual crew is filled in, and the focus starts in the message box, so writing and pressing Enter is still all it takes.
- **The commander still decides** how many helpers it starts and what each one does.
- **A helper keeps its job name** beside its own name in Now, its card and its thread: "Settings form, Builder".

## The jobs

| Job | It may | It starts | At first |
|---|---|---|---|
| Commander | Everything it may today | With the first message | Always on, it has no switch |
| Builder | Change code, in its own worktree | When the commander decides | On |
| Tester | Read and run, in the commander's worktree | After each builder | On |
| Reviewer | Read and run, in the commander's worktree | Before the merge | Off |

- **The first time, every helper is on "Commander decides"**, so nothing changes until the person picks a model.
- **"After each builder"** means once its work is in the conversation's branch. Until a tester has passed it, the builder's step doesn't count as done. If the tester finds something, the commander sends the builder back. With several builders done at once, one tester may take them together.
- **"Before the merge"** means after the crew is done and before "Ready to merge".
- **A job that is off** isn't started. The commander does that work itself, or leaves it out and says so.
- **With Builder off** the commander builds alone.

## Models

- The menu has "Commander decides", then the models of the connected plans, then the effort. Beside a model that another job uses stands whose it is, such as "your builder", since a tester on another model than its builder sees other mistakes. Don't force it.
- The commander's model is the one in the message box. They are one setting, shown in two places.
- **A plan that ran out** says when it is back beside its models: "back at 16:40". If a job's model runs out while the crew works, the commander asks the person: wait, or use another one. It never changes the model by itself.
- **A model that is gone**, or a plan that isn't connected any more, shows in rose with "Not available", and that job goes back to "Commander decides".

## Changes while the crew works

A change counts for helpers that start from then on. Those at work keep their model until they are done, and the row says so: "Saved preferences, still on GPT-6.3 Astra". Under each job are its helpers, and each opens its thread. The commander hears about a change with its next message, not with a turn of its own, since that would use the plan.

## The usual crew

It belongs to the project and is the start of every new conversation. A change in a conversation counts for that one only. Once it differs, "Keep for new conversations" shows at the top right and makes it the usual one. Conversations that exist don't change.

## A job of your own

"Add a job" opens a form in the list: its name, what it does, its model, what it may do, and when it starts. What it does is given to the helper word for word. "Read and run" is enforced as Plan mode is, by the app. Pressing the name of a job opens the same form for it, with Delete for the person's own ones.

## The page

- Crew is the last of the four tabs. In a new conversation it is open, and the other three are off, since they have nothing yet. After the first message the page goes to Now, and from then on a conversation opens at Now.
- The list is 760px wide at most. Its columns are 20, the rest, 208 and 34, with 14px between them.
- The color of a job's icon is the agent of its model: moss for Claude, slate for Codex. It is dimmed while the job is off or the commander decides.
- A thread without a crew has the tab too. It says that the commander works alone until it starts somebody.
- The keyboard: Tab goes through the list row by row, the menu has the arrow keys and Esc, and a switch takes Space.
- The phone isn't drawn. Until then its new thread stays as it is and uses the usual crew.

## Before you build it

Show a short plan first. It should say how a helper is given its job, what happens to the model that a commander names today, how "Read and run" is enforced for Claude Code and for Codex, where the usual crew is kept, and how much the tester adds to a normal conversation in time and in the plan's usage, measured on a few real ones.

Then in small commits: the jobs and their models in the server, the Crew tab, the new conversation, "After each builder" and "Before the merge", and jobs of your own last.

## Check

Only Claude connected, only Codex, both. A plan that runs out in the middle. All jobs off. A tester that fails the same work three times. A change of model while two builders work. A server restart. A conversation from before this. A job with a long name and long words. 1440 × 920 in light and dark, each beside its image.
