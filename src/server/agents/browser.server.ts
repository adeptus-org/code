import { createRequire } from "node:module"
import { dirname, join } from "node:path"

// Each building turn gets a browser of its own: headless, with an empty profile, and gone when the
// turn ends. Playwright's MCP server drives the Chrome installed on this computer.

const cli = join(dirname(createRequire(import.meta.url).resolve("@playwright/mcp/package.json")), "cli.js")

/** Runs code in the browser's server rather than in the page, which is outside the agent's sandbox. */
const unsafe = "browser_run_code_unsafe"

/** Starts the browser's server in `folder`, where it keeps screenshots and page snapshots. It can't
 * write anywhere else, so they never become changes in the repository. */
const start = (folder: string) => ({
  command: "/bin/sh",
  args: [
    "-c", 'mkdir -p "$0" && cd "$0" && exec "$@"', folder,
    process.execPath, cli, "--headless", "--isolated", "--ignore-roots", "--output-dir", folder, "--file-paths", "absolute",
  ],
})

/** The browser as Claude Code's flags. */
export const claudeBrowser = (folder: string): ReadonlyArray<string> => [
  "--mcp-config", JSON.stringify({ mcpServers: { browser: start(folder) } }),
  "--allowedTools", "mcp__browser",
  "--disallowedTools", "mcp__browser__" + unsafe,
]

/** The browser as an entry of Codex's `mcp_servers`. */
export const codexBrowser = (folder: string) => ({ ...start(folder), disabled_tools: [unsafe], default_tools_approval_mode: "approve" })
