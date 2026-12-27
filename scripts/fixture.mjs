// The app with the threads of the redesign's boards: `node scripts/fixture.mjs [port] [boards|cases|many|empty|main|main40] [branches]`.
// `cases` adds long titles, a crew of one and of ten, a long command and work that was held back. `many` adds 72 older ones, for 80 conversations. `empty` has no threads. `main` has the conversations of the
// boards about the main branch, each with real commits and a remote that doesn't have today's, and `main40` has 40 of them: use these two with `branches`. With `branches`, each new
// conversation gets its own worktree and branch, as with ADEPTUS_CODE_BRANCHES=1, and npm test passes at once. A Claude
// thread told to "commit notes.txt" commits that file, and one told to "give work" has a helper do so. Told to "line up", it
// starts two builders and a tester, each of which takes 20 seconds, with "line up a failure" the first one never passes the
// type check, and "set aside" takes that one's work out. Once a builder is done, "test it" and "review it" have it tested or
// reviewed with a pass, "fail the test" with a fail, and "test it silently" without either. "Keep failing" fails it three times
// in a row. 'Have "Design check" done' starts a helper for a job of your own of that name, which repeats the words it got for it: one that reads passes, and one
// that changes code commits a file. "Run out of Sonnet" has two builders on that model start, and its plan runs out in the middle of the first one's
// work, with one file committed and one not. Haiku, Opus, Claude and ChatGPT work too, "for 90 seconds" sets when the plan is back, and "for good" gives no time. The commander
// then asks you what to do: "wait", or a model it is to use. "Run out before the test" does it to a tester. "Disconnect ChatGPT" and "connect ChatGPT" end and start a login. A Codex thread told to "edit beside" has a helper work and then edits a file itself, which is refused. It copies this
// checkout to a temporary folder and runs a dev server there, so your threads, files and Git history
// are never touched. An edit of a server file, or `touch` of one in the copy, restarts the app's services, as a restart of the server does. Write "Ask me" to a Claude thread and it asks you a question. Edits in `src` here are copied over as you make them. Stand-ins take the place
// of Claude Code and Codex, so threads really run, merge and answer, without using a plan.
import { execFileSync, spawn } from "node:child_process"
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, watch, writeFileSync } from "node:fs"
import { connect } from "node:net"
import { tmpdir } from "node:os"
import { delimiter, dirname, join } from "node:path"

const source = join(import.meta.dirname, "..")
const port = process.argv[2] ?? "5310"
const set = process.argv[3] ?? "boards"
const home = join(tmpdir(), "adeptus-code-fixture-" + port)
const root = join(home, "adeptus-code")
const bin = join(home, "bin")
// Where the app looks by itself, so a server that loads its code again after an edit still finds them.
const threads = join(root, ".adeptus-code/threads")
// Another fixture on this port still serves from that folder.
await new Promise((resolve, reject) => {
  const probe = connect(Number(port), "localhost")
  probe.once("connect", () => { probe.destroy(); reject(new Error(`Port ${port} is in use. Give another one.`)) })
  probe.once("error", resolve)
})
rmSync(home, { recursive: true, force: true })
for (const folder of [root, bin, threads]) mkdirSync(folder, { recursive: true })

// ---------------------------------------------------------------- The project

const git = (cwd, ...args) =>
  execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@localhost", ...args], { cwd, encoding: "utf8" }).trim()
const files = git(source, "ls-files", "--cached", "--others", "--exclude-standard", "-z").split("\0")
for (const file of files.filter((file) => file && !file.startsWith("design/") && existsSync(join(source, file)))) {
  mkdirSync(dirname(join(root, file)), { recursive: true })
  copyFileSync(join(source, file), join(root, file))
}
// A copy that shares its blocks with the original, which APFS makes at once. In a builder's
// worktree node_modules is a link, and -H copies what it points to.
execFileSync("cp", ["-RHc", join(source, "node_modules"), join(root, "node_modules")])
git(root, "init", "-q", "-b", "main")
git(root, "config", "user.name", "Fixture")
git(root, "config", "user.email", "fixture@localhost")
if (process.argv[4] === "branches") {
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
  manifest.scripts.test = "node -e 0"
  writeFileSync(join(root, "package.json"), JSON.stringify(manifest, null, 2) + "\n")
}
git(root, "add", "-A")
git(root, "commit", "-q", "-m", "Fixture")

// ---------------------------------------------------------------- The threads

const now = Date.now()
const minutes = (count) => now - count * 60_000
// A builder's branch is named by the first part of its thread's ID, so that part differs.
const id = (n) => `f000${String(n).padStart(4, "0")}-0000-4000-8000-000000000000`
const opus = { mode: "build", model: "claude-opus-5-6", effort: "medium" }
const astra = { mode: "build", model: "gpt-6.3-astra", effort: "medium" }

let tools = 0
const tool = (at, name, detail, input, output = "", ok = true) => {
  const call = "fixture_" + ++tools
  return [
    [at, { _tag: "tool", id: call, name, detail, input: JSON.stringify(input, null, 2) }],
    ...(output === undefined ? [] : [[at + 1, { _tag: "tool-done", id: call, ok, output }]]),
  ]
}
const read = (at, path) => tool(at, "Read", path, { file_path: path }, "1\tcontents\n2\tmore")
const edit = (at, path, before, after) => tool(at, "Edit", path, { file_path: path, old_string: before, new_string: after }, "Edited.")
const bash = (at, command, output = "ok", ok = true) => tool(at, "Bash", command, { command }, output, ok)
const say = (at, text) => [[at, { _tag: "text-start" }], [at, { _tag: "text", text }]]
/** `cached` of its tokens came from the cache, which older logs don't tell. `hours` is work that took longer than the turn seems to. */
const done = (at, tokens = 12_000, cached = undefined, hours = undefined) => [[at, { _tag: "done", ok: true, ms: hours ? hours * 3_600_000 : at * 1000, turns: 3, tokens, ...(cached !== undefined && { cached }), cost: 0.12 }]]
/** One turn that began `ago` minutes ago. Each entry is `[seconds into the turn, event]`. */
const turn = (ago, text, choice, entries, more = {}) => [
  { at: 0, began: minutes(ago), event: { _tag: "prompt", text, ...more, ...choice } },
  { at: 0.5, event: { _tag: "start", provider: choice.model.startsWith("gpt-") ? "codex" : "claude", model: choice.model, session: crypto.randomUUID() } },
  ...entries.map(([at, event]) => ({ at, event })),
]
const write = (thread, title, ...turns) =>
  writeFileSync(join(threads, thread + ".jsonl"), [{ at: 0, event: { _tag: "title", text: title } }, ...turns.flat()].map((entry) => JSON.stringify(entry) + "\n").join(""))

const [lead, form, saved, theme, tests] = [1, 2, 3, 4, 5].map(id)
const header = "Message from another agent. Sender ID:\n"
const job = (text, from = lead) =>
  `${header}${from}\nDo this in your own thread. Your final reply returns to the sender when your turn ends, so don't also send it with send_message. You work in your own git worktree, on your own branch.\n\n${text}`
const message = (from, text) => `${header}${from}\nIf asked to reply, use send_message with thread set to the sender ID.\n\n${text}`
const helper = { forwarded: true, parent: lead, worktree: true }
const builder = { id: "builder", name: "Builder", may: "change" }
const tester = { id: "tester", name: "Tester", may: "read" }
/** The job of a helper that was given goals: its commander's step, what it has to reach and the files it may change. */
const given = (text, ago, step, goals, files = [], from = lead, job = builder) => ({ ...helper, parent: from, from: [{ thread: from, turn: 1, at: minutes(ago), text, step, goals, files, job }] })
/** The crew that a person set for a conversation. The server knows the rest of each job. */
const crewOf = (runs) => [{ at: 0, event: { _tag: "crew", jobs: [builder, tester, { id: "reviewer", name: "Reviewer", may: "read" }].map((job) =>
  ({ ...job, does: "", on: job.id !== "reviewer", starts: "commander", ...(runs[job.id] && { runs: runs[job.id] }) })) } }]
/** It marks the goals from `first` to `last` as reached, one a second. */
const reach = (at, last, first = 1) => Array.from({ length: last - first + 1 }, (_, i) => [at + i, { _tag: "goal", goal: first + i, done: true }])

// Oldest first: the server lists threads by when their files last changed.
if (set === "many") {
  const subjects = ["Fix the login redirect", "Speed up search", "Docs", "Move the avatar upload to a queue of its own", "Rename the build script", "Write release notes", "Retry failed webhooks", "Check contrast"]
  const day = (days) => days * 24 * 60
  // The third one is a commander, and the fifth still has a question, so it needs the person whatever its age.
  const [old, part] = [id(202), id(290)]
  write(part, "Part of an old crew", turn(day(79), job("Do the first part.", old), astra, [...say(20, "The part is done."), ...done(21), [22, { _tag: "landed", ok: true, commit: "4c1e9ab" }]], { ...helper, parent: old }))
  for (let i = 0; i < 72; i++) write(id(200 + i), `${subjects[i % subjects.length]}${i < subjects.length ? "" : " " + (Math.floor(i / subjects.length) + 1)}`,
    turn(day(80 - i), "Do it.", i % 3 ? opus : astra, [...(id(200 + i) === old ? [[1, { _tag: "child", thread: part }]] : []),
      ...(i === 4 ? [[8, { _tag: "ask", question: "Keep the old name as an alias?", recommended: "Yes", others: ["No"] }]] : []), ...say(9, "It is done."), ...done(10)]))
}
write(id(20), "Rename the build script",
  turn(6 * 24 * 60, "Rename the build script.", opus, [...edit(4, "package.json", '"bundle"', '"build"'), ...say(9, "The script is now called build."), ...done(10)]))
write(id(10), "Speed up the diff panel",
  turn(26 * 60, "The diff panel is slow with many files. Speed it up.", opus, [...read(3, "src/app.ts"), ...say(40, "The panel now draws only the open file."), ...done(42)]))
write(id(11), "Route Codex inbox replies",
  turn(31, "Queued replies go to the wrong thread. Fix it, and test it.", opus, [
    ...read(2, "src/turns.server.ts"), ...read(4, "src/helpers.test.ts"), ...tool(6, "Grep", "senders", { pattern: "senders" }, "src/turns.server.ts"),
    ...edit(12, "src/turns.server.ts", "const senders = []", "const senders = [...new Set(from)]\nconst first = senders[0]"),
    ...bash(18, "npm test", "77 passed"),
    ...say(24, "Queued replies now go to the thread that sent them. `route` takes the sender's ID, and `Inbox.verify` refuses one it doesn't know. The new test queues two turns and checks that each reply reaches its own thread.\n\n| Case | Before | After |\n| --- | --- | --- |\n| Reply to a running thread | Correct | Correct |\n| Reply to a queued turn | Wrong thread | Correct |\n| Unknown sender | Accepted | Refused |"),
    ...done(25)]),
  turn(29, "Good. Does a restart keep the sender too?", opus, [
    ...read(2, "src/turns.server.ts"),
    ...say(7, "Yes. The sender is written to the thread's log with the prompt, so it is still there after a restart:\n\n```ts\nconst queued = { prompt, from: turn.senderId }\nyield* append(thread.id, queued)\n```\n\nNothing else needs to change."),
    ...done(8)]))
write(id(12), "Upgrade Vite to the next major",
  turn(20, "Upgrade Vite to the next major version.", astra, [
    ...read(3, "package.json"),
    [40, { _tag: "failed", reason: "Codex reached its usage limit. Try again later." }]]))
write(id(13), "Migrate inbox store to SQLite",
  turn(18, "Migrate the inbox store to SQLite.", opus, [
    ...edit(20, "src/inbox.ts", "readFile", "query"),
    [50, { _tag: "ask", question: "Keep the old JSON files after the move? They take 40 MB, and nothing reads them afterwards.", recommended: "Keep them for a week, then delete them", others: ["Delete them right after the move", "Keep them for good"] }],
    ...say(55, "The new store is ready. One choice is left before I finish the move."), ...done(56)]))
write(id(14), "Publish the docs site",
  turn(15, "Publish the docs site.", opus, [
    ...bash(8, "npm run build", "Built."),
    ...bash(20, "npx wrangler deploy --config docs/wrangler.jsonc --env production", "Adeptus Code did not run this.", false),
    [20, { _tag: "ask", question: "This deploys.", command: "npx wrangler deploy --config docs/wrangler.jsonc --env production", recommended: "Yes, run it once", others: ["No, don't run it"] }],
    ...say(24, "The build is ready. The next step changes the live site, so it needs your approval."), ...done(25)]))
write(form, "Settings form",
  turn(21, job("Build the settings form, with labels and error messages."), opus, [
    ...edit(60, "src/settings.ts", "", "export const settings = {}"), ...say(640, "The form is built, with labels and error messages."), ...done(660, 412_000, 371_000),
    ...reach(600, 3), [668, { _tag: "landed", ok: true, commit: "4c1e9ab" }]].sort((a, b) => a[0] - b[0]),
  given("Build the settings form, with labels and error messages.", 21, "Build the form", ["Every field has a label", "Errors show next to their field", "It works with only a keyboard"], ["src/settings.ts"])),
  turn(9.8, message(theme, "What is the theme field called?"), opus, [
    ...tool(5, "mcp__adeptus-code__send_message", theme, { thread: theme, text: "It's \"theme\". It takes light, dark or system." }, "Sent."),
    ...say(8, "I told Theme switch what the field is called."), ...done(9, 38_000, 36_500), [9, { _tag: "landed", ok: true }]], { forwarded: true, from: [{ thread: theme, turn: 1, at: minutes(18) + 490_000, text: "What is the theme field called?", asks: true }] }))
write(saved, "Saved preferences",
  turn(20.9, job("Save the preferences between visits."), astra, [
    ...edit(300, "src/preferences.ts", "", "const key = \"adeptus-preferences\"\n\nexport const load = () => JSON.parse(localStorage.getItem(key) ?? \"{}\")\nexport const save = (preferences) => localStorage.setItem(key, JSON.stringify(preferences))"),
    ...reach(700, 2), ...say(835, "Preferences now survive a reload."), ...done(840, 29_000),
    [870, { _tag: "landed", ok: false, reason: "`npm run typecheck` failed:\n> code@ typecheck\n> adeptus sync && tsc --noEmit\n\nsrc/threads.ts(41,7): error TS2322: Type 'string' is not assignable to type 'Theme'." }]],
  given("Save the preferences between visits.", 20.9, "Save preferences between visits", ["A choice survives a reload", "Broken data falls back to the defaults", "The type check passes"], ["src/preferences.ts"])))
write(theme, "Theme switch",
  turn(18, job("Add the switch between light, dark and system. Apply the choice before the page paints, so it never flashes."), opus, [
    ...read(4, "src/app.ts"), ...read(6, "src/style.css"), ...read(8, "vite.config.ts"),
    ...tool(490, "mcp__adeptus-code__send_message", form, { thread: form, text: "What is the theme field called?" }, "Sent."), [490, { _tag: "asked", thread: form, at: minutes(18) + 490_000 }],
    ...say(500, "I asked Settings form for the field's name."), ...done(505, 1_150_000, 1_080_000), [505, { _tag: "landed", ok: true }]],
  given("Add the switch between light, dark and system. Apply the choice before the page paints, so it never flashes.", 18, "Switch between light, dark and system", ["The switch has three choices", "System follows the computer", "The page never flashes", "The theme stays after a reload"], ["src/theme.ts", "src/app.ts", "src/style.css"])),
  turn(9.6, message(form, "It's \"theme\". It takes light, dark or system."), opus, [
    ...edit(20, "src/theme.ts", "", "export const theme = \"system\""), ...edit(30, "src/app.ts", "a", "b"), ...reach(34, 2),
    ...say(40, "The switch now writes to that field. The form and the switch share it, so there is one place to change."), ...done(42, 94_000, 88_000),
    [60, { _tag: "landed", ok: true }]], { forwarded: true, from: [{ thread: form, turn: 2, at: minutes(9.8) + 5_000, text: "It's \"theme\". It takes light, dark or system.", answers: minutes(18) + 490_000 }] }))
write(tests, "Settings tests",
  turn(9, job("Test the settings page."), opus, [
    ...read(4, "src/app.test.ts"), ...reach(40, 1), ...say(50, "The tests for the form are in. A reload can't be tested before the saved preferences are merged."), ...done(52, 8_000),
    [80, { _tag: "landed", ok: true }]],
  given("Test the settings page.", 9, "Test that settings survive a reload", ["The form is tested", "A reload is tested", "Both run in under a second"], ["src/app.test.ts"], lead, tester)))
// The results of its helpers aren't listed as delivered, so the server starts the turn that gets them.
write(lead, "Ship the settings page",
  crewOf({ builder: { model: "sonnet", effort: "high" }, tester: { model: "claude-opus-5-6", effort: "high" } }),
  turn(24, "Build the settings page. Run in parallel what you can.", opus, [
    [90, { _tag: "plan", steps: [{ title: "Build the form", based_on: [] }, { title: "Save preferences between visits", based_on: [] }, { title: "Switch between light, dark and system", based_on: [1] }, { title: "Test that settings survive a reload", based_on: [1, 2] }, { title: "Check everything together", based_on: [1, 2, 3, 4] }] }],
    ...tool(100, "mcp__adeptus-code__create_thread", "Settings form", { title: "Settings form" }, "Started."), [101, { _tag: "child", thread: form }],
    ...tool(102, "mcp__adeptus-code__create_thread", "Saved preferences", { title: "Saved preferences" }, "Started."), [103, { _tag: "child", thread: saved }],
    ...tool(280, "mcp__adeptus-code__create_thread", "Theme switch", { title: "Theme switch" }, "Started."), [281, { _tag: "child", thread: theme }],
    ...tool(890, "mcp__adeptus-code__create_thread", "Settings tests", { title: "Settings tests" }, "Started."), [891, { _tag: "child", thread: tests }],
    [893, { _tag: "report", text: "The form is in and Theme switch is steady. Saved preferences failed the type check, so I'm looking at that error." }], ...say(895, "Three parts don't depend on each other, so I started a helper for each. The tests come after, once the form is in."), ...done(900)]))

const long = "Rewrite every settings screen so that a very long title, longer than any sidebar or toolbar, still reads well"
if (set === "cases") {
  /** A commander with `count` helpers that have all finished. */
  const crew = (first, title, count) => {
    const helpers = Array.from({ length: count }, (_, i) => id(first + i + 1))
    helpers.forEach((thread, i) => write(thread, i === 1 ? long : `Part ${i + 1}`,
      turn(40 - i / 100, job(`Do part ${i + 1}.`, id(first)), i % 2 ? astra : opus, [...say(20, `Part ${i + 1} is done.`), ...done(21), [22, { _tag: "landed", ok: true, commit: "4c1e9ab" }]], { ...helper, parent: id(first) })))
    write(id(first), title,
      turn(45, "Split this up.", opus, [...helpers.map((thread, i) => [i + 1, { _tag: "child", thread }]), ...say(30, "The work is split up."), ...done(31)]),
      turn(35, "Results from the threads you gave work to.", opus, [...say(4, "All parts are in."), ...done(5)],
        { forwarded: true, results: helpers.map((thread) => ({ thread, turn: 1 })) }))
  }
  crew(100, "A crew of ten", 10)
  crew(120, "A crew of one", 1)
  // Thirteen helpers: eight are done, and each of the others has another health.
  const [big, ...many] = Array.from({ length: 14 }, (_, i) => id(160 + i))
  const typecheck = (at, ok) => bash(at, "npm run typecheck", ok ? "ok" : `src/threads.ts(${at},7): error TS2322: Type 'string' is not assignable to type 'Theme'.`, ok)
  const [circles, quiet, low, links, two] = many
  const under = { ...helper, parent: big }
  const steps = [...Array.from({ length: 8 }, (_, i) => `Move screen ${i + 1}`), "Give the theme its own type", "Translate every label", "Clean up the branches", "Keep old links working", "Rename one label",
    ...["Remove the old screens", "Test every screen on a phone", "Check the contrast", "Write the guide", "Measure how fast it opens", "Update the screenshots", "Check everything together"]]
  const goals = (count) => Array.from({ length: count }, (_, i) => ["The labels are translated", "The dates follow the language", "Plurals read well", "Nothing is cut off at 390px, also in German with its long words"][i % 4] + ` (${i + 1})`)
  /** The job of the helper that does step `n`. */
  const does = (n, ago, count, files) => given(steps[n - 1] + ".", ago, steps[n - 1], goals(count), files, big)
  const work = [...read(2, "src/app.ts"), ...read(4, "src/style.css"), ...edit(9, "src/theme.ts", "a", "b"), ...read(14, "src/turn.ts"), ...edit(20, "src/theme.ts", "b", "c"), ...typecheck(26, true)]
  many.slice(5).forEach((thread, i) => write(thread, `Screen ${i + 1}`, turn(50 - i, job(`Move screen ${i + 1}.`, big), i % 2 ? astra : opus, [...work, ...reach(27, 3), ...say(30, "Moved."), ...done(31), [40, { _tag: "landed", ok: true, commit: "4c1e9ab" }]], does(i + 1, 50 - i, 3))))
  write(circles, "Theme types", turn(9, job("Give the theme its own type.", big), astra, [...work, ...[40, 70, 100].flatMap((at) => [...read(at, "src/threads.ts"), ...edit(at + 5, "src/threads.ts", "a", "b"), ...typecheck(at + 10, false)]), ...say(120, "The type check still fails."), ...done(121)], does(9, 9, 3)),
    turn(6, message(big, "The type is in src/theme.ts. Import it from there."), astra, [...read(3, "src/theme.ts"), ...say(6, "I'll use that."), ...done(7), [20, { _tag: "landed", ok: false, reason: "`npm run typecheck` failed:\nsrc/threads.ts(9,7): error TS2322: Type 'string' is not assignable to type 'Theme'.", checks: [{ command: "npm run typecheck", ok: false, error: "src/threads.ts(9,7): error TS2322: Type 'string' is not assignable to type 'Theme'." }] }]], { ...under, from: [{ thread: big, turn: 1, at: minutes(6), text: "The type is in src/theme.ts. Import it from there." }] }))
  write(links, "Old links", turn(8, job("Keep old links working.", big), opus, [...work, ...reach(27, 3), [30, { _tag: "asked", thread: low, at: minutes(7.5) }], ...say(30, "Redirects are in. I asked Asks first which branches still use the old links."), ...done(31), [40, { _tag: "landed", ok: true }]], does(12, 8, 4)))
  write(two, "Two actions", turn(11, job("Rename one label.", big), opus, [...read(3, "src/app.ts"), ...edit(6, "src/app.ts", "a", "b"), [9, { _tag: "halted", by: "person" }], [9, { _tag: "failed", reason: "Stopped." }]], does(13, 11, 1, ["src/labels.ts"])))
  write(quiet, "Two thousand actions", turn(10, job("Translate every label.", big), opus, [...Array.from({ length: 2000 }, (_, i) => i % 9 === 8 ? typecheck(i / 5, true) : i % 3 ? read(i / 5, "src/app.ts") : edit(i / 5, "src/app.ts", "a", "b")).flat(), ...reach(380, 12), ...say(401, "Every label has a translation."), ...done(402, 148_300_000, 145_900_000, 12.7)].sort((a, b) => a[0] - b[0]), does(10, 10, 20)))
  write(low, "Asks first", turn(8, job("Clean up the branches.", big), opus, [...work, ...say(27, "Every branch is on a list."), ...done(28)], does(11, 8, 7)),
    turn(7.4, message(links, "Which branches still use the old links?"), opus, [[4, { _tag: "ask", question: "Delete the old branches?", recommended: "Keep them", others: ["Delete them"] }], ...say(5, "I need an answer first."), ...done(6)], { ...under, from: [{ thread: links, turn: 1, at: minutes(7.5), text: "Which branches still use the old links?", asks: true }] }))
  write(big, "Move settings to the new design", turn(55, "Move every settings screen to the new design.", opus, [[0.8, { _tag: "plan", steps: steps.map((title, i) => ({ title, based_on: i < 8 ? [] : i === 19 ? Array.from({ length: 19 }, (_, n) => n + 1) : i === 14 ? [9, 11, 14] : [Math.max(1, i - 6)] })) }], ...many.map((thread, i) => [i + 1, { _tag: "child", thread }]), ...say(20, "Thirteen helpers work on it."), ...done(21)]),
    turn(10.8, "Note from the server: the user stopped a helper.", opus, [...say(3, "Two actions stays stopped. Nothing else needs its label."), ...done(4)], { forwarded: true, stops: [{ thread: two, at: minutes(11) + 9000 }] }),
    turn(5, "Results from the threads you gave work to.", opus, [...say(4, "Theme types goes in circles, so I told it where the type is."), [4.5, { _tag: "report", text: "8 of 20 steps are done and 5 are started. Theme types is going in circles, so I told it where the type is." }], ...done(5)], { forwarded: true, results: many.flatMap((thread) => [{ thread, turn: 1 }, { thread, turn: 2 }]) }))
  // Two of its helpers need an approval, one failed and one conflicts with main. The commander was told that one strayed.
  const [asks, browser, push, broke, conflict] = [140, 141, 142, 143, 144].map(id)
  const wants = (at, question, command) => [at, { _tag: "ask", question, command, recommended: "Yes, run it once", others: ["No, don't run it"] }]
  const part = { ...helper, parent: asks }
  write(browser, "Reload tests", turn(9, job("Test a reload in a real browser.", asks), opus, [wants(20, "This publishes a package.", "npm publish --access public"), ...say(24, "I can't go on without it."), ...done(25), [26, { _tag: "landed", ok: true }]], part))
  write(push, long, turn(8, job("Push the branch.", asks), astra, [wants(20, "This force-push replaces commits that are already pushed.", "git push --force origin settings"), ...say(24, "The push waits."), ...done(25), [26, { _tag: "landed", ok: true }]], part))
  write(broke, "Ran out", turn(7, job("Write the guide.", asks), astra, [...read(3, "README.md"), [40, { _tag: "failed", reason: "Codex reached its usage limit. Try again later." }]], part))
  write(conflict, "Conflicts", turn(6, job("Rename the page.", asks), opus, [...edit(3, "src/app.ts", "a", "b"), ...say(8, "Renamed."), ...done(9), [12, { _tag: "landed", ok: false, reason: "It conflicts with main in src/app.ts. The conflict markers are in its worktree." }]], part))
  write(asks, "A crew that needs you", turn(12, "Test and publish the settings page.", opus, [...[browser, push, broke, conflict].map((thread, i) => [i + 1, { _tag: "child", thread }]), ...say(5, "Four helpers work on it."), ...done(6)]),
    turn(5, "Results from the threads you gave work to.", opus, [...say(4, "I can't approve that for you. It publishes the package, and the other helpers don't need it."), ...done(5)], { forwarded: true, results: [browser, push, broke, conflict].map((thread) => ({ thread, turn: 1 })) }),
    turn(4, "Notice from the server, not from the user: one of your helpers needs you.", opus, [...say(4, "The rename needs that change, so I left it alone."), ...done(5)], { forwarded: true, notices: [{ thread: conflict, turn: 1, word: "Off its brief", reason: "Changed src/app.ts" }, { thread: broke, turn: 1, word: "Running low", reason: "83% of memory used" }] }))
  // A commander whose last turn failed, with a helper that was stopped after its work was held back.
  const [broken, held] = [150, 151].map(id)
  write(held, "Held then stopped", turn(14, job("Rename the menu.", broken), opus, [...edit(3, "src/app.ts", "a", "b"), ...say(8, "Renamed."), ...done(9), [12, { _tag: "landed", ok: false, reason: "It conflicts with main in src/app.ts." }]], { ...helper, parent: broken }),
    turn(12, job("Try again.", broken), opus, [...read(3, "src/app.ts"), [9, { _tag: "halted", by: "crew" }], [9, { _tag: "failed", reason: "Stopped with the thread that asked for it." }]], { ...helper, parent: broken }))
  write(broken, "A commander that failed", turn(15, "Rename the menu.", opus, [[1, { _tag: "child", thread: held }], ...say(5, "One helper does it."), ...done(6)]),
    turn(11, "Results from the threads you gave work to.", opus, [[4, { _tag: "failed", reason: "Claude Code reached its usage limit. Try again later." }]], { forwarded: true, results: [{ thread: held, turn: 1 }, { thread: held, turn: 2 }] }))
  // A helper whose commander was deleted, so the dock itself offers to merge what a check held back. The
  // sidebar shows the newest 50 threads, and with this one the set has as many.
  const failed = "src/threads.ts(41,7): error TS2322: Type 'string' is not assignable to type 'Theme'."
  write(id(152), "Held back alone", turn(14, job("Rename the menu.", id(999)), opus, [...edit(3, "src/app.ts", "a", "b"), ...say(8, "Renamed."), ...done(9),
    [12, { _tag: "landed", ok: false, reason: "`npm test` failed:\n" + failed, checks: [{ command: "npm run typecheck", ok: true }, { command: "npm test", ok: false, error: failed }] }]], { ...helper, parent: id(999) }))
  write(id(130), long, turn(12, long, opus, [...say(5, `${long}. `.repeat(6)), ...done(6)]))
  write(id(131), "Averyveryverylongtitlewithoutasinglespaceinitwhichcannotwrap", turn(11, "Try it.", astra, [[3, { _tag: "failed", reason: `${long}. `.repeat(4) }]]))
  const command = ["npx wrangler deploy \\", ...Array.from({ length: 18 }, (_, i) => `  --var SETTING_NUMBER_${i + 1}:value-${i + 1} \\`), "  --env production"].join("\n")
  write(id(132), "Deploy with twenty lines", turn(10, "Deploy it.", opus, [
    [20, { _tag: "ask", question: "This deploys.", command, recommended: "Yes, run it once", others: ["No, don't run it"] }],
    ...say(24, "It needs your approval."), ...done(25)]))
}
const onMain = set === "main" || set === "main40"
if (set === "empty" || onMain) for (const file of readdirSync(threads)) rmSync(join(threads, file))

if (onMain) {
  const midnight = new Date().setHours(0, 0, 0, 0)
  // Early in the day, the boards' morning hasn't been yet.
  const late = Math.max(0, 11.6 - (now - midnight) / 3_600_000)
  /** How many minutes ago it was `clock` o'clock, `days` before today. */
  const since = (clock, days = 0) => {
    const [hours, mins] = clock.split(":").map(Number)
    return (now - midnight) / 60_000 - hours * 60 - mins + days * 1440 + late * 60
  }
  const lines = (from, count, words) => Array.from({ length: count }, (_, i) => `// ${words} ${from + i}\n`).join("")
  const preferences = [`export const KEY = "adeptus-preferences"\n\nexport const load = () => JSON.parse(localStorage.getItem(KEY) ?? "")\n` + lines(1, 3, "To do"),
    `export const KEY = "adeptus-preferences"\n\nexport const load = (): Preferences =>\n  parse(localStorage.getItem(KEY)) ?? defaults\n\nexport interface Preferences { readonly theme: string }\nexport const defaults: Preferences = { theme: "system" }\nexport const parse = (text: string | null): Preferences | undefined => text ? JSON.parse(text) : undefined\n` + lines(1, 25, "What a preference means")]
  /** Each conversation: when it began and was done, the files of its helpers, and what became of it. A file is
   * `[path, added, removed]`. */
  const all = [
    { n: 401, title: "Tidy the test helpers", at: ["15:02", "15:48"], days: 1, crew: [["Test helpers", ["src/kept/helpers.ts", 40, 22]]], merged: "15:50" },
    { n: 402, title: "Shorter build output", at: ["16:10", "16:31"], days: 1, own: ["src/kept/output.ts", 12, 30], merged: "16:33" },
    { n: 403, title: "Faster first load", at: ["08:55", "09:45"], crew: [["Split the bundle", ["src/kept/load.ts", 60, 40]], ["Preload fonts", ["src/kept/fonts.ts", 30, 27]], ["Cache the list", ["src/kept/cache.ts", 32, 20]], ["Measure it", ["src/kept/measure.ts", 20, 10]]], merged: "09:47" },
    { n: 404, title: "Keyboard order in search", at: ["10:20", "10:56"], own: ["src/kept/search.ts", 38, 6], merged: "10:58" },
    { n: 405, title: "Shared design system", at: ["09:50", "11:04"], crew: [["Tokens", ["src/kept/tokens.ts", 180, 151]], ["Buttons", ["src/kept/buttons.ts", 236, 200]], ["Menus", ["src/kept/menus.ts", 100, 100]]], merged: "11:06" },
    { n: 411, title: "Speed up the diff panel", at: ["17:55", "18:40"], days: 1, crew: [["Draw only the open file", ["src/diff.ts", 64, 12]]], conflict: "src/diff.ts" },
    { n: 412, title: "Route Codex inbox replies", at: ["10:52", "11:25"], crew: [["Keep the sender", ["src/kept/route.ts", 30, 4]], ["Test the route", ["src/kept/route.check.ts", 15, 2]]], ready: true },
    { n: 413, title: "Migrate inbox store to SQLite", at: ["10:40", "11:19"], crew: [["The new store", ["src/kept/store.ts", 150, 38]], ["Move the messages", ["src/kept/move.ts", 60, 0]], ["Test the move", undefined]], ask: "Keep the old JSON files?" },
    ...["Compare two test runners", "Why the log grows", "Read the new API", "Check the contrast", "Test on a phone"].map((title, i) => ({ n: 421 + i, title, at: ["10:0" + i, "10:1" + i] })),
    ...(set === "main40" ? Array.from({ length: 26 }, (_, i) => ({ n: 440 + i, title: `Conversation number ${i + 1} of many`, at: ["07:" + (10 + i), "08:" + (10 + i)], days: i % 6, own: [`src/kept/many-${i}.ts`, 10 + i, i], ...(i % 3 === 0 ? { ready: true } : i % 3 === 1 ? { merged: "08:" + (11 + i) } : { stopped: true }) })) : []),
  ]
  const settings = { title: "Ship the settings page", n: 1, crew: [
    ["Settings form", ["src/settings/form.tsx", 84, 6], ["src/settings/schema.ts", 28, 2]], ["Saved preferences", ["src/preferences.ts", 31, 4]],
    ["Theme switch", ["src/theme.ts", 26, 3]], ["Settings tests", ["tests/settings.test.ts", 48, 0]]] }
  const filesOf = ({ own, crew = [] }) => [...(own ? [own] : []), ...crew.flatMap(([, ...files]) => files.filter(Boolean))]
  const put = (cwd, path, text) => { mkdirSync(dirname(join(cwd, path)), { recursive: true }); writeFileSync(join(cwd, path), text) }
  // What the conversations take away is there first.
  for (const [path, , removed] of [...all, settings].flatMap(filesOf)) if (removed > 0) put(root, path, path === "src/preferences.ts" ? preferences[0] : lines(1, removed, "Before"))
  git(root, "add", "-A")
  git(root, "commit", "-q", "-m", "What there was before")
  const change = (cwd, [path, added]) => {
    put(cwd, path, path === "src/preferences.ts" ? preferences[1] : lines(1, added, "After"))
    git(cwd, "add", "-A")
    git(cwd, "commit", "-q", "-m", "Change " + path)
  }
  const place = (thread) => join(root, ".adeptus-code/worktrees", thread)
  const open = (thread, name, target, leads) => {
    git(root, "worktree", "add", "-q", "--no-track", "-b", name, place(thread), target)
    git(root, "config", `branch.${name}.target`, target)
    if (leads) git(root, "config", `branch.${name}.thread`, thread)
    execFileSync("ln", ["-s", join(root, "node_modules"), join(place(thread), "node_modules")])
  }
  /** A merge as the server makes it, and the event that tells of it. */
  const land = (cwd, name, target) => {
    const base = git(cwd, "rev-parse", "HEAD")
    git(cwd, "merge", "-q", "--no-ff", "-m", `Merge branch '${name}' into ${target}`, name)
    return { _tag: "landed", ok: true, commit: git(cwd, "rev-parse", "--short=7", "HEAD"), base }
  }
  const slug = (title) => title.toLowerCase().match(/[a-z0-9]+/g).join("-")
  const make = ({ n, title, at: [from, to] = ["00:00", "00:00"], days = 0, own, crew = [], merged, conflict, ready, ask, stopped }, ago = since(from, days)) => {
    const thread = id(n), branch = slug(title), long = Math.max(1, (since(from, days) - since(to, days)) * 60)
    open(thread, branch, "main", true)
    const cwd = place(thread)
    if (own) change(cwd, own)
    const helpers = crew.map(([name, ...files], i) => {
      const child = n === 1 ? id(2 + i) : id(n * 10 + i)
      const part = { ...helper, parent: thread, conversation: branch, from: [{ thread, turn: 1, at: minutes(ago) + 5000 + i, text: name + ".", goals: ["It is done"], step: name }] }
      const makes = files.filter(Boolean)
      if (makes.length === 0) {
        write(child, name, turn(ago - 1, job(name + ".", thread), opus, [...read(2, "package.json"), [40, { _tag: "halted", by: "person" }], [40, { _tag: "failed", reason: "Stopped." }]], part))
        return child
      }
      const mine = "builder/" + child.slice(0, 8)
      open(child, mine, branch, false)
      for (const file of makes) change(place(child), file)
      const event = land(cwd, mine, branch)
      if (n !== 1) git(root, "worktree", "remove", "--force", place(child))
      write(child, name, turn(ago - 1, job(name + ".", thread), n !== 1 && i % 2 ? astra : opus, [...makes.flatMap(([path], i) => edit(5 + i, path, "a", "b")), ...say(long - 90, "It is done."), ...done(long - 80), [long - 75, { _tag: "goal", goal: 1, done: true }], [long - 70, event]], part))
      return child
    })
    const results = helpers.map((thread) => ({ thread, turn: 1 }))
    const say2 = ask ? "One choice is left." : stopped ? "I began with it." : "All of it is done."
    const turns = [turn(ago, title + ".", opus, [
      ...helpers.map((thread, i) => [5 + i, { _tag: "child", thread }]),
      ...(crew.length ? [...say(20, "I started a helper for each part."), ...done(22)] : stopped ? [...say(20, say2), [long, { _tag: "halted", by: "person" }], [long, { _tag: "failed", reason: "Stopped." }]]
        : [...say(long - 5, say2), ...done(long)])], { conversation: branch })]
    if (n === 1) return write(thread, title, ...turns)
    if (crew.length) turns.push(turn(ago - long / 60 + 1, "Results from the threads you gave work to.", opus, [
      ...say(50, say2), ...(ask ? [[55, { _tag: "ask", question: ask, recommended: "Keep them for a week", others: ["Delete them now"] }]] : []), ...done(60)], { forwarded: true, results }))
    const last = turns.at(-1), end = last.at(-1).at
    const head = git(cwd, "rev-parse", "HEAD"), main = git(root, "rev-parse", "main")
    const more = (at, event) => last.push({ at, event })
    if (merged || ready) more(end + 30, { _tag: "checked", ok: true, head, main })
    if (merged) {
      const base = git(root, "rev-parse", "HEAD")
      git(root, "merge", "-q", "--no-ff", "-m", `Merge branch '${branch}'`, branch)
      const files = filesOf({ own, crew })
      const sum = (at) => files.reduce((total, file) => total + file[at], 0)
      const entry = { head, main: base, commit: git(root, "rev-parse", "HEAD") }
      const at = (ago - since(merged, days)) * 60 - (crew.length ? long - 60 : 0)
      for (const state of ["asked", "started", "done"]) more(at, { _tag: "merge", state, ...entry, ...(state === "done" && { added: sum(1), removed: sum(2), ...(n === 405 && { packages: true }) }) })
      git(root, "worktree", "remove", "--force", cwd)
    }
    // Three times, after which the server waits for the person. The first is as older logs have it, only with its text.
    if (conflict) {
      const failed = { _tag: "checked", ok: false, head, main, reason: `It conflicts with main in ${conflict}. The conflict markers are in its worktree: resolve them, then git add and git commit.` }
      more(end + 1, failed)
      for (const more of [2, 1]) turns.push(turn(since(to, days) + more / 10, `Note from the server, not from the user: this conversation can't be merged into the main branch yet (try ${3 - more} of 3).\n\n${failed.reason}\n\nFix this in your worktree, or send it to the helper that built it, and commit what you change. The server checks again once your turn is over and no helper works. After 3 failed tries it waits for the user.`, opus, [...say(1, "I couldn't resolve it."), ...done(2), [3, failed]], { forwarded: true, ...(more === 1 && { unready: { reason: failed.reason, tries: 2 } }) }))
    }
    write(thread, title, ...turns)
  }
  const before = all.filter(({ days, merged }) => days && merged)
  for (const each of before) make(each)
  // Everything up to yesterday is pushed.
  const remote = join(home, "remote.git")
  git(home, "init", "-q", "--bare", remote)
  git(root, "remote", "add", "origin", remote)
  git(root, "push", "-q", "origin", "main")
  // One starts before the others arrive, and another changes the same file.
  const early = all.filter(({ conflict }) => conflict)
  for (const each of early) make(each)
  for (const each of all.filter((each) => each.merged && !before.includes(each))) make(each)
  make(settings, 24)
  put(root, "src/diff.ts", lines(1, 12, "Someone else's"))
  git(root, "commit", "-qam", "Change src/diff.ts")
  for (const each of all.filter((each) => !each.merged && !each.conflict)) make(each)
} else {
// The helper whose merge was held back has its work on its own branch.
const branch = "builder/" + saved.slice(0, 8)
const worktree = join(root, ".adeptus-code/worktrees", saved)
git(root, "worktree", "add", "-q", "-b", branch, worktree)
git(root, "config", `branch.${branch}.target`, "main")
execFileSync("ln", ["-s", join(root, "node_modules"), join(worktree, "node_modules")])
writeFileSync(join(worktree, "src/preferences.ts"), 'const key = "adeptus-preferences"\n\nexport const load = () => JSON.parse(localStorage.getItem(key) ?? "{}")\nexport const save = (preferences: object) => localStorage.setItem(key, JSON.stringify(preferences))\n')
git(worktree, "add", "-A")
git(worktree, "commit", "-q", "-m", "Save the preferences")

// What the Changes panel shows: two files that aren't committed.
mkdirSync(join(root, "docs"), { recursive: true })
writeFileSync(join(root, "docs/settings.md"), "# Settings\n\nPreferences are saved in this browser and survive a reload.\n")
appendFileSync(join(root, "README.md"), "\n## Settings\n\nOpen Settings from the project menu.\n")
}

// ---------------------------------------------------------------- The agents

const agent = (provider) => `#!${process.execPath}
const provider = ${JSON.stringify(provider)}, args = process.argv.slice(2)
${half.toString()}
${whole.toString()}
${codex.toString()}
${standIn.toString()}
${ranOut.toString()}
const plans = ranOut(${JSON.stringify(join(home, "plans.json"))})
standIn(provider, args, ${JSON.stringify({ theme, tests, ...(onMain && { circles: saved }) })})
`
/** What the person said of their plans, for every stand-in: which models ran out and until when, and which login ended. */
function ranOut(path) {
  const { readFileSync, writeFileSync } = process.getBuiltinModule("node:fs")
  const read = () => { try { return JSON.parse(readFileSync(path, "utf8")) } catch { return {} } }
  return {
    change: (more) => writeFileSync(path, JSON.stringify({ ...read(), ...more })),
    without: (provider) => read().without === provider,
    /** Why a turn on `model` can't go on, if so. */
    of: (model) => { const { out } = read(); return out?.models.includes(model) && (out.until === undefined || out.until * 1000 > Date.now()) ? out : undefined },
  }
}
/** The first work of a builder whose plan runs out: a commit, and a file that isn't in one. */
async function half() {
  const { execFileSync } = process.getBuiltinModule("node:child_process")
  const { appendFileSync, existsSync } = process.getBuiltinModule("node:fs")
  if (existsSync("half.txt")) return
  await new Promise((resolve) => setTimeout(resolve, 3000))
  appendFileSync("begun.txt", "begun\n")
  execFileSync("git", ["add", "begun.txt"])
  execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@localhost", "commit", "-qm", "Begin"])
  appendFileSync("half.txt", "half\n")
}
/** The end of that work, once the plan is back or on another model. */
function whole() {
  const { execFileSync } = process.getBuiltinModule("node:child_process")
  execFileSync("git", ["add", "-A"])
  execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@localhost", "commit", "-qm", "Finish"])
}
/** Codex's app-server for one turn. Asked to fix held-back work, it commits a change to it. */
async function codex(out) {
  let messaging, model
  const callTool = async (name, input) => {
    const ask = (body, session) => fetch(messaging.url, { method: "POST", headers: { ...messaging.http_headers, "content-type": "application/json", accept: "application/json, text/event-stream", ...(session && { "mcp-session-id": session }) }, body: JSON.stringify({ jsonrpc: "2.0", ...body }) })
    const hello = await ask({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fixture", version: "1" } } })
    await hello.text()
    return (await ask({ id: 2, method: "tools/call", params: { name, arguments: input } }, hello.headers.get("mcp-session-id"))).text()
  }
  const { createInterface } = await import("node:readline")
  const { execFileSync } = await import("node:child_process")
  const { appendFileSync } = await import("node:fs")
  const threadId = crypto.randomUUID()
  const sandbox = { "read-only": "readOnly", "workspace-write": "workspaceWrite", "danger-full-access": "dangerFullAccess" }
  const say = (method, params) => out({ method, params: { threadId, ...params } })
  const answers = {
    initialize: () => ({}),
    "account/read": () => ({ account: { type: "chatgpt" } }),
    "hooks/list": () => ({ data: [{ hooks: [{ key: "/<session-flags>/config.toml:pre_tool_use:0:0", currentHash: "fixture", trustStatus: "trusted", enabled: true }] }] }),
    "thread/inject_items": () => ({}),
    "turn/start": () => ({ turn: { id: "turn" } }),
  }
  // What the person writes while a turn runs. It reads that between two steps, as Codex does.
  let running = false
  const letters = []
  // Set while a step runs, which "Now" cuts, and then while it waits for the message that it was cut for.
  let cut, goOn
  const steps = async (seconds, length = 3, command = "sed -n 1,40p src/app.ts") => {
    for (let left = seconds; left > 0; left -= length) {
      const item = { id: "step-" + left, type: "commandExecution", command: `/bin/zsh -lc '${command}'`, processId: "1" }
      say("item/started", { item: { ...item, status: "inProgress" } })
      const wasCut = await new Promise((resolve) => {
        const over = setTimeout(resolve, Math.min(left, length) * 1000)
        cut = () => { clearTimeout(over); resolve(true) }
      })
      cut = undefined
      if (wasCut) {
        const next = new Promise((resolve) => { goOn = resolve })
        say("turn/completed", { turn: { status: "interrupted", durationMs: 1000 } })
        letters.push(await next)
      } else say("item/completed", { item: { ...item, status: "completed", aggregatedOutput: "contents" } })
      for (const { clientUserMessageId, input } of letters.splice(0)) {
        say("item/completed", { item: { id: "said-" + clientUserMessageId, type: "userMessage", clientId: clientUserMessageId } })
        say("item/completed", { item: { id: "heard-" + clientUserMessageId, type: "agentMessage", text: "I read this while I worked: " + input[0].text } })
      }
    }
  }
  const open = (params) => ({ thread: { id: threadId }, model: params.model, modelProvider: "openai", approvalPolicy: params.approvalPolicy, approvalsReviewer: params.approvalsReviewer, sandbox: { type: sandbox[params.sandbox] } })
  answers["thread/start"] = answers["thread/resume"] = open
  const handle = async (line) => {
    const { id, method, params } = JSON.parse(line)
    if (id === undefined) return
    if (method === "turn/steer") {
      if (!running) return out({ id, error: { code: -32600, message: "no active turn to steer" } })
      letters.push(params)
      return out({ id, result: { turnId: "turn" } })
    }
    if (method === "turn/interrupt") return out({ id, result: {} }), cut?.()
    if (method === "turn/start" && goOn) {
      out({ id, result: { turn: { id: "turn" } } })
      goOn(params)
      return goOn = undefined
    }
    model = params?.model ?? model
    if (method === "account/rateLimits/read") {
      const until = plans.of(model)?.until
      out({ id, result: { rateLimits: { limitId: "codex", primary: { usedPercent: 100, windowDurationMins: 10080, ...(until && { resetsAt: until }) }, secondary: null } } })
      return
    }
    messaging = params?.config?.mcp_servers?.["adeptus-code"] ?? messaging
    out({ id, result: answers[method]?.(params) ?? {} })
    if (method !== "turn/start") return
    running = true
    const works = params.input[0].text.includes("Stop halfway.")
    if (works && plans.of(model)) await half()
    // What Codex says of a plan that ran out. Until when it says only when asked.
    if (plans.of(model)) {
      say("turn/completed", { turn: { status: "failed", error: { message: "You've hit your usage limit.", codexErrorInfo: "usageLimitExceeded" } } })
      return
    }
    if (works) whole()
    if (/\bedit beside\b/i.test(params.input[0].text)) {
      await callTool("create_thread", { title: "Commit helper.txt", brief: "Then take 20 seconds. Please commit helper.txt", goals: ["helper.txt is committed"], files: ["helper.txt"], job: "builder", model: "sonnet" })
      await new Promise((resolve) => setTimeout(resolve, 3000))
      // As its hook does before each patch. Codex itself reports nothing of one that was refused.
      await fetch(new URL("/api/guard", messaging.url), { method: "POST", headers: { ...messaging.http_headers, "content-type": "application/json" }, body: JSON.stringify({ tool_name: "apply_patch", tool_input: { command: "*** Begin Patch\n*** Update File: src/theme.ts\n@@\n-a\n+b\n*** End Patch" } }) })
    }
    await steps(Number(/\btake (\d+) seconds/i.exec(params.input[0].text)?.[1] ?? 0))
    const tests = Number(/\btest for (\d+) seconds/i.exec(params.input[0].text)?.[1] ?? 0)
    await steps(tests, tests, "npm test")
    const fixing = params.input[0].text.includes("Fix what kept your work from being merged")
    if (fixing) {
      const command = "git commit -am 'Give the preferences their type'"
      say("item/started", { item: { id: "fix", type: "commandExecution", command, status: "inProgress" } })
      await new Promise((resolve) => setTimeout(resolve, 3000))
      appendFileSync("src/preferences.ts", "\nexport type Theme = \"light\" | \"dark\" | \"system\"\n")
      execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@localhost", "commit", "-qam", "Give the preferences their type"])
      say("item/completed", { item: { id: "fix", type: "commandExecution", command, status: "completed", aggregatedOutput: "1 file changed" } })
    }
    say("item/completed", { item: { id: "reply", type: "agentMessage", text: fixing ? "The saved theme now has its own type, so the type check passes." : "Done. This is the fixture's stand-in, so nothing was changed." } })
    running = false
    say("turn/completed", { turn: { status: "completed", durationMs: 4000 } })
  }
  createInterface({ input: process.stdin }).on("line", (line) => void handle(line))
}
/** Speaks each CLI's protocol for as long as the app's screens need. What it does depends on the prompt. */
async function standIn(provider, args, ids) {
  const out = (line) => process.stdout.write(JSON.stringify(line) + "\n")
  if (provider === "claude" && args[0] === "auth") return out({ loggedIn: !plans.without("claude"), authMethod: "claude.ai", apiProvider: "firstParty" })
  if (provider === "codex") return args[0] === "login" ? plans.without("codex") ? (console.error("Not logged in"), process.exit(1)) : console.log("Logged in using ChatGPT") : codex(out)
  // Its messages come as lines. It reads those after the first between two steps, or once it is done with what it did.
  const letters = []
  let idle = false
  // Set while a step runs, which "Now" cuts, and then while it waits for the message that it was cut for.
  let cut, goOn
  let prompt = await new Promise((resolve) => {
    let first = true
    process.getBuiltinModule("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
      const { type, uuid, message } = JSON.parse(line)
      if (type === "control_request") return cut?.()
      const text = message.content[0].text
      if (first) return first = false, resolve(text)
      letters.push({ uuid, message, text })
      if (goOn) goOn()
      else if (idle) void round()
    })
  })
  // Each session keeps what it was asked last, so one that a restart of the server cut off can do that again.
  const { existsSync, mkdirSync, readFileSync, writeFileSync } = await import("node:fs")
  const session = args.includes("--resume") ? args[args.indexOf("--resume") + 1] : crypto.randomUUID()
  const memory = process.argv[1] + "-sessions"
  mkdirSync(memory, { recursive: true })
  if (prompt.includes("Note from the server: it restarted and cut your turn off") && existsSync(memory + "/" + session)) prompt = readFileSync(memory + "/" + session, "utf8")
  writeFileSync(memory + "/" + session, prompt)
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const forever = () => setInterval(() => {}, 1 << 30)
  let calls = 0
  const say = (text) => {
    out({ type: "stream_event", event: { type: "content_block_start", content_block: { type: "text", text: "" } } })
    out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } })
  }
  const use = (name, input, output, failed = false) => {
    const id = "live_" + process.pid + "_" + ++calls
    out({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } })
    if (output !== undefined) out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: output, ...(failed && { is_error: true }) }] } })
    return id
  }
  const result = () => out({ type: "result", is_error: false, duration_ms: 2000, num_turns: 1, usage: { input_tokens: 900, output_tokens: 100 }, total_cost_usd: 0.01 })
  const hear = async () => {
    for (const { uuid, message, text } of letters.splice(0)) {
      out({ type: "user", isReplay: true, uuid, message })
      const about = /wrote this about your helper .* \(thread ([\w-]+)\)/.exec(text)
      const words = text.slice(text.lastIndexOf("\n\n") + (text.includes("\n\n") ? 2 : 1))
      say(about ? await passOn(about[1], text, words) : "I read this while I worked: " + words)
    }
  }
  const round = async () => {
    idle = false
    out({ type: "system", subtype: "init", model, session_id: session })
    await hear()
    await finish()
  }
  const finish = async () => {
    result()
    idle = true
    if (letters.length > 0) await round()
  }
  const steps = async (seconds, length = 3, name = "Read", input = { file_path: "src/app.ts" }) => {
    for (let left = seconds; left > 0; left -= length) {
      const id = use(name, input)
      const wasCut = await new Promise((resolve) => {
        const over = setTimeout(resolve, Math.min(left, length) * 1000)
        cut = () => { clearTimeout(over); resolve(true) }
      })
      cut = undefined
      out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: wasCut ? "Interrupted" : "1\tcontents", ...(wasCut && { is_error: true }) }] } })
      if (wasCut) {
        const next = new Promise((resolve) => { goOn = resolve })
        out({ type: "result", subtype: "error_during_execution", is_error: true, duration_ms: 1000, num_turns: 1 })
        await next
        goOn = undefined
        out({ type: "system", subtype: "init", model, session_id: session })
      }
      await hear()
    }
  }
  const callTool = async (name, input) => {
    const config = args[args.indexOf("--mcp-config") + 1]
    const { url, headers } = JSON.parse(config).mcpServers["adeptus-code"]
    const ask = (body, session) => fetch(url, { method: "POST", headers: { ...headers, "content-type": "application/json", accept: "application/json, text/event-stream", ...(session && { "mcp-session-id": session }) }, body: JSON.stringify({ jsonrpc: "2.0", ...body }) })
    const hello = await ask({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fixture", version: "1" } } })
    await hello.text()
    const answer = await ask({ id: 2, method: "tools/call", params: { name, arguments: input } }, hello.headers.get("mcp-session-id"))
    const said = await answer.text()
    use("mcp__adeptus-code__" + name, input, said)
    return said
  }
  // Asked which of the person's messages its own words are for, it takes the newest.
  const send = async (thread, text) => {
    const said = await callTool("send_message", { thread, text, needs_reply: false })
    return said.includes("Not sent yet") ? callTool("send_message", { thread, text, needs_reply: false, passes_on: [Number([...said.matchAll(/n(\d+)\. /g)].at(-1)[1])] }) : said
  }
  // "In other words" has the commander change the person's words. It leaves a helper that they stopped alone, until they say "again".
  const passOn = async (thread, note, words) => {
    if (note.includes("Don't send it again")) return "The helper has that already, so I only mind it in the plan."
    const said = note.includes("They stopped that helper") && !words.includes("again") ? "stopped" : await send(thread, words.includes("In other words") ? "Put the system option first in the switch, above light and dark." : words)
    if (!said.includes("stopped")) return "That only changes this part, so the others keep going."
    await callTool("ask_user", { question: "You stopped that helper. Should it go on with your message?", recommended: "Yes, start it again", others: ["No, leave it stopped"] })
    return "You stopped that helper, so I kept your message."
  }
  const model = args[args.indexOf("--model") + 1]
  out({ type: "system", subtype: "init", model, session_id: session })
  await pause(300)
  const works = prompt.includes("Stop halfway.")
  if (works && plans.of(model)) await half()
  const limit = plans.of(model)
  if (limit) {
    out({ type: "rate_limit_event", rate_limit_info: { status: "rejected", rateLimitType: limit.window, ...(limit.until && { resetsAt: limit.until }) } })
    return out({ type: "result", subtype: "success", is_error: true, api_error_status: 429, result: "You've hit your " + (limit.window === "five_hour" ? "session" : "weekly") + " limit", duration_ms: 2000, num_turns: 1 })
  }
  if (works) {
    whole()
    say("I went on where I was, and it is done.")
    return finish()
  }
  const about = /wrote this about your helper .* \(thread ([\w-]+)\)/.exec(prompt)
  if (about) {
    say(await passOn(about[1], prompt, prompt.slice(prompt.lastIndexOf("\n\n") + 2)))
    return finish()
  }
  const asked = prompt.slice(prompt.lastIndexOf("\n\n") + 1)
  // The server tells a commander that a helper's plan ran out, and the commander asks. Then the answer comes.
  const askHow = async () => {
    await callTool("ask_user", { question: "The plan that your helpers run on ran out. How should they go on? Nothing they did is lost.", recommended: "Wait until it is back", others: ["Go on with Haiku", "Go on with GPT-6.2 Sol"] })
    say("Your helpers wait for a plan that ran out.")
    return finish()
  }
  if (prompt.includes("so call ask_user now")) return askHow()
  const picked = /\bgo on with (haiku|sonnet|opus|gpt-6\.2|gpt-6\.3)/i.exec(asked)?.[1].toLowerCase()
  if (picked) {
    const threads = await callTool("list_threads", {})
    const all = [...threads.matchAll(/([0-9a-f]{8}-[0-9a-f-]{27})(?:(?![0-9a-f]{8}-[0-9a-f-]{27})[^])*?waiting, because its plan ran out/g)].map(([, id]) => id)
    for (const thread of new Set(all)) await callTool("change_model", { thread, model: { haiku: "haiku", sonnet: "sonnet", opus: "claude-opus-5-6", "gpt-6.2": "gpt-6.2-sol", "gpt-6.3": "gpt-6.3-astra" }[picked] })
    say(all.length ? "They go on with that model." : "Nobody waits for a plan.")
    return finish()
  }
  const [, login, whose] = /\b(connect|disconnect) (claude|chatgpt)\b/i.exec(asked) ?? []
  if (login) {
    plans.change({ without: login.toLowerCase() === "connect" ? undefined : whose.toLowerCase() === "claude" ? "claude" : "codex" })
    say("Load the page again in a minute to see it.")
    return finish()
  }
  const [, which, seconds_, good] = /\brun out (?:of (sonnet|haiku|opus|claude|chatgpt)|before the test)(?: for (?:(\d+) seconds|(good)))?/i.exec(asked) ?? []
  if (/\brun out (of|before)\b/i.test(asked)) {
    const [name, models, window] = {
      sonnet: ["sonnet", ["claude-sonnet-5-6", "sonnet"], "seven_day_sonnet"], haiku: ["haiku", ["haiku"], "seven_day_haiku"], opus: ["claude-opus-5-6", ["claude-opus-5-6"], "seven_day_opus"],
      claude: ["sonnet", ["claude-opus-5-6", "claude-sonnet-5-6", "sonnet", "haiku", "default"], "five_hour"], chatgpt: ["gpt-6.3-astra", ["gpt-6.3-astra", "gpt-6.2-sol"], "weekly"],
    }[which?.toLowerCase() ?? "sonnet"]
    const start = (title, brief, job) => callTool("create_thread", { title, brief, goals: [title], files: [], job, model: name })
    let told = ""
    if (which) {
      told += await start("Write the form", "Stop halfway.", "builder")
      told += await start("Write two.txt", "Please commit two.txt", "builder")
    } else told += await start("Test all of it", "Take 3 seconds", "tester")
    // Last, so that a commander on the same plan has its helpers.
    plans.change({ out: { models, window, ...(!good && { until: Math.ceil(Date.now() / 1000) + Number(seconds_ ?? 3 * 3600) }) } })
    // They can't start on a plan that ran out before.
    if (told.includes("so call ask_user now")) return askHow()
    say("They are on it.")
    return finish()
  }
  const own = /<users_own_words>\n([^]*?)\n<\/users_own_words>/.exec(prompt)?.[1]
  // A tester or a reviewer, which says what its brief asks for.
  if (prompt.includes("call verdict once")) {
    const [, seconds = 3] = /take (\d+) seconds/.exec(prompt) ?? []
    use("Read", { file_path: "src/app.ts" }, "1\tcontents")
    await steps(Number(seconds))
    const [fails, keeps, silent] = [/\bfail\b/i, /\bkeep failing\b/i, /\bsilently\b/i].map((word) => word.test(prompt.slice(prompt.lastIndexOf("name that in your reply."))))
    if (!silent) await callTool("verdict", { pass: !fails && !keeps, text: fails || keeps ? "The title overlaps the buttons on a phone" : "Tried it at both widths, and all of it works" })
    say(keeps ? "It keeps failing." : fails ? "The title overlaps the buttons." : "I went through all of it." + (own ? " My job, in your words:\n\n" + own : ""))
    return finish()
  }
  const [, wanted] = /\bhave "([^"]+)" done\b/i.exec(asked) ?? []
  if (wanted && !prompt.includes("Note from the server, not from the user")) {
    // The commander's instructions list each job as "id" (Name).
    const job = args.join("\n").split("\n").map((line) => /^ *- "([^"]+)" \((.*?)\): /.exec(line)).find((found) => found?.[2].toLowerCase() === wanted.toLowerCase())?.[1]
    const said = job ? await callTool("create_thread", { title: "Do " + wanted.toLowerCase(), brief: "Take 5 seconds. Please commit own.txt", goals: ["It is done"], files: [], job }) : "isError: true"
    say(/isError\W+true|Too early|was not started/.test(said) ? "It can't start now." : "It is on its way.")
    return finish()
  }
  if (/"Do [^"]+" \(thread/.test(prompt)) {
    say("I have its result.")
    return finish()
  }
  const starts = [["tester", /\btest it\b|\bfail the test\b|\bkeep failing\b/i], ["reviewer", /\breview it\b/i]].find(([, words]) => words.test(asked))
  if (starts && !prompt.includes("Note from the server, not from the user")) {
    const [job] = starts, title = job === "tester" ? "Test all of it" : "Review all of it"
    // Every conversation has threads of this name, so each keeps which one is its own, in its worktree's part of .git.
    const { execFileSync } = await import("node:child_process")
    const { readFileSync, writeFileSync } = await import("node:fs")
    const kept = execFileSync("git", ["rev-parse", "--absolute-git-dir"], { encoding: "utf8" }).trim() + "/fixture-" + job
    let before
    try { before = readFileSync(kept, "utf8") } catch {}
    const said = before ? await send(before, asked.trim()) : await callTool("create_thread", { title, brief: asked.trim(), goals: ["It works"], files: [], job })
    const [made] = before ? [] : /[0-9a-f-]{36}/.exec(said) ?? []
    if (made) writeFileSync(kept, made)
    say(/isError\W+true|Too early|was not started/.test(said) ? "It can't start now." : "It is on its way.")
    return finish()
  }
  if (prompt.includes("It keeps failing.") && !prompt.includes("the user decides now")) {
    const [, tester] = /"Test all of it" \(thread ([\w-]+)\)/.exec(prompt) ?? []
    if (tester) await send(tester, "Keep failing")
    say("I changed it, and have it tested again.")
    return finish()
  }
  // The first builder of "line up a failure" is asked to mend what it did, and doesn't.
  if (prompt.includes("Note from the server: your work isn't finished yet")) {
    await pause(3000)
    say("I don't know how to fix that.")
    return finish()
  }
  if (/\bset aside\b/i.test(asked)) {
    const threads = await callTool("list_threads", {})
    const [, stuck] = /([0-9a-f-]{36})\W+title\W+Fail the check/.exec(threads) ?? []
    if (stuck) await callTool("set_aside", { thread: stuck })
    say(stuck ? "I set that work aside." : "Nobody is stuck.")
    return finish()
  }
  if (/\bline up\b/i.test(asked)) {
    const failure = /failure/i.test(asked)
    await callTool("set_plan", { steps: [failure ? "Fail the check" : "Write one.txt", "Write two.txt", "Test both files"].map((title) => ({ title, based_on: [] })) })
    const start = (title, brief, job, step) => callTool("create_thread", { title, brief, goals: [title], files: [], job, step })
    await (failure ? start("Fail the check", "Please commit src/broken.ts", "builder", 1) : start("Write one.txt", "Then take 20 seconds. Please commit one.txt", "builder", 1))
    await start("Test both files", "Read them, and take 20 seconds", "tester", 3)
    await start("Write two.txt", "Then take 20 seconds. Please commit two.txt", "builder", 2)
    say("Three helpers are in line.")
    return finish()
  }
  if (prompt.includes("Results from the threads") && /"(?:Write (?:one|two)\.txt|Test both files|Fail the check)" \(thread/.test(prompt)) {
    say("I have their results.")
    return finish()
  }
  if (/"(?:Test|Review) all of it" \(thread/.test(prompt)) {
    say("I have the verdict.")
    return finish()
  }
  if (/"(?:Write the form|Write two\.txt)" \(thread/.test(prompt)) {
    say("I have its result.")
    return finish()
  }
  if (prompt.includes('"Commit helper.txt" (thread')) {
    say("The helper is done.")
    return finish()
  }
  const [, file] = /Please commit (\S+)/.exec(prompt) ?? /\bcommit ([\w.-]+)/.exec(asked) ?? []
  if (file) {
    const { execFileSync } = await import("node:child_process")
    const { appendFileSync } = await import("node:fs")
    const [, seconds = 0] = /take (\d+) seconds/.exec(prompt) ?? []
    use("Read", { file_path: "src/app.ts" }, "1\tcontents")
    if (!existsSync(file)) appendFileSync(file, file + "\n")
    await steps(Number(seconds))
    execFileSync("git", ["add", file])
    execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@localhost", "commit", "-qm", "Add " + file])
    say("Committed " + file + " in " + process.cwd() + "." + (own ? " My job, in your words:\n\n" + own : ""))
    return finish()
  }
  if (/\bgive work\b/i.test(asked)) {
    await callTool("create_thread", { title: "Commit helper.txt", brief: "Please commit helper.txt", goals: ["helper.txt is committed"], files: ["helper.txt"], job: "builder" })
    say("A helper is on it.")
    return finish()
  }
  if (prompt.includes("Results from the threads you gave work to")) {
    use("Read", { file_path: "src/threads.ts" }, "1\tcontents")
    await send(ids.theme, "Apply the theme before the first paint.")
    await send(ids.tests, "Test a reload, once the saved preferences are in.")
    if (ids.circles) await send(ids.circles, "The type check fails. Fix the type.")
    say("The form is merged. The saved preferences failed the type check, so I'm looking at that error before I send the work back.")
    use("Bash", { command: "npm run typecheck", description: "Running the type check" })
    return forever()
  }
  if (prompt.includes("Apply the theme before the first paint.")) {
    use("Read", { file_path: "src/app.ts" }, "1\tcontents")
    use("Edit", { file_path: "src/theme.ts", old_string: "a", new_string: "b" })
    // A call to the model every few seconds, each of which reads all that came before from the cache.
    for (let call = 1; ; call++) {
      out({ type: "assistant", message: { id: "call_" + call, content: [], usage: { input_tokens: 900, cache_read_input_tokens: 40_000 + call * 1000, output_tokens: 100 } } })
      await pause(3000)
    }
  }
  if (prompt.includes("The type check fails. Fix the type.")) {
    for (let i = 0; i < 4; i++) {
      use("Bash", { command: "npm run typecheck" }, "src/preferences.ts(9,7): error TS2322: Type 'string' is not assignable to type 'Theme'.", true)
      await pause(500)
    }
    return forever()
  }
  if (prompt.includes("Test a reload")) {
    out({ type: "system", subtype: "background_tasks_changed", tasks: [{ id: "1" }] })
    say("The tests are ready. I'm waiting for the build to finish.")
    finish()
    return forever()
  }
  const [, seconds] = /\btake (\d+) seconds/i.exec(prompt) ?? []
  if (seconds) {
    use("Read", { file_path: "src/app.ts" }, "1\tcontents")
    await steps(Number(seconds))
  }
  const tests = Number(/\btest for (\d+) seconds/i.exec(prompt)?.[1] ?? 0)
  await steps(tests, tests, "Bash", { command: "npm test", description: "Running the tests" })
  // "Ask me" gets a question, and any other message answers it.
  if (/\bask me\b/i.test(prompt.slice(prompt.lastIndexOf("\n\n") + 1))) {
    await callTool("ask_user", { question: "Which one do you want?", recommended: "The first one", others: ["The second one"] })
    say("I need your answer first.")
    return finish()
  }
  if (/\bslow\b|command palette/.test(prompt)) {
    use("Bash", { command: "npm test", description: "Running the tests" })
    return forever()
  }
  say("Done. This is the fixture's stand-in, so nothing was changed.")
  finish()
}
for (const provider of ["claude", "codex"]) writeFileSync(join(bin, provider), agent(provider), { mode: 0o755 })

// ---------------------------------------------------------------- The server

// HARNESS_HOSTS, such as "192.168.1.20:5310", also opens it to a phone at that address.
const env = { ...process.env, ...(process.argv[4] === "branches" && { ADEPTUS_CODE_BRANCHES: "1" }), ADEPTUS_CODE_THREADS: threads, PATH: bin + delimiter + process.env.PATH }
delete env.PORT
const server = spawn(join(root, "node_modules/.bin/vp"), ["dev", "--port", port, "--strictPort", ...(env.HARNESS_HOSTS ? ["--host", "0.0.0.0"] : [])], { cwd: root, env, stdio: "inherit" })
const end = () => server.kill("SIGTERM")
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, end)
server.on("close", (code) => process.exit(code ?? 0))
let recording
watch(join(source, "src"), { recursive: true }, (_, name) => {
  const from = join(source, "src", name ?? "")
  if (!name || !existsSync(from)) return
  cpSync(from, join(root, "src", name), { recursive: true })
  // Committed, so your edits don't show up among the fixture's own changes.
  clearTimeout(recording)
  recording = setTimeout(() => execFileSync("sh", ["-c", "git add src && git commit -q -m Edited || true"], { cwd: root }), 1000)
})

// The first request makes the server deliver the results the commander is owed. One thread more is
// started the way a person starts one.
const origin = "http://localhost:" + port
for (let tries = 0; tries < 60; tries++) {
  await new Promise((resolve) => setTimeout(resolve, 500))
  if ((await fetch(origin, { headers: { accept: "text/html" } }).catch(() => undefined))?.ok) break
}
if (set !== "empty" && !onMain) await fetch(origin + "/", {
  method: "POST",
  headers: { origin, "content-type": "application/x-www-form-urlencoded" },
  redirect: "manual",
  body: new URLSearchParams({ intent: "start", prompt: "Add a shortcut that opens the command palette", ...opus }),
})
console.log(`Fixture: ${origin}/t/${lead}`)
