import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type Duration, Effect } from "effect"
import { expect, it } from "@effect/vitest"
import { makeAccounts } from "./accounts.server"
import type { Account, Provider } from "../../model/threads"

// Stand-ins for the two official logins, speaking as claude 2.1 and codex 0.178 do. A file says who is
// signed in, and another records the environment each login ran with.
const setup = Effect.fnUntraced(function* (patience: Duration.Input = "15 seconds") {
  const dir = yield* Effect.acquireRelease(
    Effect.promise(() => mkdtemp(join(tmpdir(), "accounts-"))),
    (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
  )
  const head = `
    const fs = require("node:fs"), dir = ${JSON.stringify(dir)}, args = process.argv.slice(1).join(" ")
    process.on("SIGTERM", () => process.exit(143))
    const has = (name) => fs.existsSync(dir + "/" + name)
    setInterval(() => {}, 1000)`
  const claude = head + `
    if (args === "auth status --json" && has("slow")) return
    if (args === "auth status --json") {
      console.log(JSON.stringify(has("claude") ? { loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty" } : { loggedIn: false, authMethod: "none", apiProvider: "firstParty" }))
      process.exit(has("claude") ? 0 : 1)
    }
    fs.writeFileSync(dir + "/env", String(process.env.ANTHROPIC_API_KEY))
    const url = "https://claude.ai/oauth/authorize?one"
    process.stdout.write("If the browser didn't open, visit:\\n\\x1b]8;;" + url + "\\x07" + url.slice(0, 20))
    setTimeout(() => process.stdout.write(url.slice(20) + "\\x1b]8;;\\x07\\nPaste code here if prompted > "), 50)
    process.stdin.on("data", (code) => {
      if (!String(code).includes("#")) return console.error("That doesn't look like the full code.")
      fs.writeFileSync(dir + "/claude", String(code)); process.exit(0)
    })`
  const codex = head + `
    if (args === "login status" && has("slow")) return
    if (args === "login status") { console.error(has("codex") ? "Logged in using ChatGPT" : "Not logged in"); process.exit(has("codex") ? 0 : 1) }
    const send = (v) => console.log(JSON.stringify(v))
    require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
      const { id, method, params } = JSON.parse(line)
      if (method === "initialize") send({ id, result: {} })
      if (method !== "account/login/start" || params.type !== "chatgptDeviceCode") return
      send({ id, result: { type: "chatgptDeviceCode", loginId: "l", verificationUrl: "https://auth.openai.com/codex/device", userCode: "AB-12" } })
      const wait = setInterval(() => {
        if (has("refuse")) { clearInterval(wait); send({ method: "account/login/completed", params: { success: false, error: "Code expired" } }) }
        else if (has("codex")) { clearInterval(wait); send({ method: "account/login/completed", params: { success: true, error: null } }) }
      }, 10)
    })`
  const program = (script: string) => [process.execPath, "-e", `(() => {${script}\n})()`, "--"]
  // One that is slow says it is stopped, as a CLI that catches the signal does: with a number.
  const accounts = yield* makeAccounts({ commands: { claude: program(claude), codex: program(codex) }, fresh: 0, patience })
  const until = (provider: Provider, ready: (account: Account) => boolean) =>
    accounts.read(provider).pipe(Effect.delay("10 millis"), Effect.repeat({ until: ready }), Effect.timeout("20 seconds"))
  return { accounts, until, write: (name: string) => Effect.promise(() => writeFile(join(dir, name), "")), remove: (name: string) => Effect.promise(() => rm(join(dir, name))), text: (name: string) => Effect.promise(() => readFile(join(dir, name), "utf8")) }
})

it.live("connects Claude with the code its page shows, and says when the code is wrong", () =>
  Effect.gen(function* () {
    const { accounts, until, text } = yield* setup()
    process.env.ANTHROPIC_API_KEY = "never"
    yield* Effect.addFinalizer(() => Effect.sync(() => delete process.env.ANTHROPIC_API_KEY))
    expect(yield* accounts.read("claude")).toEqual({ state: "disconnected" })
    yield* accounts.connect("claude")
    const open = { state: "connecting", url: "https://claude.ai/oauth/authorize?one", paste: true }
    expect(yield* until("claude", ({ url }) => url !== undefined)).toEqual(open)
    expect(yield* text("env")).toBe("undefined")
    yield* accounts.finish("half")
    expect(yield* until("claude", ({ error }) => error !== undefined)).toEqual({ ...open, error: "That doesn't look like the full code." })
    yield* accounts.finish("all#of-it")
    expect(yield* until("claude", ({ state }) => state !== "connecting")).toEqual({ state: "connected" })
    expect(yield* text("claude")).toBe("all#of-it\n")
    expect((yield* Effect.flip(accounts.finish("late#code"))).message).toContain("no longer open")
  }), 40_000)

it.live("connects ChatGPT with a device code, and can fail, start again and be cancelled", () =>
  Effect.gen(function* () {
    const { accounts, until, write, remove } = yield* setup()
    yield* accounts.connect("codex")
    expect(yield* until("codex", ({ url }) => url !== undefined)).toEqual({ state: "connecting", url: "https://auth.openai.com/codex/device", code: "AB-12" })
    yield* accounts.cancel("codex")
    expect(yield* accounts.read("codex")).toEqual({ state: "disconnected" })
    yield* write("refuse")
    yield* accounts.connect("codex")
    expect(yield* until("codex", ({ error }) => error !== undefined)).toEqual({ state: "disconnected", error: "Code expired" })
    // Signing in somewhere else replaces the failure.
    yield* write("codex")
    expect(yield* accounts.read("codex")).toEqual({ state: "connected" })
    yield* remove("codex")
    yield* remove("refuse")
    yield* accounts.connect("codex")
    yield* until("codex", ({ code }) => code !== undefined)
    yield* write("codex")
    expect(yield* until("codex", ({ state }) => state !== "connecting")).toEqual({ state: "connected" })
  }), 40_000)

it.live("keeps the last answer about the plans, so that nobody waits for the agents", () =>
  Effect.gen(function* () {
    const { accounts, until, write, remove } = yield* setup()
    // Nothing is known before an agent has answered.
    expect(yield* accounts.known).toEqual({})
    yield* write("codex")
    // Each agent answers in its own time.
    yield* accounts.known.pipe(Effect.delay("10 millis"), Effect.repeat({ until: ({ claude, codex }) => claude === "disconnected" && codex === "connected" }), Effect.timeout("20 seconds"))
    // A login here is noticed, and so is a plan that is signed out somewhere else.
    const before = yield* accounts.version
    yield* accounts.connect("claude")
    yield* until("claude", ({ url }) => url !== undefined)
    yield* accounts.finish("all#of-it")
    yield* Effect.map(accounts.known, ({ claude }) => claude).pipe(Effect.delay("10 millis"), Effect.repeat({ until: (claude) => claude === "connected" }), Effect.timeout("20 seconds"))
    expect(yield* accounts.version).toBeGreaterThan(before)
    yield* remove("codex")
    yield* Effect.map(accounts.known, ({ codex }) => codex).pipe(Effect.delay("10 millis"), Effect.repeat({ until: (codex) => codex === "disconnected" }), Effect.timeout("20 seconds"))
  }), 60_000)

it.live("knows nothing of a plan whose agent gives no answer", () =>
  Effect.gen(function* () {
    const accounts = yield* makeAccounts({ commands: { claude: ["/nowhere/claude"], codex: ["/nowhere/codex"] } })
    yield* accounts.known
    expect([yield* accounts.read("claude"), yield* accounts.read("codex")]).toEqual([{ state: "unanswered" }, { state: "unanswered" }])
    expect(yield* accounts.known).toEqual({})
  }))

it.live("doesn't take a plan for signed out when its agent is too slow to say", () =>
  Effect.gen(function* () {
    const { accounts, write, remove } = yield* setup("12 seconds")
    yield* write("claude")
    yield* write("codex")
    for (const provider of ["claude", "codex"] as const) expect(yield* accounts.read(provider)).toEqual({ state: "connected" })
    yield* write("slow")
    expect(yield* Effect.all([accounts.read("claude"), accounts.read("codex")], { concurrency: 2 })).toEqual([{ state: "connected" }, { state: "connected" }])
    expect(yield* accounts.known).toEqual({ claude: "connected", codex: "connected" })
    // Once it answers again, a no is a no.
    yield* remove("slow")
    yield* remove("claude")
    expect(yield* accounts.read("claude")).toEqual({ state: "disconnected" })
  }), 90_000)
