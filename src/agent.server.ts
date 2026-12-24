import { execFileSync, spawn, type ChildProcess } from "node:child_process"
import { Effect } from "effect"
import type { Mode } from "./threads"

/** Limit the trace kept for any one tool input or result. */
export const clip = (text: string) => text.length > 20_000 ? text.slice(0, 20_000) + "\n… cut short" : text

/** Keep text, but don't store binary attachments in the thread log. */
export const resultBlocks = (blocks: ReadonlyArray<unknown>) => {
  const tools: string[] = []
  const lines: string[] = []
  for (const block of blocks) {
    const value = typeof block === "object" && block !== null ? block as Record<string, unknown> : {}
    const type = String(value.type ?? "attachment").replaceAll("_", " ")
    if (typeof value.text === "string") lines.push(value.text)
    else if (typeof value.tool_name === "string") tools.push(value.tool_name)
    else {
      const source = value.source as { data?: unknown } | undefined
      const data = source?.data ?? value.data
      const bytes = typeof data === "string" ? Buffer.byteLength(data, "base64") : Buffer.byteLength(JSON.stringify(block))
      lines.push(type.charAt(0).toUpperCase() + type.slice(1) + " · " + (bytes < 1024 ? `${bytes} B` : `${Math.round(bytes / 1024)} KB`))
    }
  }
  if (tools.length) lines.unshift(`Loaded ${tools.length} tool${tools.length === 1 ? "" : "s"}: ${tools.join(", ")}`)
  return lines.join("\n")
}

// A tool can outlive the CLI. Stop the entire process group when the turn's scope closes.
const stop = (child: ChildProcess, grace: number) => {
  const signal = (name: NodeJS.Signals) => {
    try {
      process.kill(-child.pid!, name)
    } catch {
      // The group is already gone.
    }
  }
  if (child.pid === undefined) return
  signal("SIGTERM")
  if (grace === 0) return signal("SIGKILL")
  setTimeout(() => signal("SIGKILL"), grace).unref()
}

/** Every process `root` started, however deep. Codex runs each command in a group of its own, and
 * cleans up only when it gets time to: a server that is exiting has none to give. */
const descendants = (root: number) => {
  try {
    const table = execFileSync("ps", ["-axo", "pid=,ppid="], { encoding: "utf8" })
      .trim().split("\n").map((line) => line.trim().split(/\s+/).map(Number))
    const found = [root]
    for (const parent of found) for (const [pid, ppid] of table) if (ppid === parent) found.push(pid!)
    return found.slice(1)
  } catch {
    return []
  }
}

const shutdown = ["exit", "SIGINT", "SIGTERM", "SIGHUP"] as const
// Every agent at work listens for these, and any number may be. Node takes more than 10 for a leak.
process.setMaxListeners(0)

export const agentProcess = ([file, ...args]: ReadonlyArray<string>, cwd: string, grace = 3000, env = process.env) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const child = spawn(file!, args, { cwd, env, detached: true, stdio: ["pipe", "pipe", "pipe"] })
      const onExit = (signal: unknown) => {
        // Listed first: once the CLI is gone, nothing links its commands to it.
        const commands = child.pid === undefined ? [] : descendants(child.pid)
        stop(child, 0)
        for (const pid of commands) {
          try {
            process.kill(pid, "SIGKILL")
          } catch {
            // It has already ended.
          }
        }
        // Listening for a signal replaces Node's default of exiting on it, so exit as it would.
        if (typeof signal === "string" && process.listenerCount(signal) === 0) process.kill(process.pid, signal)
      }
      for (const name of shutdown) process.once(name, onExit)
      child.once("close", () => shutdown.forEach((name) => process.off(name, onExit)))
      // An early exit breaks the pipe. The close handler reports the error.
      child.stdin.on("error", () => {})
      return child
    }),
    (child) => Effect.sync(() => stop(child, grace)),
  )

/** The workspace's tools that a turn has. A plan changes nothing. Only a helper has goals to mark, and
 * only another thread can have helpers. */
export const toolsFor = (mode: Mode, helper: boolean) => {
  const acts = mode !== "plan"
  return {
    has: ["list_threads", "ask_user", ...(helper ? ["goal_done"] : ["set_plan", "report"]), ...(acts ? ["send_message", ...(helper ? [] : ["create_thread", "stop_helper", "reopen_goal"])] : [])],
    lacks: [...(helper ? ["set_plan", "report", "create_thread", "stop_helper", "reopen_goal"] : ["goal_done"])],
  }
}

/** Told to every agent that has the workspace's tools. Without it, most of them put a question only
 * in their reply, where nothing tells the user that the thread waits. */
const askInstructions =
  "You work in Adeptus Code. The user is often away from this thread and sees what needs them in their inbox. " +
  "Whenever you need their answer before you can go on, call the ask_user tool of the adeptus-code server, also when they told you to ask them. " +
  "A question that is only in your reply doesn't reach the inbox. " +
  "Decide yourself what they didn't reserve for themselves, and don't use ask_user for optional follow-ups or offers of more work."

/** Told to a thread that can have helpers. Without it, agents do everything themselves, however large. */
const leadInstructions = [
  "You lead the work in this thread. The user says what they want, and you decide who does it: they don't have to ask for helpers. What they or the project's guidance files say about this comes first.",
  [
    "- Answer questions and make changes of a few lines yourself.",
    "- Give every larger change to a helper with create_thread, so that the user can still talk to you while it is built. Parts that change different files go to one helper each, at the same time. Parts that change the same files go to one helper, and so do a change, its tests and its docs.",
    "- After a helper's change is merged, start another helper with tests_only to test it the way a user would. The helper that built it doesn't test it for you.",
    "- Send what the test finds to the helper that built it, then have the same tester check the fix. When the same change fails its test three times, ask the user.",
    "- The work is done once its test passes. Then tell the user what changed, and what nobody could test.",
  ].join("\n"),
].join("\n\n")

/** What an agent is told besides its prompt, by the tools its turn has. */
export const standingInstructions = ({ has }: ReturnType<typeof toolsFor>) =>
  askInstructions + (has.includes("create_thread") ? "\n\n" + leadInstructions : "")
