// The copy of Adeptus Code to work in: `npm run stable`. It builds the last commit into a folder
// of its own and serves it for this repository, so editing, building or restarting the dev server
// never ends its turns. Running it again replaces the running copy with a new build.
import { execFileSync, spawn, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { networkInterfaces } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { setTimeout as sleep } from "node:timers/promises"
import { compressed } from "./compress.ts"

/** Serves the build in `release`, keeping its threads in `threads`. */
const start = async (release, threads, port) => {
  process.env.ADEPTUS_CODE_THREADS = threads
  const { serve } = await import("@adeptus/core/node")
  const entry = await import(pathToFileURL(join(release, "dist/server/entry.server.js")).href)
  const clientDir = join(release, "dist/client")
  const listen = (host) => serve(compressed(entry, clientDir), { clientDir, host, port, shutdownTimeout: 1000 })
  return { entry, listen, server: await listen("127.0.0.1") }
}
const openPage = async (port) => {
  const page = await fetch(`http://localhost:${port}/`, { headers: { accept: "text/html" } })
  // A page whose view throws still answers 200, without its content.
  return (await page.text()).includes("<h1") && page.ok
}

// The script runs itself like this to try a new build, with no threads, on any free port.
if (process.argv[2] === "--try") {
  const { server } = await start(process.argv[3], join(process.argv[3], "trial"), 0)
  process.exit((await openPage(server.port)) ? 0 : 1)
}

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
const refuse = (reason) => {
  rmSync(release, { recursive: true, force: true })
  console.error(reason)
  process.exit(1)
}
const previous = existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8")) : 0
// Everything that can go wrong is found out while the old copy still runs.
const trial = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--try", release], {
  env: { ...process.env, [mark]: "1" }, stdio: ["ignore", "ignore", "inherit"], timeout: 60_000,
})
if (trial.status !== 0) refuse("The new build does not start, so the running copy was left alone.")
rmSync(join(release, "trial"), { recursive: true, force: true })
const { stdout: holders } = spawnSync("lsof", ["-t", `-iTCP:${port}`, "-sTCP:LISTEN"], { encoding: "utf8" })
const holder = (holders ?? "").split("\n").filter(Boolean).find((pid) => Number(pid) !== previous)
if (holder) refuse(`Port ${port} is used by another program (pid ${holder}). Set PORT to use another one.`)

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
  // Beside the threads is the usual crew, which is the person's too.
  if (name !== "threads" && name !== "crew.json" && join(home, name) !== release) rmSync(join(home, name), { recursive: true, force: true })
}

process.env[mark] = "1"
delete process.env.PORT
const { entry, listen, server } = await start(release, join(home, "threads"), port)
writeFileSync(pidFile, String(process.pid))

// A listener for each address of this Mac that HARNESS_HOSTS trusts, since forms are accepted only
// from the address a listener was opened with. One that is gone, say on another network, is skipped
// before it is tried: a listener that fails to open shuts down the services all of them share.
const mine = Object.values(networkInterfaces()).flatMap((addresses) => addresses.map(({ address }) => address))
const hosts = (process.env.HARNESS_HOSTS ?? "").split(",").map((host) => host.trim())
  .filter((host) => host.endsWith(":" + port)).map((host) => host.slice(0, host.lastIndexOf(":")))
const servers = [server]
// It already listens on 127.0.0.1.
for (const host of new Set(hosts).difference(new Set(["127.0.0.1"]))) {
  if (mine.includes(host)) servers.push(await listen(host))
  else console.error(`Skipped ${host}: this Mac doesn't have that address now.`)
}

let closing = false
const close = async () => {
  if (closing) return
  closing = true
  // Turns end first, so each is recorded as cut short by the restart, not as a failure.
  await entry.dispose().catch(console.error)
  await Promise.all(servers.map((server) => server.close().catch(console.error)))
  process.exit()
}
process.on("SIGTERM", close)
process.on("SIGINT", close)

// The first request resumes work that the last run left waiting, so don't wait for a browser.
await openPage(port).catch(console.error)
console.log(`Adeptus Code ${commit} is running at ${servers.map(({ url }) => url).join(" and ")}`)
