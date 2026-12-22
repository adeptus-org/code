// Vitest's global setup: one test run at a time on this machine. Builders in their own worktrees,
// and the checks before their merges, would otherwise slow each other until healthy tests time out.
import { readFileSync, rmSync, writeFileSync } from "node:fs"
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

export default async () => {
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
