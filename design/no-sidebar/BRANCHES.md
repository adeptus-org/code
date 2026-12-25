# Plan: one branch per conversation

Felipe approved this on December 23, 2026, as the answer to "Before you build it" in `MAIN.md`. `MAIN.md` says what the person sees. This file says how it works underneath, and wins where the two differ.

## Decisions

1. **One worktree for the whole crew.** Since December 24, all helpers of a conversation work in its one worktree and commit on its branch. Those that need its files to stay still take turns. `CREW.md` has that decision, and "The line" below says how it works. Before that, each builder had a worktree and a branch of its own (option B). Such builders keep theirs, and are merged into the conversation's branch as before.
2. **Only the person merges into main.** No agent merges into main, commits in the main folder or pushes main by itself. The person pushes, or asks an agent to. There is no Push button yet.
3. **Tabs can be closed.** Closing hides the tab. Search and the view of main still find the conversation, and the tab comes back when it needs the person. This replaces 118 and 120 of `design/redesign/PLAN.md`.
4. **Changes shows both.** A commander shows its whole branch against main, with the helper's name on each file. A helper shows only its own changes.

## Old threads

- Nothing is moved: Claude Code finds a session only from the folder it began in. Threads from before finish the old way, with helpers that merge into main.
- Every new conversation gets its worktree and branch at its first message, also in Plan mode, since it can't move later.
- The view of main also lists unmerged work of old helpers. No worktree with uncommitted or unmerged work is ever removed by itself.

## A worktree

- **Packages:** a link to the main folder's `node_modules`. A conversation that changes packages gets a copy of its own, and after its merge the app says that the main folder needs `npm install`.
- **Settings:** tracked files are there. Ignored `.env*` files are copied.
- **Port:** the app gives each worktree a free one, tells the agent, and passes the DevTools address of that port, since `.mcp.json` always names 5176.
- **Removal:** 7 days after the merge, if it is clean and nobody works in it. A new message makes it again in the same place, from the newest main.
- **Files that git ignores:** what a tool makes again goes with the folder: `node_modules`, `dist`, `build`, `coverage`, caches and a few others, by name (`madeAgain` in `src/server/git/worktree.server.ts`). Any other ignored file that the main folder doesn't have with the same content keeps the folder after the 7 days. When the person deletes the thread, such files move to `.adeptus-code/kept/<thread>/`, and the server's log says so. The main folder having a folder of that name isn't enough, since `scratch/` can hold other notes there.
- **Commits on no branch:** a deleted thread's folder goes only once a branch has its commit. If none has, the server makes one, such as `builder/1234abcd-detached`.
- **A lock that an ended commit left behind** is cleared before the next turn, if no git runs in that folder.

## The line

- **Who waits:** builders, then testers, then reviewers. Within each, by the steps of the newest plan, and those without a step after them, in the order they were created. More work for a builder that has had a turn goes before those that haven't begun. Helpers in Plan mode only read and don't wait. Neither does a question from another helper, which starts a turn that only reads.
- **When the next one starts:** nobody works in the worktree, no builder's work is unfinished, and the worktree is on its branch, without an unfinished merge and with nothing uncommitted. What a commander left uncommitted keeps the line waiting. It is told once, and nothing of it is moved or committed.
- **A builder is done** when its work is committed and passes all checks. Its log keeps from which commit to which each of its turns went, so its work can be shown and undone by itself.
- **A stuck builder** failed three times, was stopped or didn't finish. Its commander can send it more work, which goes first, or call `set_aside`. That commits what is unfinished and takes back all of its commits in one new commit. If later commits changed the same lines, it changes nothing and says so.
- **Testers and reviewers:** the server compares the commit, the branch and the files before and after. The commander hears what differs. Nothing is deleted or restored.
- **While a helper works, or a builder is stuck,** the server refuses the commander's edits and the git commands that change that worktree. It can't see a file that a shell command writes in another way.
- **A restart** changes nothing in the line: it is read from the logs. A helper whose turn it cut off goes on by itself, in its place, in the same session and with its uncommitted work, once somebody opens the app. That isn't one of its three tries, and its commander hears only the end result. If restarts cut it off twice in a row without it having done anything in between, or five times without a commit or a goal, it counts as stuck and its commander is told. A helper that a person or its commander stopped stays stopped.
- **When the line stands still,** the conversation, the crew and each helper that waits say why and what to do.

## Tests and reviews

A job of the crew says when it starts: when the commander decides, once the builders are done, or before the merge. The server goes by that and by whether the job may change code, never by its name, so a job that a person adds works the same way.

- **A verdict:** a job that only reads and runs ends its turn with `verdict`, a pass or a fail and a sentence or two. The log keeps it with the commit that the helper started from. A turn without one is no pass, and its commander can ask the same helper for it. A job that changes code has no verdict: it passes when its work is finished.
- **After the builders:** once no builder works, waits or is stuck, and there is work of builders that hasn't passed, the commander is told to start those jobs. That comes with the last builder's result, so it takes no turn of its own. It is told once for the same work, and not at all when it did so by itself. Until the pass, the builder's step says "Waits for the test". The checks of the whole start only after it.
- **Before the merge:** once all of that passed and the server's checks pass too, the commander is told to start those jobs. "Ready to merge" comes after their pass. A pass still counts when the branch has only taken in main since. The server refuses to start such a job before the builders' work has passed.
- **What needs no test:** what the commander changes itself, and commits that only bring in main. A review covers all of the branch, so it is asked for again after a change of the commander.
- **After a fail** the commander sends the fix to the builder, and has the same helper check only that. After three fails in a row without a word from the person, the server refuses to start that job, and the person is asked, by the commander or else by the server.
- **While something is missing,** the conversation is held back and says "Not tested yet" or "Its test failed", also in the answer to a Merge. Turning the job off in Crew lifts it at once, and takes back a question about its fails.
- **Older conversations** wait for nothing until a builder is created that is newer than this. Only that builder's work and what follows counts.

## Merging and checks

| When | What runs |
|---|---|
| A builder's turn ends | Type check and tests, on the conversation's branch |
| The crew is done and the tests passed | Main is brought into the branch, then type check and tests |
| The person presses Merge | Nothing if neither main nor the branch has moved since, otherwise both again |

- The crew is done when the commander's turn is over, no helper works or waits, nothing is queued or asked, and its worktree is clean and ahead of main.
- When main conflicts or a check fails, the commander is told. After three failed tries the conversation is held back, and waits for the person.
- A conversation gets one merge commit on main, so main's history has a line for each, and one command undoes it. What was checked is what is merged.
- That commit's title is the name that the person gave the conversation, or else the title of its first own commit. Main's history can be public, so it never has their message, nor the branch, which is named after that.
- Two copies of the app can serve one repository. A merge may not rely on a lock inside one process alone. Making the merge commit and moving main is one step under a lock in git's folder, and that step asks first whether main has the branch already.
- Several conversations that the person merges together wait for each other, in the order they were asked for. Each is checked once, against the main it goes into, and says meanwhile that it waits. A new message takes one out of the line.
- After an edit of a server file, a dev server's new services wait until the old ones have ended, with what they were merging.
- The person can commit their own changes in the main folder while conversations work or merge. Only a turn that works in that folder itself, of an older thread, holds the commit up. The commit and the step of a merge that moves main wait for each other.
- The branch that a conversation goes into is fixed when it begins, and kept in git's config by the thread's ID, not with the branch, which an agent can rename. A merge into any other branch is refused. If nothing says the target any more, nothing is merged.
- A helper belongs to its conversation by that ID too. Another conversation can get the same branch name later, and never gets the work of the first one's helpers.
- No merge overwrites a file that git ignores, in the main folder or in a worktree. It is refused, with the names of the files. A file with the same content isn't in the way.
- The server notes each merge that it makes in a worktree until that is done. After a kill it undoes its own, and makes it again. One that an agent began stays the agent's.
- Pressing Merge on a conversation that was held back runs the checks again, without a turn, as long as nothing there is uncommitted.
- "Merged" and "unchanged" mean that it is over, so they are shown only when git has said so since the last turn, both branches are there, and no helper, also a deleted one, has work left on its branch.
- A conversation is shown as held back only when it is certain that nothing follows by itself. Until its checks start, or its commander hears why they failed, it is still worked on.
- An answer of git that failed says nothing about a conversation: it isn't kept, and git is asked again, less often the longer it fails. Only after ten seconds does the conversation say that git gives no answer.
- A helper's work is found by the commit that its worktree has, not by its branch's name. When it is deleted, a commit that the conversation doesn't have gets a branch with the helper's name.
- The tab of a merged conversation isn't closed with those that are over while a helper has work left, committed or not.
- With nothing of its own to merge but such work left, a conversation is held back, also after its merge, and says whose work it is and on which branch. That ends when the work gets in or the branch is deleted. The person can also put the conversation away.

## What the guard can't see

It reads the commands of an agent, not what they go on to do: `env -C`, `xargs`, aliases, `make` and scripts get past it. A commit on main that an agent made that way can't be told from one of the person: both have the same name and address, and git records nothing else. The one mark that git would keep, `GIT_REFLOG_ACTION`, breaks `git switch -` for the agent. So nothing is said afterwards.

## What gets recorded

The branch, the full commit of the merge, the two commits that the checks ran on, failed tries, "merge started", and "put away". After a restart the app asks Git whether a merge that had started is on main. Git also says what isn't pushed, as of the last fetch or push. Merges from before show as "On main, in 4 pieces". What commanders committed themselves then isn't assigned to anybody.

## Order

1. The worktree for a conversation, behind a switch that is off
2. The merge as a whole, with restarts, conflicts and resets
3. Changes
4. The view of main
5. The marks on the tabs, the fixed tab, closing tabs, and the card

Felipe turns the switch on when all of it works. The phone stays as it is.
