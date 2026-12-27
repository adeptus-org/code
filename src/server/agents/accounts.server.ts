import { execFile, type ChildProcess } from "node:child_process"
import { accessSync, constants } from "node:fs"
import { delimiter, join } from "node:path"
import { createInterface } from "node:readline"
import { Clock, Context, type Duration, Effect, Fiber, FiberMap, Layer, Option, Schema, Struct, SubscriptionRef } from "effect"
import { agentProcess } from "./agent.server"
import type { Account, Provider } from "../../model/threads"
import { Refused } from "../refused.server"

// Signing in runs each agent's own official login, which keeps its own credentials. This server
// passes on the link and the code, and never sees a password or a token.

export const installed = (name: string, path = process.env.PATH) => path?.split(delimiter).some((dir) => {
  try {
    accessSync(join(dir, name), constants.X_OK)
    return true
  } catch {
    return false
  }
}) ?? false

const claudeStatus = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({
  loggedIn: Schema.Boolean, authMethod: Schema.optional(Schema.String), apiProvider: Schema.optional(Schema.String),
})))
const codexLine = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({
  id: Schema.optional(Schema.Finite),
  method: Schema.optional(Schema.String),
  error: Schema.optional(Schema.Struct({ message: Schema.String })),
  result: Schema.optional(Schema.Struct({ verificationUrl: Schema.optional(Schema.String), userCode: Schema.optional(Schema.String) })),
  params: Schema.optional(Schema.Struct({ success: Schema.optional(Schema.Boolean), error: Schema.optional(Schema.NullOr(Schema.String)) })),
})))

/** The environment of a login: without API keys, which would bill an account instead of the plan. */
export const planEnv = (): NodeJS.ProcessEnv => Struct.omit(process.env, ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "OPENAI_API_KEY", "CODEX_API_KEY"])

interface Asked { readonly cwd?: string; readonly env: NodeJS.ProcessEnv; readonly patience: Duration.Input }
/** What a program prints, or nothing when it didn't answer: it took longer than `patience`, didn't start
 * or was killed. */
const answerOf = ([file, ...args]: ReadonlyArray<string>, { patience, ...options }: Asked) =>
  Effect.callback<{ readonly ok: boolean; readonly out: string; readonly err: string } | undefined>((resume) => {
    const child = execFile(file!, args, options, (error, out, err) =>
      resume(Effect.succeed(error !== null && typeof error.code !== "number" ? undefined : { ok: error === null, out, err })))
    return Effect.sync(() => { child.kill() })
  }).pipe(Effect.timeoutOption(patience), Effect.map(Option.getOrUndefined))

/** Whether Claude Code is signed in to a plan, or nothing when it didn't say. That isn't a no. */
export const claudeConnected = (command: ReadonlyArray<string>, asked: Asked) =>
  Effect.map(answerOf([...command, "auth", "status", "--json"], asked), (answer) => Option.getOrUndefined(Option.map(claudeStatus(answer?.out ?? ""),
    ({ loggedIn, authMethod, apiProvider }) => loggedIn && authMethod === "claude.ai" && apiProvider === "firstParty")))
/** The same of Codex, which answers in words. */
const codexConnected = (command: ReadonlyArray<string>, asked: Asked) =>
  Effect.map(answerOf([...command, "login", "status"], asked), (answer) => {
    const said = answer ? answer.out + answer.err : ""
    return /logged in/i.test(said) ? answer!.ok && said.includes("ChatGPT") : undefined
  })

export interface AccountsOptions {
  /** The programs to run, for tests. */
  readonly commands?: Readonly<Record<Provider, ReadonlyArray<string>>>
  /** How long an answer about the plans stands before `known` asks again, in milliseconds. */
  readonly fresh?: number
  /** How long an agent may take to answer. */
  readonly patience?: Duration.Input
}

export const makeAccounts = ({ commands, fresh = 60_000, patience = "15 seconds" }: AccountsOptions = {}) =>
  Effect.gen(function* () {
    const programs = commands ?? { claude: ["claude"], codex: ["codex"] }
    /** The logins in progress, and why the last one failed. */
    const logins = yield* SubscriptionRef.make<Partial<Record<Provider, Account>>>({})
    const version = yield* SubscriptionRef.make(0)
    /** What each agent said last, and when it was asked. */
    const states = new Map<Provider, Account["state"]>()
    let asked = -Infinity
    const running = yield* FiberMap.make<Provider | "check">()
    const children = new Map<Provider, ChildProcess>()

    const show = (provider: Provider, account: Account | undefined) =>
      Effect.andThen(
        SubscriptionRef.update(logins, (all) => ({ ...all, [provider]: account })),
        SubscriptionRef.update(version, (n) => n + 1),
      )

    /** Whether the agent is signed in, or nothing when it didn't answer. */
    const connected = (provider: Provider) => (provider === "claude" ? claudeConnected : codexConnected)(programs[provider], { env: planEnv(), patience })
    /** Keeps what an agent said. */
    const learn = (provider: Provider, state: Account["state"]) => Effect.suspend(() => {
      if (states.get(provider) === state) return Effect.void
      states.set(provider, state)
      return SubscriptionRef.update(version, (n) => n + 1)
    })

    const read = (provider: Provider) =>
      Effect.gen(function* () {
        const login = (yield* SubscriptionRef.get(logins))[provider]
        if (login?.state === "connecting") return login
        if (!commands && !installed(provider)) return yield* Effect.as(learn(provider, "missing"), { state: "missing" } satisfies Account)
        // A login that failed here may have been finished elsewhere since, so the agent is asked again.
        const now = yield* connected(provider)
        if (now !== undefined) yield* learn(provider, now ? "connected" : "disconnected")
        if (now) return { state: "connected" } satisfies Account
        // Without an answer, what it said last still stands.
        return login ?? ({ state: now === undefined ? states.get(provider) ?? "unanswered" : "disconnected" } satisfies Account)
      })
    const check = Effect.all([read("claude"), read("codex")], { concurrency: 2, discard: true })

    /** How the plans were when the agents were last asked, without waiting for them. An older answer has
     * them asked again meanwhile, and `changes` tells if that is another one. */
    const known = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      if (now - asked >= fresh) {
        asked = now
        yield* FiberMap.run(running, "check", check, { onlyIfMissing: true })
      }
      return Object.fromEntries(states) as Partial<Record<Provider, Account["state"]>>
    })

    /** The same, but it waits for the agents when they weren't asked lately. One that doesn't answer keeps what it said last. */
    const current = Effect.gen(function* () {
      yield* known
      const check = yield* FiberMap.get(running, "check")
      if (Option.isSome(check)) yield* Fiber.await(check.value)
      return yield* known
    })

    /** Runs Claude Code's login. It prints a link, then waits for the code that page shows, or for
     * a browser on this computer to finish by itself. */
    const claudeLogin = (child: ChildProcess, report: (account: Account) => void, end: (error?: string) => void) => {
      let out = ""
      let url: string | undefined
      let said = ""
      child.stdout!.on("data", (chunk) => {
        out += chunk
        // The link is also a terminal hyperlink, so it ends at an escape character.
        const link = /https:\/\/claude\.(?:ai|com)\/[^\s\p{Cc}]+/u.exec(out)?.[0]
        if (url !== undefined || link === undefined || !/paste code/i.test(out)) return
        url = link
        report({ state: "connecting", url, paste: true })
      })
      child.stderr!.on("data", (chunk) => {
        said = String(chunk).trim().slice(-300)
        if (url !== undefined) report({ state: "connecting", url, paste: true, error: said })
      })
      child.once("close", (code) => end(code === 0 ? undefined : said || "Claude Code ended the sign-in."))
    }

    /** Runs Codex's login by device code, which works from any device. */
    const codexLogin = (child: ChildProcess, report: (account: Account) => void, end: (error?: string) => void) => {
      const send = (method: string, id?: number, params?: object) => child.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n")
      createInterface({ input: child.stdout! }).on("line", (line) => {
        const { id, method, error, result, params } = Option.getOrElse(codexLine(line), () => ({}) as Partial<Option.Option.Value<ReturnType<typeof codexLine>>>)
        if (error) return end(error.message)
        if (id === 1) {
          send("initialized")
          send("account/login/start", 2, { type: "chatgptDeviceCode" })
        } else if (id === 2 && result?.verificationUrl) report({ state: "connecting", url: result.verificationUrl, code: result.userCode })
        else if (method === "account/login/completed") end(params?.success ? undefined : params?.error ?? "ChatGPT did not finish the sign-in.")
      })
      child.stderr!.resume()
      child.once("close", () => end("Codex closed before the sign-in finished."))
      send("initialize", 1, { clientInfo: { name: "adeptus_code", version: "1" } })
    }

    const login = (provider: Provider) =>
      Effect.scoped(Effect.gen(function* () {
        const args = provider === "claude" ? ["auth", "login", "--claudeai"] : ["app-server", "--listen", "stdio://"]
        const child = yield* agentProcess([...programs[provider], ...args], process.cwd(), 1000, planEnv())
        yield* Effect.acquireRelease(Effect.sync(() => children.set(provider, child)), () => Effect.sync(() => children.delete(provider)))
        const context = yield* Effect.context<never>()
        const report = (account: Account) => { Effect.runForkWith(context)(show(provider, account)) }
        return yield* Effect.callback<string | undefined>((resume) => {
          const end = (error?: string) => resume(Effect.succeed(error))
          child.once("error", (error) => end(error.message))
          ;(provider === "claude" ? claudeLogin : codexLogin)(child, report, end)
        })
      })).pipe(
        Effect.timeoutOption("15 minutes"),
        Effect.map(Option.getOrElse((): string | undefined => "Nobody finished the sign-in in 15 minutes.")),
        // After a sign-in, what the agent said before no longer stands.
        Effect.tap((error) => Effect.sync(() => { if (error === undefined) states.delete(provider) })),
        Effect.flatMap((error) => show(provider, error === undefined ? undefined : { state: "disconnected", error })),
        // New thread asks for a plan until its agent says that it is connected.
        Effect.andThen(read(provider)),
        Effect.asVoid,
      )

    /** Starts the official login of `provider`, replacing one that is still open. */
    const connect = Effect.fn("Accounts.connect")(function* (provider: Provider) {
      if (!commands && !installed(provider)) return yield* new Refused({ message: `${provider === "claude" ? "Claude Code" : "Codex"} is not installed on this computer.` })
      yield* FiberMap.remove(running, provider)
      yield* show(provider, { state: "connecting" })
      yield* FiberMap.run(running, provider, login(provider))
    })

    /** Gives Claude Code the code its sign-in page showed. */
    const finish = Effect.fn("Accounts.finish")(function* (code: string) {
      const child = children.get("claude")
      if (child === undefined) return yield* new Refused({ message: "This sign-in is no longer open. Start it again." })
      const { claude } = yield* SubscriptionRef.get(logins)
      if (claude) yield* show("claude", { ...claude, error: undefined })
      yield* Effect.sync(() => child.stdin!.write(code + "\n"))
    })

    const cancel = Effect.fn("Accounts.cancel")(function* (provider: Provider) {
      yield* FiberMap.remove(running, provider)
      yield* show(provider, undefined)
    })

    return { read, known, current, connect, finish, cancel, version: SubscriptionRef.get(version), changes: SubscriptionRef.changes(version) }
  })

/** The plans the agents are signed in to, built once for the server in `appLayer`. */
export class Accounts extends Context.Service<Accounts, Effect.Success<ReturnType<typeof makeAccounts>>>()("harness/Accounts") {
  static readonly layer = Layer.effect(Accounts, Effect.tap(makeAccounts(), ({ known }) => known))
}
