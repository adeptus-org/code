# One branch per conversation, and what is on main

December 23, 2026. For the layout without a sidebar, with one tab per thread (`PLAN.md`, numbers 117 to 132). `design/redesign/SPEC.md` holds for everything else. No new colors.

With several conversations, the person can't tell what is finished, what is merged and what was left behind. There are two causes. Commanders all work in the main folder, so their changes mix. And every helper merges into main by itself, so a conversation gets there in pieces.

## The model

**Decided by Felipe: every conversation has its own worktree and branch.** That is a commander with its crew, or a thread without one, as soon as it may change files. No agent works in the main folder anymore. A conversation goes to main as a whole, in one merge.

**Not decided: where its helpers work. Ask before you build this part.**

| | A. All in the commander's worktree | B. Each builder in its own, from the commander's branch |
|---|---|---|
| Changes of the conversation | Seen at once | Seen when a helper's work is taken in |
| A half-written file | Breaks the checks of every other helper | Breaks only its own |
| Two helpers in one file | They overwrite each other | Git reports it |
| Stop or send back one helper | Its half work stays among the others' | Its work is apart |
| Merges | One, into main | One into main, and small ones into the conversation |

Felipe's idea is A. The design's recommendation is B, with one shortcut: helpers that only read, test or review work in the commander's worktree. The reason is in `PLAN.md`, part C: 4 of the 5 helpers that could be compared had changed files outside their brief, so a promise to stay apart doesn't hold. **In both, helpers never merge into main, and everything below is the same.**

**Merging into main.** When the crew is done, the app brings main into the branch and runs the checks there. If they pass, the conversation is "Ready to merge", and the person merges it. If they don't, or main has a conflict, the commander is told, and it is in its hands until it gives up.

## Boards

| Board | What it shows |
|---|---|
| NoSideMain, NoSideMainLight | The view of main: which conversations are on it |
| NoSideMainDone | A conversation that is over: its tab, its title and the card at its end |
| NoSideChanges | The Changes of one conversation: its branch against main |

## The view of main

**Where.** A fixed first tab, before the threads, with the branch's real name and "4 not on it". It can't be closed. When everything is on main it only has the name. The view is 1080px wide at most.

**The line.** The branch's name and a 2px `accent` line cross the page. **Above the line is not on main, below it is.** At its end: "3 merges not pushed", or nothing when there are none or the branch has no remote.

**Above the line**, one row per conversation with changes, or where somebody works or asks and nothing is changed yet, in two groups:
1. *Not on main, and waiting for you.* Ready to merge, asks something, stopped, or held back with nobody on it. Ready ones first, then the oldest. Nothing in this group moves by itself.
2. *On its way.* Somebody works on it, or waits for another helper.

**Below the line:** what was merged today, newest first, with the commit and the time. Earlier days fold into a line each. "Finished without changes" folds the conversations that had nothing to merge.

**A row** has a mark from History, the conversation and how far it is, where it stands and why, its +/− lines against main, and one button. It opens the conversation.

**The headline** is counted by the app, never written by an agent: "4 conversations aren't on main, and 3 of them wait for you." With none left: "Everything is on main."

**Buttons:**
- *Merge* merges it, after the checks ran again if main has moved. The button says "Merging" until it is done.
- *Pick up* opens the conversation with the focus in its message box. It sends nothing.
- *Answer* opens the conversation at its question. A command is approved there, never here.
- The row's menu has *Put away*, for work the person doesn't want. It leaves the view and the count, and the branch stays. A line at the end, "2 put away", brings it back.

## Changes

They belong to the conversation: its branch against main, committed or not. On top are the branch, how far it is ahead of and behind main, and "Merge into main", which is off until the conversation is ready, with the reason under it. Each file names the helper that changed it, or "2 helpers". Now a "+217 −15" always means this conversation.

## The tabs

How the tabs look is in `TABS.md`. A thread at work keeps its thread icon and its short state. **A thread where nobody works shows its mark in place of the icon, without words**, so its name has room:

| Mark | The conversation |
|---|---|
| Check | Is over: on main, or it had no changes |
| Ring | Is ready to merge |
| Cross | Was held back, or failed |
| Square | Was stopped |

The first that applies: cross, square, ring, check. A thread that asks the person something keeps its icon and its tile. The words are in the tab's label and its card. The menu of the threads has "Close the ones that are over". It closes only tabs with a check, and never one that needs the person.

## Inside a conversation

- **The title** has the mark and "On main" or "Ready to merge".
- **When it is merged**, the thread gets a card, "Merged into main" with the commit, built like the card of helper results, with a row for each helper and its lines, or "No changes". It comes from the app, not from an agent.
- **A helper says "Finished"**, in Now, History and its thread. "Merged" is only for the conversation, and is a row of its own in History, on the commander's line.
- **After the merge**, a new message starts from the newest main. The conversation then has changes again and moves above the line. Its earlier merge stays below.

## What is true, and how to know it

- **Ask Git, not the log.** Check that a merged commit is still in the branch, since a reset can take it away. If it is gone, the work isn't on main.
- **"Finished" is an agent's word. "On main" is a fact.** Never show a check on a tab for a conversation with changes that aren't on main.
- **What the person changes in the main folder is theirs.** The view shows it as one row, "Your changes in the main folder", with Commit. Never give it to a conversation.

## Before you build it

Write a plan and show it. It should say:
1. what happens to threads that work in the main folder today, and to helpers' worktrees that aren't merged. No work may get lost
2. how a new worktree gets its packages, its settings and a free port, and when it is removed
3. what the commander's instructions and tools say about merging today, and what changes
4. how much the checks slow things down, and which run when
5. what the app doesn't record yet: merges not pushed, what is put away, and merges from before this

Then small commits: the worktree for a conversation, the merge as a whole, Changes, the view of main, the tabs and the card. Until all of it works, keep the way it is today as the default.

## Check

Nothing merged, everything merged, 40 conversations, no remote. Main moved while a crew worked. A conflict. A commit taken off main by a reset. A server restart during a merge. A conversation that goes on after its merge. 1440 × 920 in light and dark, each beside its image, and only the keyboard. Use the fixture, never the person's own threads.

**The phone isn't drawn yet.**
