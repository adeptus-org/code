// The copy of Adeptus Code to work in: `npm run stable`. It builds the last commit into a folder
// of its own and serves it for this repository, so editing, building or restarting the dev server
// never ends its turns. Running it again replaces the running copy with a new build.
import { execFileSync, spawn } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { setTimeout as sleep } from "node:timers/promises"

// Agents inherit this mark, so one can't replace the copy that is running it.
const mark = "ADEPTUS_CODE_STABLE"
if (process.env[mark]) {
  console.error("This would stop the copy of Adeptus Code you are running in. Ask the user to run it from a terminal.")
  process.exit(1)
}
const port = Number(process.env.PORT ?? 5180)
const root = process.cwd()
const home = join(root, ".adeptus-code", "stable")
const pidFile = join(home, "pid")
mkdirSync(home, { recursive: true })

const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim()
const release = mkdtempSync(join(home, commit + "-"))
try {
  execFileSync("tar", ["-x", "-C", release], { input: execFileSync("git", ["archive", "HEAD"], { maxBuffer: 1 << 30 }) })
  symlinkSync(join(root, "node_modules"), join(release, "node_modules"))
  await new Promise((done, fail) =>
    spawn(resolve("node_modules/.bin/vp"), ["build"], { cwd: release, stdio: ["ignore", "ignore", "inherit"] })
      .on("error", fail)
      .on("close", (code) => (code === 0 ? done() : fail(new Error("The build failed, so the running copy was left alone.")))))
} catch (error) {
  rmSync(release, { recursive: true, force: true })
  console.error(error.message)
  process.exit(1)
}
// Only the build is served. Its sources would show up in this repository's own test run.
for (const name of readdirSync(release)) {
  if (name !== "dist" && name !== "node_modules") rmSync(join(release, name), { recursive: true, force: true })
}

/** The process that still runs this script under `pid`, since a pid can be reused. */
const running = (pid) => {
  try {
    return execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" }).includes("stable.mjs")
  } catch {
    return false
  }
}
const previous = existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8")) : 0
if (previous && running(previous)) {
  process.kill(previous, "SIGTERM")
  for (let tries = 0; running(previous); tries++) {
    if (tries === 150) {
      console.error(`The running copy (pid ${previous}) did not stop.`)
      process.exit(1)
    }
    await sleep(100)
  }
}
for (const name of readdirSync(home)) {
  if (name !== "threads" && join(home, name) !== release) rmSync(join(home, name), { recursive: true, force: true })
}

process.env[mark] = "1"
delete process.env.PORT
process.env.ADEPTUS_CODE_THREADS = join(home, "threads")
const { serve } = await import("@adeptus/core/node")
const entry = await import(pathToFileURL(join(release, "dist/server/entry.server.js")).href)
const server = await serve(entry, { clientDir: join(release, "dist/client"), port, shutdownTimeout: 1000 })
writeFileSync(pidFile, String(process.pid))

let closing = false
const close = async () => {
  if (closing) return
  closing = true
  // Turns end first, so each is recorded as cut short by the restart, not as a failure.
  await entry.dispose().catch(console.error)
  await server.close().catch(console.error)
  process.exit()
}
process.on("SIGTERM", close)
process.on("SIGINT", close)

// The first request resumes work that the last run left waiting, so don't wait for a browser.
await fetch(`http://localhost:${port}/`, { headers: { accept: "text/html" } }).then((response) => response.text(), console.error)
console.log(`Adeptus Code ${commit} is running at http://localhost:${port}`)
