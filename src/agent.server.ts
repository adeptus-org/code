import { spawn, type ChildProcess } from "node:child_process"
import { Effect } from "effect"

/** Limit the trace kept for any one tool input or result. */
export const clip = (text: string) => text.length > 20_000 ? text.slice(0, 20_000) + "\n… cut short" : text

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

const shutdown = ["exit", "SIGINT", "SIGTERM", "SIGHUP"] as const

export const agentProcess = ([file, ...args]: ReadonlyArray<string>, cwd: string, grace = 3000, env = process.env) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const child = spawn(file!, args, { cwd, env, detached: true, stdio: ["pipe", "pipe", "pipe"] })
      const onExit = (signal: unknown) => {
        stop(child, 0)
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
