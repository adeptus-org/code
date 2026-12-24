// Vitest's global setup: one test run at a time on this machine. Builders in their own worktrees,
// and the checks before their merges, would otherwise slow each other until healthy tests time out.
import { execFileSync } from "node:child_process"
import { readFileSync, rmSync, writeFileSync } from "node:fs"
import { delimiter } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"

// A fixed path, since agents can be given a temporary folder of their own.
const lock = "/tmp/adeptus-code-tests.lock"
/** Past this, run anyway: a slow run beats one that waits on a run that hangs. */
const patience = 3 * 60_000

/** Whether the run that wrote the lock has ended without removing it. */
const abandoned = () => {
  try {
    process.kill(Number(readFileSync(lock, "utf8")), 0)
    return false
  } catch (error) {
    // Not EPERM, which means it runs but a sandbox hides it, nor ENOENT: the lock just went.
    return error.code === "ESRCH"
  }
}
const take = () => {
  try {
    writeFileSync(lock, String(process.pid), { flag: "wx" })
    return true
  } catch (error) {
    if (error.code !== "EEXIST") throw error
    return false
  }
}

/** Lets the tests and the programs they start find git and the system's programs in the first folders of PATH.
 * Below `npm test` on a Mac, each folder that is looked in without success took about 3.5 ms, and npm puts some
 * twenty in front. The worktree tests start hundreds of programs by name. Git's own folder comes first, since
 * /usr/bin/git only looks up the real one. */
const shortenPath = () => {
  if (process.platform !== "darwin") return
  let git = []
  try {
    git = [execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim()]
  } catch {
    // Without git, the tests that need it say so.
  }
  process.env.PATH = [...git, "/usr/bin", "/bin", "/usr/sbin", process.env.PATH].join(delimiter)
}

export default async () => {
  shortenPath()
  try {
    const began = Date.now()
    let waiting = false
    while (!take()) {
      if (abandoned()) {
        rmSync(lock, { force: true })
        continue
      }
      if (Date.now() - began > patience) return
      if (!waiting) console.log("Waiting for another test run on this machine to end.")
      waiting = true
      await sleep(250)
    }
  } catch (error) {
    // Where the lock can't be written, such as in a strict sandbox, the tests still run.
    console.warn("Could not queue behind other test runs:", error.message)
    return
  }
  return () => rmSync(lock, { force: true })
}
