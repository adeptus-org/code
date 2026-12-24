import { Match } from "effect"
import { byHealth, heldReason, tabsOf, type Crew } from "./groups"
import { planOut, withBack } from "./limits"
import type { Asked, Result } from "./prompt"
import type { Conversation, CrewView, HelperChanges, MainBranch, ThreadSummary } from "./threads"

// What the app says about a conversation with a branch of its own, and about the main branch.

const plural = (count: number, one: string) => `${count} ${count === 1 ? one : one + "s"}`
const firstLine = (title: string) => title.trim().split("\n")[0]!
/** Names in a sentence. */
const list = (names: ReadonlyArray<string>) => names.length < 2 ? names.join("") : names.slice(0, -1).join(", ") + " and " + names.at(-1)

/** Why nothing more is known of a conversation for a moment, between its last turn and its checks. */
export const unchecked = "It hasn't been checked yet."
/** Whether it only waits, for a plan that ran out or for a job of the crew, such as a test, that nobody has done yet. Nothing failed then. */
export const onlyWaits = ({ state, why, needs, limit }: Conversation) => state === "held" && (limit !== undefined || needs !== undefined && why === needs && holdOf(needs).why.endsWith(" yet"))
/** The plan that ran out, if a conversation waits for it, and when it is back. */
const planWords = ({ state, why = "", limit }: Conversation, now: number) => state === "held" && limit ? withBack(why, limit, now) : undefined
/** Whose work isn't in the conversation, and the branches that have it, if that is why it is held back. */
const leftOutOf = (why = "") => {
  const [, whose, on] = /^The work of (.+) isn't in this conversation\. It is on (.+?)\. Ask for it here/.exec(why) ?? []
  return whose === undefined || on === undefined ? undefined : { whose, on }
}
/** Why a conversation isn't ready, in a few words. `line` is what a failed check said. */
export const holdOf = (why = "It isn't ready"): { readonly why: string; readonly line?: string | undefined } => {
  const verdict = /^(Not [^.]+|.+? (?:hasn't done its part yet|failed(?: \d+ times in a row)?))\. ([^]*?) ?To go on without it, turn off /.exec(why)
  if (verdict) return { why: verdict[1]!, line: verdict[2] || undefined }
  // A path has dots of its own, so the sentence ends where one is followed by a space.
  const conflict = /^It conflicts with (\S+) in (.*?)\.(?:\s|$)/.exec(why)
  if (conflict) return { why: `Conflict with ${conflict[1]} in ${conflict[2]}` }
  const left = leftOutOf(why)
  if (left) return { why: "A helper's work isn't in it", line: `On ${left.on}: ${left.whose}` }
  const { why: words, line } = heldReason(why)
  return { why: words, line }
}

/** What the turns after one of the commander brought: what came back from its helpers, and whether the conversation was merged. */
export interface Since { readonly results: ReadonlyArray<Result>; readonly merged: boolean }
export const sinceOf = (later: ReadonlyArray<Asked>, began: number | undefined, merges: ReadonlyArray<{ readonly at: number }>): Since =>
  ({ results: later.flatMap((asked) => asked._tag === "Results" ? asked.results : []), merged: began !== undefined && merges.some(({ at }) => at >= began) })
/** What came first of a job that had to pass, once a helper with that job is done. */
export const resultFor = (job: string, { results }: Since, helpers: ReadonlyArray<Pick<ThreadSummary, "id" | "job">>) =>
  results.find(({ thread, cut }) => !cut && helpers.find(({ id }) => id === thread)?.job?.id === job)

/** Why no helper in the line of a crew can start and what the person can do about it, when nobody works on that. */
export const stillWords = ({ lead: { conversation, ask }, helpers }: Pick<CrewView, "helpers"> & { readonly lead: Pick<ThreadSummary, "conversation" | "ask"> }, now = Date.now()): string => {
  const line = helpers.find(({ inLine }) => inLine?.place === 1)?.inLine
  if (line === undefined || conversation === undefined || ["working", "checking", "merging"].includes(conversation.state)) return ""
  const before = helpers.find(({ id }) => id === line.thread)
  const asks = ask ? "The commander" : before?.ask ? `“${firstLine(before.title)}”` : undefined
  if (asks) return `${asks} asks you something. The helpers that wait go on once you have answered.`
  const limit = line.limit ?? before?.limit
  if (limit) return `${withBack(`The ${planOut(limit)}.`, limit, now)} ${limit.until === undefined ? "Tell the commander to try again, or which other model to use." : "The helpers then go on by themselves. To go on sooner, tell the commander which other model to use."}`
  if (line.why === "stuck") return `Nobody can start, because the work of “${firstLine(line.name)}” isn't finished. Tell the commander to have it go on, or to set that work aside.`
  if (line.why === "edits") return `Nobody can start: ${/^Its helpers can't start: ([^]+?)\.?$/.exec(conversation.why ?? "")?.[1] ?? "the commander's worktree isn't ready"}. Tell the commander to put that right.`
  return ""
}

const checkNames: Record<string, string> = { "npm run typecheck": "the type check", "npm test": "the tests" }
/** Why a conversation that can be checked again was held back, as sentences. What the server said is from then: by
 * now the person can have mended it. */
export const heldBefore = (why = ""): string => {
  const { command, line } = heldReason(why)
  const first = why.split(/\.(?:\s|$)|\n/)[0]!
  const conflict = /^It conflicts with (\S+) in (.*?)\.(?:\s|$)/.exec(why)
  if (command !== undefined) return `Last time ${checkNames[command] ?? command} ${/^`[^`]+` failed/.test(why) ? "failed" : "didn't finish"}.${line ? " " + line : ""}`
  if (conflict) return `Last time it conflicted with ${conflict[1]} in ${conflict[2]}.`
  return Match.value(first).pipe(
    Match.when("It has changes that aren't committed", () => "Last time it had changes that weren't committed."),
    Match.when("It has a merge that isn't finished", () => "Last time it had a merge that wasn't finished."),
    Match.when((first) => first.startsWith("Its worktree isn't on its own branch"), () => "Last time its worktree wasn't on its own branch."),
    Match.when("Git gives no answer", () => "Last time git gave no answer."),
    Match.when((first) => first.startsWith("The work of "), () => "Last time a helper's work wasn't in it."),
    // Its own words say what happened: it was stopped, its last turn failed, or it wasn't checked.
    Match.when((first) => /^(It was stopped|Its last turn failed|It hasn't been checked yet)$/.test(first), (first) => first + "."),
    Match.when("", () => "It wasn't ready before."),
    Match.orElse((first) => `This held it back: ${first}.`),
  )
}

/** How far a branch is from the main one, or nothing until git has said it. */
export const distance = ({ ahead, behind }: Pick<Conversation, "ahead" | "behind">, main: string) =>
  ahead === undefined ? "" : (ahead === 0 && !behind ? `Even with ${main}` : `${plural(ahead, "commit")} ahead of ${main}${behind ? `, ${behind} behind` : ""}`)

/** What the button says that has a conversation checked again. */
export const againText = ({ needs }: Pick<Conversation, "needs">) => needs === undefined ? "Check again and merge" : "Check again"
/** Whether the person can have the conversation that `lead` leads checked again, and merged if that passes. The
 * server refuses it while something isn't committed, which a conflict in the files is too, or while somebody
 * asks. It would leave out what a helper still has. Right after a turn the checks start by themselves. */
export const canCheckAgain = ({ conversation, ask }: Pick<ThreadSummary, "conversation" | "ask">, helpers: ReadonlyArray<Pick<ThreadSummary, "ask">>): boolean =>
  conversation?.state === "held" && conversation.head !== undefined && conversation.clean === true && Boolean(conversation.ahead) && conversation.left.length === 0
    // The checks don't help with what a job of the crew has still to say.
    && (conversation.needs === undefined || conversation.why !== conversation.needs) && (conversation.why !== unchecked || conversation.away === true) && [ask, ...helpers.map(({ ask }) => ask)].every((ask) => ask === undefined)
/** Whether the checks run again before the merge that the person asked for, because they had not passed. */
export const checksAgain = ({ state, tries, checkedAt }: Conversation) => state === "merging" && (tries > 0 || checkedAt === undefined)

/** Whether the person asked for its merge, and others are merged before it. The server says so in `why`. */
export const queues = ({ state, why }: Conversation) => state === "merging" && why !== undefined

/** Whether the merge can be pressed is in `state`, and for one that was held back in `again`. This says why it can't,
 * or what it will do. `left` are the names of the helpers whose work isn't in the branch. */
export const mergeWords = (conversation: Conversation, main: string, { files, crewed, left, again = false }: { readonly files: number; readonly crewed: boolean; readonly left: ReadonlyArray<string>; readonly again?: boolean }): string => {
  const { state, why, ahead, away, clean, needs } = conversation
  const hold = holdOf(why)
  const waits = state === "held" ? leftOutOf(why) : undefined
  const held = `${hold.why}.${hold.line ? " " + hold.line : ""}`
  // Its reason can be from before the edits that are in the way now.
  const edits = clean === false && !/^It (conflicts|has) /.test(why ?? "") ? " Its worktree also has changes that aren't committed." : ""
  const plan = planWords(conversation, Date.now())
  const next = Match.value(state).pipe(
    Match.when("working", () => ahead === undefined && why === undefined && files === 0 ? "Reading its branch…" : `You can merge once ${crewed ? "the crew" : "it"} is done.`),
    Match.when("checking", () => "The checks are running on its branch. You can merge once they pass."),
    Match.when("ready", () => "The checks passed on its branch."),
    Match.when("merging", () => queues(conversation) ? "It waits until another conversation is merged. Then the checks run again, and it is merged if they pass." : checksAgain(conversation) ? "The checks are running on its branch again. It is merged once they pass." : `It is being merged. If ${main} has moved, the checks run again first.`),
    Match.when("held", () => plan ? `You can't merge it yet. ${plan}` : again ? `The checks run again${needs === undefined ? ", and it is merged if they pass" : ""}. ${heldBefore(why)}` : needs !== undefined && why === needs ? `You can't merge it yet. ${why}` : waits !== undefined ? `You can't merge it yet. ${why}` : `You can't merge it yet. ${held}${edits}`),
    Match.when("merged", () => `Everything it changed is on ${main}.`),
    Match.when("unchanged", () => "There is nothing to merge."),
    Match.exhaustive,
  )
  return [
    ...(files ? [`${plural(files, "file")} changed by this conversation.`] : []), next,
    ...(left.length && waits === undefined ? [`Not in it: the work of ${list(left)}.`] : []),
    ...(away ? ["You put it away."] : []),
  ].join(" ")
}

/** Whose change a file is, by the names of the helpers. The commander's own have none. */
export const changedBy = (names: ReadonlyArray<string>) => names.length > 1 ? `${names.length} helpers` : names[0] ?? ""

/** Where a conversation with a branch of its own stands once nobody works on it, for its tab and its title. */
export interface Stands {
  /** `done` is only for one with nothing left to merge. */
  readonly mark: "fault" | "stopped" | "waits" | "done"
  readonly words: string
}
/** None while somebody works or asks, for a conversation that was put away, and for as long as git hasn't said
 * enough to be sure. A wrong mark would be worse than none. */
export const standsOf = ({ lead: { thread }, helpers, need, group }: Crew<{ readonly thread: ThreadSummary }>, main: string, now = Date.now()): Stands | undefined => {
  const { conversation, state } = thread
  if (conversation === undefined || conversation.away || group === "working" || need === "question" || need === "approval") return undefined
  if ([thread, ...helpers.map(({ thread }) => thread)].some(({ state }) => state === "running")) return undefined
  const { ahead, why, merges, loose } = conversation
  const over = conversation.state === "merged" || conversation.state === "unchanged"
  if (conversation.state === "working" || conversation.state === "checking" || ahead === undefined) return undefined
  if (conversation.state === "merging") return { mark: "waits", words: queues(conversation) ? "Waits to merge" : checksAgain(conversation) ? "Checking again" : "Merging" }
  const plan = planWords(conversation, now)
  if (plan) return { mark: "waits", words: plan.replace(/\.$/, "") }
  if (state === "failed") return { mark: "fault", words: "Its last turn failed" }
  if (state === "stopped") return { mark: "stopped", words: "Stopped" }
  if (conversation.state === "ready") return { mark: "waits", words: "Ready to merge" }
  if (conversation.state === "held") return why === unchecked ? undefined : { mark: onlyWaits(conversation) ? "waits" : "fault", words: holdOf(why).why }
  if (!over || loose === undefined) return undefined
  if (loose.length > 0) return { mark: "fault", words: "Not merged" }
  const newest = merges.at(-1)
  // Someone took its newest merge away, so what that brought is on no branch that the app knows. An earlier one
  // doesn't count: whatever was merged again after that is on the main branch.
  if (ahead > 0 || (newest !== undefined && newest.on !== true)) return undefined
  return { mark: "done", words: merges.length > 0 ? `On ${main}` : "Done, without changes" }
}

/** How many times in a row the server tells a commander what keeps its conversation from being merged. */
export const maxTries = 3
/** What it tells it. */
export const checkNote = (reason: string, tries: number) =>
  `Note from the server, not from the user: this conversation can't be merged into the main branch yet (try ${tries} of ${maxTries}).\n\n${reason}\n\n` +
  "Fix this in your worktree, or send it to the helper that built it, and commit what you change. " +
  `The server checks again once your turn is over and no helper works. After ${maxTries} failed tries it waits for the user.`

// ---------------------------------------------------------------- The view of main

type Health = NonNullable<ThreadSummary["pulse"]>["health"]["word"]
type Lines = { readonly added: number; readonly removed: number }

/** A conversation whose changes aren't on the main branch, or that is still at work and may make some. */
export interface Above {
  readonly thread: ThreadSummary
  readonly mark: "ready" | "works" | "fault" | "stopped" | "question" | "approval" | "done"
  /** How far it is. */
  readonly about: string
  /** Where it stands, and why. */
  readonly state: string
  readonly why: string
  readonly fault: boolean
  readonly lines: Lines
  readonly action: "merge" | "answer" | "pick" | undefined
  /** Whether its menu offers to check it again and merge it. */
  readonly again: boolean
  /** The thread that asks, if one does. */
  readonly asks: string | undefined
  /** Whether it can be put away: only one with a branch of its own. */
  readonly awayable: boolean
}
/** What came to the main branch. */
export interface Arrival extends Lines {
  readonly thread: ThreadSummary
  readonly words: string
  readonly commit: string
  readonly at: number
}
export interface MainView {
  readonly headline: string
  readonly waiting: ReadonlyArray<Above>
  readonly going: ReadonlyArray<Above>
  readonly today: ReadonlyArray<Arrival>
  /** Earlier days, the newest first. */
  readonly days: ReadonlyArray<{ readonly name: string; readonly words: string; readonly rows: ReadonlyArray<Arrival> }>
  readonly none: ReadonlyArray<ThreadSummary>
  readonly away: ReadonlyArray<Above>
}

const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0)
/** How many days ago it was. A day with a clock change is an hour longer or shorter. */
const daysAgo = (at: number, now: number) => Math.round((midnight(now) - midnight(at)) / 86_400_000)
export const clock = (at: number) => new Date(at).toTimeString().slice(0, 5)
const dayName = (at: number, now: number) => daysAgo(at, now) === 1 ? "yesterday" : new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(new Date(at).getFullYear() !== new Date(now).getFullYear() && { year: "numeric" }) })
/** `word` and when that was, such as "Asked at 11:19" or "Since yesterday, 18:40". */
const when = (word: string, at: number | undefined, now: number, today = "at ") =>
  at === undefined ? "" : daysAgo(at, now) <= 0 ? `${word} ${today}${clock(at)}` : `${word} ${dayName(at, now)}, ${clock(at)}`

/** Days after which merges are no longer folded one by one. */
const week = 7
const unwell: Partial<Record<Health, string>> = { "In circles": "is in circles", "Off its brief": "is off its brief", "Quiet": "is quiet", "Failed": "failed", "Not merged": "isn't merged", "Not finished": "isn't finished" }
const pieces = (count: number) => plural(count, "piece") + " of work"
const sum = (files: ReadonlyArray<Lines>): Lines => ({ added: files.reduce((total, { added }) => total + added, 0), removed: files.reduce((total, { removed }) => total + removed, 0) })

/** The headline. `own` and `away` aren't counted: the person's own changes, and what they put away. */
export const headlineOf = (main: string, { waiting, going, away, own }: { readonly waiting: number; readonly going: number; readonly away: number; readonly own: boolean }) => {
  const count = waiting + going
  if (count === 0) return own ? `Every conversation is on ${main}${away ? " or put away" : ""}, but your own changes aren't committed.`
    : away ? `Everything is on ${main}, except what you put away.` : `Everything is on ${main}.`
  const wait = waiting === 0 ? "" : count === 1 ? ", and it waits for you" : waiting === count ? `, and ${count === 2 ? "both" : "all"} of them wait for you` : `, and ${waiting} of them ${waiting === 1 ? "waits" : "wait"} for you`
  return `${plural(count, "conversation")} ${count === 1 ? "isn't" : "aren't"} on ${main}${wait}.`
}

/** What the remote doesn't have, as of the last fetch or push. Nothing without a remote. */
export const unpushedWords = ({ unpushed }: Pick<MainBranch, "unpushed">) =>
  !unpushed?.commits ? "" : `${unpushed.merges ? plural(unpushed.merges, "merge") : plural(unpushed.commits, "commit")} not pushed`

/** Sorts every conversation into what isn't on the main branch and what is. `builders` says which files changed and
 * what was merged, and `healthOf` how a helper does. */
export const mainView = ({ threads, builders, main, now, own = false, healthOf = ({ pulse }) => pulse?.health.word }: {
  readonly threads: ReadonlyArray<ThreadSummary>
  readonly builders: ReadonlyArray<HelperChanges>
  /** The branch's name. */
  readonly main: string
  readonly now: number
  /** Whether the main folder has changes that aren't committed. */
  readonly own?: boolean
  readonly healthOf?: (thread: ThreadSummary) => Health | undefined
}): MainView => {
  const changes = new Map(builders.map((each) => [each.thread, each]))
  /** What a helper changed that isn't merged. One that only tests has no `worktree`, and nothing to merge. */
  const unmerged = (thread: ThreadSummary) => {
    const found = changes.get(thread.id)
    return thread.worktree === undefined || found === undefined || found.merged !== undefined ? [] : found.files
  }
  const above: Array<Above & { readonly waits: boolean }> = [], away: Array<Above> = [], landed: Array<Arrival> = [], none: Array<ThreadSummary> = []

  for (const crew of tabsOf(threads.map((thread) => ({ thread })))) {
    const { thread } = crew.lead
    const helpers = crew.helpers.map(({ thread }) => thread)
    const { conversation } = thread
    const works = crew.group === "working"
    const asks = crew.need === "question" || crew.need === "approval" ? crew.need : undefined
    // In a conversation without a branch, each helper merges by itself, and what its commander commits is nobody's.
    const left = [...conversation ? [] : [thread], ...helpers].filter((helper) => unmerged(helper).length > 0)
    const lost = conversation?.merges.at(-1)?.on === false
    const done = helpers.filter((helper) => helper.state === "done" && helper.worktree?.state !== "held" && helper.ask === undefined).length
    const worked = helpers.filter(({ id }) => changes.get(id)?.pieces?.some(({ on }) => !on)).length

    if (conversation) for (const [index, merge] of conversation.merges.entries()) {
      if (merge.on !== true) continue
      const since = conversation.merges[index - 1]?.at ?? 0
      const count = helpers.filter(({ id }) => changes.get(id)?.pieces?.some(({ at = 0 }) => at > since && at <= merge.at)).length
      landed.push({ thread, words: pieces(Math.max(1, count)), added: merge.added ?? 0, removed: merge.removed ?? 0, commit: merge.commit.slice(0, 7), at: merge.at })
    }
    else {
      const merged = [thread, ...helpers].flatMap(({ id }) => changes.get(id)?.pieces ?? []).filter(({ on }) => on).sort((a, b) => (a.at ?? 0) - (b.at ?? 0))
      const last = merged.at(-1)
      if (last) landed.push({ thread, words: `On ${main}, in ${plural(merged.length, "piece")}`, ...sum(merged), commit: last.commit, at: last.at ?? thread.updated ?? 0 })
    }

    // Git is still read for it. It mustn't pass for "on main" meanwhile.
    const unknown = conversation !== undefined && conversation.ahead === undefined && !works && conversation.state === "working"
    // Its files are read a moment after a merge, and until then they are those from before it.
    const over = conversation?.state === "merged" || conversation?.state === "unchanged"
    // Somebody at work, or a question, counts before there is any change: a new conversation has none for a while.
    const changed = conversation === undefined ? left.length > 0
      : works || asks !== undefined || unknown || Boolean(conversation.ahead || conversation.added || conversation.removed || conversation.left.length || left.length || (!over && changes.get(thread.id)?.files.length))
    if (!changed) {
      if (conversation?.state === "unchanged") none.push(thread)
      continue
    }
    const lines = conversation && !over ? { added: conversation.added ?? 0, removed: conversation.removed ?? 0 } : sum(left.flatMap(unmerged))
    const names = [...new Set([...(conversation?.left ?? []).flatMap((id) => helpers.find((helper) => helper.id === id) ?? []), ...left])].map(({ title }) => firstLine(title))
    const resting = done === helpers.length
    /** It has done no work to count, such as one that only asked something. */
    const idle = conversation?.ahead === 0 && worked === 0 && !lines.added && !lines.removed
    const row = (mark: Above["mark"], state: string, why: string, action: Above["action"], fault = mark === "fault") => {
      const at = thread.updated
      const about = helpers.length > 0 && (works || !resting) ? `${done} of ${plural(helpers.length, "helper")} done`
        : works ? when("Started", thread.created, now)
        : (at === undefined ? "Done" : daysAgo(at, now) <= 0 ? `Done at ${clock(at)}` : `Done ${daysAgo(at, now) === 1 ? "" : "on "}${dayName(at, now)}`) + (idle ? "" : `, ${pieces(Math.max(1, worked))}`)
      return { thread, mark, about, state, why: lost ? `Its merge isn't on ${main} any more` : why, fault, lines, action, again: action === "pick" && canCheckAgain(thread, helpers), asks: asks && crew.from.id, awayable: conversation !== undefined, waits: action !== undefined }
    }
    const hold = holdOf(conversation?.why)
    const plan = conversation && planWords(conversation, now)
    const found = Match.value({ state: conversation?.state, asks }).pipe(
      Match.when(() => conversation !== undefined && queues(conversation), () => row("ready", "Waits to merge", "Another one is merged first", "merge")),
      Match.when(() => conversation !== undefined && checksAgain(conversation), () => row("ready", "Checking again", "It is merged once the checks pass", "merge")),
      Match.when({ state: "merging" }, () => row("ready", "Merging", `If ${main} has moved, the checks run again first`, "merge")),
      Match.when({ asks: "question" }, () => row("question", crew.from.ask?.question ?? "", when("Asked", crew.from.askedAt, now), "answer")),
      Match.when({ asks: "approval" }, () => row("approval", "Wants to run a command", when("Asked", crew.from.askedAt, now), "answer")),
      Match.when({ state: "ready" }, () => row("ready", "Ready to merge", conversation?.left.length ? `Without the work of ${list(names)}` : "The checks passed on its branch", "merge")),
      Match.when({ state: "checking" }, () => row("works", "Checking", "The checks run on its branch", undefined)),
      Match.when(() => works, () => {
        const ill = byHealth(helpers, healthOf).find((helper) => unwell[healthOf(helper) ?? "Steady"])
        const busy = helpers.filter(({ state, inLine }) => state === "running" && inLine === undefined)
        return row("works", "Working", ill ? `${firstLine(ill.title)} ${unwell[healthOf(ill)!]}` : busy.length === 1 ? `${firstLine(busy[0]!.title)} works on it` : busy.length ? `${plural(busy.length, "helper")} work on it` : "", undefined)
      }),
      Match.when(() => plan !== undefined, () => row("ready", plan!.replace(/\.$/, ""), when("Since", conversation?.limit?.since ?? thread.updated, now, ""), "pick")),
      Match.when(() => conversation === undefined || over, () => {
        const [first] = left
        const held = left.length === 1 && first?.worktree?.state === "held" ? holdOf(first.worktree.detail).why : undefined
        return row("fault", held ?? "Not merged", held ? firstLine(first!.title) : `The work of ${list(names)}`, "pick")
      }),
      Match.when(() => thread.state === "stopped", () => row("stopped", "Stopped", when("Since", thread.stopped?.at ?? thread.updated, now, ""), "pick")),
      Match.when(() => thread.state === "failed", () => row("fault", "Its last turn failed", thread.failure ?? "", "pick")),
      // Its turn is over, and its checks, or the turn that hears why they failed, are about to start.
      Match.when({ state: "working" }, () => row("works", "Working", "", undefined)),
      Match.when(() => conversation !== undefined && onlyWaits(conversation), () => row("ready", hold.why, hold.line ?? when("Since", conversation?.checkedAt ?? thread.updated, now, ""), "pick")),
      Match.orElse(() => row("fault", hold.why, hold.line ?? when("Since", conversation?.checkedAt ?? thread.updated, now, ""), "pick")),
    )
    if (conversation?.away) away.push(found)
    else above.push(found)
  }

  // Those that can be merged come first. Otherwise only when they were started counts, so nothing moves by itself,
  // and one that is checked again stays where it was pressed.
  const first = ({ action, thread: { conversation } }: Above) => Number(action === "merge" && !(conversation && checksAgain(conversation)))
  const waiting = above.filter(({ waits }) => waits).sort((a, b) => first(b) - first(a))
  const going = above.filter(({ waits }) => !waits)
  landed.sort((a, b) => b.at - a.at)
  const days = Map.groupBy(landed.filter(({ at }) => daysAgo(at, now) > 0), ({ at }) => Math.min(daysAgo(at, now), week + 1))
  return {
    headline: headlineOf(main, { waiting: waiting.length, going: going.length, away: away.length, own }),
    waiting, going, away, none: none.reverse(),
    today: landed.filter(({ at }) => daysAgo(at, now) <= 0),
    days: [...days].map(([ago, rows]) => ({
      name: ago === 1 ? "Yesterday" : ago > week ? "Earlier" : dayName(rows[0]!.at, now),
      words: plural(new Set(rows.map(({ thread }) => thread.id)).size, "conversation"), rows })),
  }
}

/** The rows that aren't on the main branch, as they stood when the pointer came to them. */
export type Places = Pick<MainView, "waiting" | "going">
/** Keeps every row in its place while the pointer is over them, so that a press can't hit another one than the person
 * saw there. What a row says still changes. One that left says where it went, and new ones come last. */
export const placed = (view: MainView, places: Places | undefined, threads: ReadonlyArray<ThreadSummary>, main: string): Places => {
  if (places === undefined) return view
  const rows = new Map([...view.waiting, ...view.going].map((row) => [row.thread.id, row]))
  const known = new Map(threads.map((thread) => [thread.id, thread]))
  const stay = (group: ReadonlyArray<Above>) => group.map((was): Above => {
    const { id } = was.thread
    const now = rows.get(id)
    rows.delete(id)
    if (now) return now
    const thread = known.get(id)
    const state = thread === undefined ? "Deleted" : thread.conversation?.away ? "Put away" : thread.conversation?.state === "unchanged" ? "Done, without changes" : `On ${main}`
    return { ...was, thread: thread ?? was.thread, mark: "done", state, why: "", fault: false, action: undefined, again: false, asks: undefined, awayable: false }
  })
  const waiting = stay(places.waiting), going = stay(places.going)
  const fresh = [...rows.values()].sort((a, b) => (a.thread.created ?? 0) - (b.thread.created ?? 0))
  return going.length > 0 ? { waiting, going: [...going, ...fresh] }
    : { waiting: [...waiting, ...fresh.filter(({ action }) => action !== undefined)], going: fresh.filter(({ action }) => action === undefined) }
}

/** The first of some names, and how many more there are. */
export const firstOf = (threads: ReadonlyArray<ThreadSummary>) => threads.length === 0 ? "" : firstLine(threads[0]!.title) + (threads.length > 1 ? `, and ${threads.length - 1} more` : "")
