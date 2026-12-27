import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "@effect/vitest"
import { Effect, Option, Stream } from "effect"
import { codexTurn as turnWithMail } from "./codex.server"
import { codexGuardKey } from "./guard.server"
import { Mail } from "./mail.server"
import type { TurnEvent } from "../../model/turn"

const codexTurn = (...args: Parameters<typeof turnWithMail>) => Stream.provide(turnWithMail(...args), Mail.layer)

// Exercise the stdio boundary, including the order of login, permission checks and prompt delivery.
const run = (scenario: string) => Effect.provide(withMail(scenario), Mail.layer)
const withMail = (scenario: string) => Stream.runCollect(turnOf(scenario))
const turnOf = (scenario: string) => turnWithMail(
  "review", { mode: scenario === "build" || scenario === "delivery" || scenario === "unreviewed" ? "build" : scenario === "full" ? "full" : "plan", model: "gpt-6.2-sol", effort: "max" }, Option.some("saved"),
  { url: "http://localhost/api/mcp", token: "fixture", replyTo: scenario === "build" || scenario === "full" ? undefined : ["verified-sender"], env: {} },
  [process.execPath, "-e", `
    const scenario = process.argv[1]
    let routed = false, steered
    const send = v => console.log(JSON.stringify(v))
    require('node:readline').createInterface({input:process.stdin}).on('line', line => {
      const {id, method, params} = JSON.parse(line)
      const result = result => send({id, result})
      if (method === 'initialize') return result({})
      if (method === 'initialized') return
      if (method === 'account/read') return result({account: scenario === 'missing' ? null : {type: scenario === 'apiKey' ? 'apiKey' : 'chatgpt'}})
      if (method === 'hooks/list') return result({data:[{hooks: scenario === 'unguarded' ? [] : [{key:${JSON.stringify(codexGuardKey)}, currentHash:'h', trustStatus: scenario === 'untrusted' ? 'untrusted' : 'trusted', enabled: scenario !== 'disabled'}]}]})
      if (method === 'thread/resume' && params.threadId === 'saved') {
        const mode = ['build', 'delivery', 'unreviewed'].includes(scenario) ? 'build' : scenario === 'full' ? 'full' : 'plan'
        const build = mode !== 'plan'
        const [approval, reviewer, sandbox, confirmed] = {plan:['never', undefined, 'read-only', 'readOnly'],
          build:['on-request', 'auto_review', 'workspace-write', 'workspaceWrite'], full:['never', undefined, 'danger-full-access', 'dangerFullAccess']}[mode]
        const server = params.config.mcp_servers['adeptus-code']
        if (params.approvalPolicy !== approval || params.approvalsReviewer !== reviewer || params.sandbox !== sandbox ||
            params.config.sandbox_workspace_write?.network_access !== (mode === 'build' ? true : undefined) ||
            server.default_tools_approval_mode || server.enabled_tools.join() !== 'list_threads,ask_user,set_plan,report' + (build ? ',send_message,create_thread,stop_helper,set_aside,change_model,reopen_goal' : '') ||
            server.enabled_tools.some(name => (server.tools[name]?.approval_mode === 'approve') === (name === 'list_threads'))) process.exit(1)
        return result({thread:{id:'saved'}, model:params.model, modelProvider:params.modelProvider,
          approvalPolicy:params.approvalPolicy, approvalsReviewer:scenario === 'unreviewed' ? 'user' : params.approvalsReviewer,
          sandbox:{type:scenario === 'unsafe' ? 'workspaceWrite' : confirmed}})
      }
      if (method === 'thread/inject_items') {
        const note = params.items[0]
        if (routed || params.threadId !== 'saved' || note.role !== 'developer' || !note.content[0].text.includes('verified-sender')) process.exit(1)
        routed = true
        return result({})
      }
      // The turn asks for max, which Codex doesn't have, so it starts at xhigh.
      if (method === 'account/rateLimits/read' && scenario !== 'out-silent') {
        const window = (usedPercent, resetsAt) => ({usedPercent, windowDurationMins:300, resetsAt})
        const week = {limitId:'codex', normalModelSlug:null, primary:window(100, 1798155600), secondary:window(100, 1798387200)}
        const own = {limitId:'sol', normalModelSlug:'gpt-6.2-sol', primary:window(100, 1798155600), secondary:null}
        const fine = {limitId:'codex', primary:window(99, 1798155600), secondary:null}
        if (scenario === 'out-error') return send({id, error:{message:'no'}})
        return result({rateLimits: week, rateLimitsByLimitId: scenario === 'out-model' ? {codex:fine, sol:own} : scenario === 'out-other' ? {codex:fine, astra:{...own, limitId:'astra', normalModelSlug:'gpt-6.3-astra'}} : {codex:week}})
      }
      if (method === 'account/rateLimits/read') process.exit(0)
      if (method === 'turn/steer') return steered(id, params)
      if (steered && scenario.startsWith('now')) return steered(id, method, params)
      if (method !== 'turn/start' || params.input[0].text !== 'review' || params.effort !== 'xhigh' || routed !== (scenario === 'delivery')) process.exit(1)
      result({turn:{id:'now'}})
      const notify = (method, data) => send({method,params:{threadId:'saved', ...data}})
      if (scenario.startsWith('steer')) return steered = (id, {threadId, expectedTurnId, clientUserMessageId, input}) => {
        if (threadId !== 'saved' || expectedTurnId !== 'now') process.exit(1)
        if (scenario === 'steer-late') send({id, error:{code:-32600, message:'no active turn to steer'}})
        else {
          send({id, result:{turnId:'now'}})
          notify('item/completed',{item:{type:'userMessage', id:'p', content:[]}})
          for (const at of ['started', 'completed']) notify('item/' + at,{item:{type:'userMessage', id:'u', clientId:clientUserMessageId, content:[]}})
          notify('item/completed',{item:{type:'agentMessage', id:'r', text:'Read: ' + input[0].text}})
        }
        notify('turn/completed',{turn:{status:'completed', durationMs:450}})
      }
      if (scenario.startsWith('now')) {
        const command = (id, processId) => ({type:'commandExecution', id, processId, command:id})
        const usage = totalTokens => notify('thread/tokenUsage/updated',{tokenUsage:{total:{totalTokens}, last:{totalTokens:1}}})
        notify('item/started',{item:command('server', '1')})
        usage(1)
        notify('item/started',{item:command('npm test', '2')})
        notify('item/started',{item:command('npm run lint', '3')})
        const killed = []
        return steered = (id, method, params) => {
          if (method === 'turn/interrupt') {
            if (params.threadId !== 'saved' || params.turnId !== 'now') process.exit(1)
            send({id, result:{}})
            return notify('turn/completed',{turn:{status: scenario === 'now-late' ? 'completed' : 'interrupted', durationMs:450}})
          }
          if (method === 'thread/backgroundTerminals/terminate') {
            killed.push(params.processId)
            send(scenario === 'now-refused' ? {id, error:{message:'unknown method'}} : {id, result:{terminated:true}})
            return notify('item/completed',{item:{...command(params.processId === '2' ? 'npm test' : 'npm run lint', params.processId), status:'failed'}})
          }
          if (method !== 'turn/start' || params.effort !== 'xhigh') process.exit(1)
          send({id, result:{turn:{id:'next'}}})
          notify('item/completed',{item:{type:'userMessage', id:'u', clientId:params.clientUserMessageId, content:[]}})
          notify('item/completed',{item:{type:'agentMessage', id:'r', text:killed.join() + ' ' + params.input[0].text}})
          notify('turn/completed',{turn:{status:'completed', durationMs:50}})
        }
      }
      if (scenario.startsWith('ask')) {
        const colour = {title:'Which colour?', options:['Blue (Recommended)','Green']}
        const questions = scenario === 'ask' ? [colour] : scenario === 'ask-open' ? [{title:'Which name?', options:null}] : [colour, {title:'Which name?'}]
        const item = {type:'agentMessage',id:'q',text:'As Codex words it',delivery:'async',questions}
        notify('item/started',{item})
        notify('item/completed',{item})
        return notify('turn/completed',{turn:{status:'completed', durationMs:450}})
      }
      if (scenario.startsWith('out')) {
        send({method:'account/rateLimits/updated', params:{rateLimits:{limitId:'codex', primary:{usedPercent:100, windowDurationMins:10080, resetsAt:1798387200}, secondary:null}}})
        return notify('turn/completed',{turn:{status:'failed',error:{message:"You've hit your usage limit.", codexErrorInfo:'usageLimitExceeded', additionalDetails:null}}})
      }
      if (scenario === 'limit') return notify('turn/completed',{turn:{status:'failed',error:{message:'Usage limit reached'}}})
      notify('thread/tokenUsage/updated',{tokenUsage:{total:{totalTokens:1030,cachedInputTokens:820},last:{totalTokens:30,cachedInputTokens:20},modelContextWindow:400}})
      const item = {type:'commandExecution',id:'a',command:'pwd'}
      notify('item/started',{item})
      notify('item/completed',{item:{...item,status:'completed',aggregatedOutput:'home'}})
      notify('item/agentMessage/delta',{itemId:'b',delta:'yes'})
      notify('item/completed',{item:{type:'agentMessage',id:'b',text:'yes'}})
      notify('thread/tokenUsage/updated',{tokenUsage:{total:{totalTokens:1050,cachedInputTokens:830},last:{totalTokens:20,cachedInputTokens:10}}})
      // The last one comes twice.
      for (const _ of 'ab') notify('thread/tokenUsage/updated',{tokenUsage:{total:{totalTokens:1130,cachedInputTokens:890},last:{totalTokens:80,cachedInputTokens:60}}})
      if (scenario === 'cut') return notify('turn/completed',{turn:{status:'interrupted'}})
      notify('turn/completed',{turn:{status:'completed', durationMs:450}})
    })`, scenario], 0,
)

it.live("resumes a ChatGPT session with read-only tools and emits streamed text once", () =>
  Effect.gen(function* () {
    expect(yield* run("ok")).toEqual([
      { _tag: "start", session: "saved", provider: "codex", model: "gpt-6.2-sol" },
      { _tag: "spent", tokens: 30, cached: 20 },
      expect.objectContaining({ _tag: "tool", name: "Bash", detail: "pwd", used: 30, limit: 400 }),
      { _tag: "tool-done", id: "a", ok: true, output: "home" },
      { _tag: "text-start" }, { _tag: "text", text: "yes" },
      { _tag: "spent", tokens: 50, cached: 30 }, { _tag: "spent", tokens: 130, cached: 90 }, { _tag: "done", ok: true, ms: 450, tokens: 130, cached: 90 },
    ])
  }),
)

it.live("keeps what a turn had used by the time it was cut short", () =>
  Effect.gen(function* () {
    expect((yield* run("cut")).slice(-2)).toEqual([{ _tag: "spent", tokens: 130, cached: 90 }, { _tag: "failed", reason: "Codex interrupted the turn." }])
  }),
)

it.live("reports a question asked with Codex's own tool, with the option it recommends", () =>
  Effect.gen(function* () {
    const asked = (scenario: string) => Effect.map(run(scenario), (events) => events.filter(({ _tag }) => _tag === "text" || _tag === "ask"))
    const text = { _tag: "text", text: "As Codex words it" }
    expect(yield* asked("ask")).toEqual([text, { _tag: "ask", question: "Which colour?", recommended: "Blue", others: ["Green"] }])
    expect(yield* asked("ask-open")).toEqual([text, { _tag: "ask", question: "Which name?", recommended: "Decide this yourself.", others: [] }])
    expect(yield* asked("ask-two")).toEqual([text, { _tag: "ask", question: text.text, recommended: "Go with what you recommend for each.", others: [] }])
  }),
)

it.live("hands over a message in the middle of a turn, and says so only once the agent has it", () =>
  Effect.gen(function* () {
    const event = { _tag: "read" as const, id: "one", text: "Also this" }
    const steer = (scenario: string) => Effect.gen(function* () {
      yield* (yield* Mail).post({ event, input: "Note: also this" })
      return yield* withMail(scenario)
    }).pipe(Effect.provide(Mail.layer))
    expect(yield* steer("steer")).toEqual([expect.objectContaining({ _tag: "start" }), event, { _tag: "text-start" }, { _tag: "text", text: "Read: Note: also this" }, { _tag: "done", ok: true, ms: 450 }])
    // One that Codex refuses stays unread, and the turn is fine.
    expect(yield* steer("steer-late")).toEqual([expect.objectContaining({ _tag: "start" }), { _tag: "done", ok: true, ms: 450 }])
  }),
)

it.live("cuts the commands that the agent waits for, leaves its dev server, and goes on with the message", () =>
  Effect.gen(function* () {
    const event = { _tag: "read" as const, id: "one", text: "Use blue" }
    const cut = (scenario: string) => Effect.gen(function* () {
      const mail = yield* Mail
      const seen: Array<TurnEvent> = []
      yield* turnOf(scenario).pipe(Stream.runForEach((event) => {
        seen.push(event)
        return event._tag === "tool" && event.name === "Bash" && event.detail === "npm run lint" ? mail.post({ event: { _tag: "read", id: "one", text: "Use blue" }, input: "Use blue", now: true }) : Effect.void
      }))
      return seen.filter(({ _tag }) => !["start", "tool", "spent", "text-start"].includes(_tag))
    }).pipe(Effect.provide(Mail.layer), Effect.timeout("15 seconds"))
    // None of the commands counts as failed, and neither does the turn.
    const cutShort = [
      { _tag: "cut", id: "one", steps: ["npm test", "npm run lint"], what: "npm test", after: 0 }, event,
      { _tag: "text", text: expect.stringMatching(/^2,3 Note from the server: .*Cut short: `npm test`[^]*Use blue$/) },
      { _tag: "done", ok: true, ms: 500, tokens: 1 },
    ]
    expect(yield* cut("now")).toEqual(cutShort)
    // A Codex without that call goes on all the same.
    expect(yield* cut("now-refused")).toEqual(cutShort)
    // The turn was over before the cut, so the message stays for the next one.
    expect(yield* cut("now-late")).toEqual([{ _tag: "done", ok: true, ms: 450, tokens: 1 }])
  }),
)

it.live("asks for what each mode allows, and preapproves only the workspace messaging tools", () =>
  Effect.gen(function* () {
    expect((yield* run("build")).at(-1)?._tag).toBe("done")
    expect((yield* run("delivery")).at(-1)?._tag).toBe("done")
    expect((yield* run("full")).at(-1)?._tag).toBe("done")
  }),
)

it.live("refuses non-plan accounts and sandbox changes, and preserves usage errors", () =>
  Effect.gen(function* () {
    for (const scenario of ["missing", "apiKey"]) {
      expect(yield* run(scenario)).toEqual([{ _tag: "failed", reason: expect.stringContaining("Connect your plans") }])
    }
    expect(yield* run("unreviewed")).toEqual([{ _tag: "failed", reason: expect.stringContaining("permissions") }])
    expect(yield* run("unsafe")).toEqual([{ _tag: "failed", reason: expect.stringContaining("permissions") }])
    // The hook that holds back risky commands must run, or the turn doesn't.
    for (const scenario of ["unguarded", "untrusted", "disabled"]) {
      expect(yield* run(scenario)).toEqual([{ _tag: "failed", reason: expect.stringContaining("force-pushes") }])
    }
    expect((yield* run("limit")).at(-1)).toEqual({ _tag: "failed", reason: "Usage limit reached" })
  }),
)

it.live("asks Codex until when its plan ran out, once a turn hits a limit", () =>
  Effect.gen(function* () {
    const last = (scenario: string) => Effect.map(run(scenario), (events) => events.at(-1))
    const out = { _tag: "failed", reason: "Your ChatGPT plan ran out." }
    // The five hours end before the week does.
    expect(yield* last("out")).toEqual({ ...out, limit: { until: 1798387200_000 } })
    expect(yield* last("out-model")).toEqual({ _tag: "failed", reason: "Your ChatGPT plan ran out of GPT-6.2 Sol.", limit: { models: ["gpt-6.2-sol"], until: 1798155600_000 } })
    // Another model's limit says nothing of this one.
    expect(yield* last("out-other")).toEqual({ ...out, limit: {} })
    // Without an answer, what it said during the turn counts.
    for (const scenario of ["out-error", "out-silent"]) expect(yield* last(scenario)).toEqual({ ...out, limit: { until: 1798387200_000 } })
  }),
)

it.live("says that Codex didn't answer when it is too slow, after a second try", () =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(Effect.promise(() => mkdtemp(join(tmpdir(), "slow-codex-"))), (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })))
    yield* Effect.promise(() => writeFile(join(dir, "codex"), `#!/bin/sh
echo started >> '${join(dir, "log")}'
exec /bin/sleep 60
`))
    yield* Effect.promise(() => chmod(join(dir, "codex"), 0o755))
    // Each try is long enough for the script to start: a new file can take over 3 seconds on a busy computer.
    const events = yield* Stream.runCollect(codexTurn("review", { mode: "plan", model: "gpt-6.2-sol", effort: "high" }, Option.none(),
      { url: "http://localhost/api/mcp", token: "fixture", env: { PATH: dir } }, undefined, 0, undefined, undefined, ["8 seconds", "8 seconds"]))
    expect(events).toEqual([{ _tag: "failed", reason: expect.stringContaining("Codex didn't answer") }])
    expect(yield* Effect.promise(() => readFile(join(dir, "log"), "utf8"))).toBe("started\nstarted\n")
  }), 30_000)
