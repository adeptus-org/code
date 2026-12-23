import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { Effect } from "effect"
import { expect, it } from "@effect/vitest"
import { claudeBrowser, codexBrowser } from "./browser.server"

it.live("starts the browser tools in their own folder, and keeps the one that escapes the sandbox from both agents", () =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.promise(() => mkdtemp(join(tmpdir(), "browser-"))),
      (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
    )
    // A space, a quote and a dollar sign, which a shell would take apart.
    const folder = join(dir, "it's $HOME", "thread")
    const codex = codexBrowser(folder)
    const child = yield* Effect.acquireRelease(
      Effect.sync(() => spawn(codex.command, codex.args, { stdio: ["pipe", "pipe", "ignore"] })),
      (child) => Effect.sync(() => { child.kill() }),
    )
    const names = yield* Effect.callback<ReadonlyArray<string>>((resume) => {
      createInterface({ input: child.stdout }).on("line", (line) => {
        const { result } = JSON.parse(line)
        if (result?.tools) resume(Effect.succeed(result.tools.map(({ name }: { name: string }) => name)))
      })
      const send = (message: object) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n")
      send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } })
      send({ method: "notifications/initialized" })
      send({ id: 2, method: "tools/list" })
    }).pipe(Effect.timeout("30 seconds"))
    expect(existsSync(folder)).toBe(true)
    expect(names).toEqual(expect.arrayContaining(["browser_navigate", "browser_take_screenshot"]))
    // A new version could rename the unsafe tool, and then nothing would hold it back.
    const unsafe = names.filter((name) => /unsafe|run_code/.test(name))
    expect(unsafe).toHaveLength(1)
    expect(codex.disabled_tools).toEqual(unsafe)
    const claude = claudeBrowser(folder)
    expect(claude[claude.indexOf("--disallowedTools") + 1]).toBe("mcp__browser__" + unsafe[0])
  }), 40_000)
