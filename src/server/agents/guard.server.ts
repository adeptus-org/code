import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs"
import { homedir } from "node:os"
import { basename, join, resolve, sep } from "node:path"
import { Match } from "effect"

// What an agent may not run until the user approves it: rewriting or deleting what was pushed, and
// making something live. Both agents ask before each shell command, through a hook in their CLI.
// It reads the command, not what the command goes on to do: a script that deploys under a harmless
// name gets past it.

/** Asks this server about the command on stdin, and refuses it unless the server lets it through,
 * also when it can't be reached. */
const ask =
  `answer=$(curl -s --noproxy '*' --max-time 20 --fail-with-body --data-binary @- -H 'content-type: application/json' ` +
  `-H "authorization: Bearer $ADEPTUS_CODE_GUARD_TOKEN" "$ADEPTUS_CODE_GUARD_URL") || ` +
  `{ echo "\${answer:-Adeptus Code could not check this command, so it did not run.}" >&2; exit 2; }`

/** The hook's command. Claude Code repeats it to the agent with each refusal, so it is short, and
 * `ask` comes from the environment. */
const hook = 'eval "${ADEPTUS_CODE_GUARD:-exit 2}"'

/** The tools that run a shell command, and those that change files, by their names in both agents. */
const matcher = "Bash|Monitor|Edit|Write|MultiEdit|NotebookEdit|apply_patch"

export const guardPath = "/api/guard"
/** What the hook needs from the environment of the CLI that runs it. */
export const guardEnv = (origin: string, token: string) => ({ ADEPTUS_CODE_GUARD: ask, ADEPTUS_CODE_GUARD_URL: origin + guardPath, ADEPTUS_CODE_GUARD_TOKEN: token })

/** The hook as Claude Code's flags. */
export const claudeGuard: ReadonlyArray<string> = [
  "--settings", JSON.stringify({ hooks: { PreToolUse: [{ matcher, hooks: [{ type: "command", command: hook }] }] } }),
]

/** Codex's name for the hook. */
export const codexGuardKey = "/<session-flags>/config.toml:pre_tool_use:0:0"
/** The hook as Codex's flags. Codex runs only a hook whose hash is trusted, and says itself which
 * hash that is. */
export const codexGuard = (hash?: string): ReadonlyArray<string> => [
  "-c", `hooks.PreToolUse=[{matcher=${JSON.stringify(matcher)},hooks=[{type="command",command=${JSON.stringify(hook)}}]}]`,
  ...(hash === undefined ? [] : ["-c", `hooks.state={${JSON.stringify(codexGuardKey)}={trusted_hash=${JSON.stringify(hash)}}}`]),
]

/** One command of a script: its words without their quotes, and what a here-document feeds it. */
interface Command {
  readonly words: Array<string>
  input: string
}

/** Every command in a shell script, also those in a chain, a group or a substitution. It knows
 * enough of the syntax to tell a command from text that only mentions one. */
const commandsIn = (source: string): ReadonlyArray<Command> => {
  const found: Array<Command> = []
  let at = 0

  /** Reads commands up to `close`, or the end. */
  const script = (close?: string) => {
    let command: Command = { words: [], input: "" }
    let word: string | undefined
    // A redirect's target isn't a word of the command.
    let target = false
    const documents: Array<{ readonly end: string; readonly tabs: boolean; readonly plain: boolean; readonly command: Command }> = []
    const endWord = () => {
      if (word !== undefined && !target) command.words.push(word)
      if (word !== undefined) target = false
      word = undefined
    }
    const endCommand = () => {
      endWord()
      if (command.words.length) found.push(command)
      command = { words: [], input: "" }
      target = false
    }
    const add = (text: string) => {
      word = (word ?? "") + text
    }
    while (at < source.length) {
      const char = source[at]!
      const rest = source.slice(at, at + 3)
      if (char === close) break
      if (char === "\\") {
        if (source[at + 1] !== "\n") add(source[at + 1] ?? "")
        at += 2
      } else if (rest.startsWith("$'")) {
        const [text] = /^\$'(?:\\[^]|[^'\\])*'?/.exec(source.slice(at))!
        add(text.slice(2, -1))
        at += text.length
      } else if (char === "'") {
        const end = source.indexOf("'", at + 1)
        add(source.slice(at + 1, end < 0 ? undefined : end))
        at = end < 0 ? source.length : end + 1
      } else if (char === '"') {
        at++
        add(quoted('"'))
        at++
      } else if (rest.startsWith("$(") || rest.startsWith("<(") || rest.startsWith(">(")) {
        add("$")
        at += 2
        script(")")
        at++
      } else if (char === "`") {
        add("$")
        at++
        script("`")
        at++
      } else if (char === "#" && word === undefined) {
        while (at < source.length && source[at] !== "\n") at++
      } else if (rest.startsWith("<<") && rest !== "<<<") {
        endWord()
        const [text, tabs, quote, end] = /^<<(-?)[ \t]*(['"\\]?)([^\s'";|&<>()]+)['"]?/.exec(source.slice(at)) ?? ["<<", "", "", ""]
        if (end) documents.push({ end, tabs: tabs === "-", plain: quote !== "", command })
        at += text!.length
      } else if (char === "<" || char === ">" || rest.startsWith("&>")) {
        // The number of a file descriptor belongs to the redirect.
        if (word !== undefined && /^\d+$/.test(word)) word = undefined
        endWord()
        const [text] = /^(<<<|&>>?|[<>]+[&|]?)/.exec(source.slice(at))!
        at += text.length
        // What follows "<<<" is the command's input, so it is kept as a word for a shell to find.
        target = text !== "<<<"
      } else if (char === "\n") {
        endCommand()
        at++
        for (const { end, tabs, plain, command } of documents.splice(0)) {
          const from = at
          let to = at
          while (at < source.length) {
            const stop = source.indexOf("\n", at)
            const line = source.slice(at, stop < 0 ? undefined : stop)
            to = at
            at = stop < 0 ? source.length : stop + 1
            if ((tabs ? line.replace(/^\t+/, "") : line) === end) break
            to = at
          }
          command.input = source.slice(from, to)
          // Without quotes around its name, the shell runs the substitutions in it.
          if (!plain) found.push(...substitutionsIn(command.input))
        }
      } else if (/[;|&()]/.test(char)) {
        endCommand()
        at++
      } else if (/\s/.test(char)) {
        endWord()
        at++
      } else {
        add(char)
        at++
      }
    }
    endCommand()
  }

  /** Reads text in which only substitutions run, up to `close`, or the end. */
  const quoted = (close?: string) => {
    let text = ""
    while (at < source.length && source[at] !== close) {
      if (source[at] === "\\") {
        if (source[at + 1] !== "\n") text += source[at + 1] ?? ""
        at += 2
      } else if (source.startsWith("$(", at) || source[at] === "`") {
        const tick = source[at] === "`"
        text += "$"
        at += tick ? 1 : 2
        script(tick ? "`" : ")")
        at++
      } else text += source[at++]
    }
    return text
  }

  script()
  return found
}
const substitutionsIn = (text: string): ReadonlyArray<Command> =>
  commandsIn(`: "${text.replace(/"/g, "")}"`).filter(({ words }) => words[0] !== ":")

const forcePush = "This force-push replaces commits that are already pushed."
const deletion = "This deletes a branch or tag from the remote."
const deploy = "This deploys, or changes what is live."
const publish = "This publishes a release."

/** Words that come before a command without changing which one runs. */
const leading = /^(!|\{|if|then|elif|else|while|until|do|\w+=.*)$/s

/** Where the words that aren't options are. `valued` names the options whose value is the next word,
 * which isn't one either: in `npm run -w web deploy`, the script is `deploy`. */
const operandsAt = (args: ReadonlyArray<string>, valued: RegExp): ReadonlyArray<number> => {
  const found: Array<number> = []
  for (let at = 0; at < args.length; at++) {
    if (args[at] === "--") return [...found, ...args.slice(at + 1).map((_, i) => at + 1 + i)]
    if (!args[at]!.startsWith("-")) found.push(at)
    else if (valued.test(args[at]!)) at++
  }
  return found
}
const operands = (args: ReadonlyArray<string>, valued: RegExp) => operandsAt(args, valued).map((at) => args[at]!)
/** What follows the options at the start. */
const pastOptions = (args: ReadonlyArray<string>, valued: RegExp) => {
  const [first] = operandsAt(args, valued)
  return first === undefined ? [] : args.slice(first)
}

/** The options at the start, and what follows them. What comes after a script's name is the script's. */
const opening = (args: ReadonlyArray<string>, valued: RegExp) => {
  const rest = pastOptions(args, valued)
  return { options: args.slice(0, args.length - rest.length), rest }
}

/** Programs that run the command in their arguments, with their options that take a value. */
const wrappers: Record<string, RegExp> = {
  sudo: /^-[ugpC]$/,
  env: /^-[uC]$/,
  command: /^$/,
  exec: /^-a$/,
  nohup: /^$/,
  time: /^-[fo]$/,
  "cross-env": /^$/,
  dotenv: /^-[ecvp]$/,
  "env-cmd": /^(-[fer]|--(file|environments|rc-file))$/,
  setsid: /^$/,
  nice: /^-n$/,
  timeout: /^-[sk]$/,
  gtimeout: /^-[sk]$/,
  xargs: /^-[nPILsdEJR]$/,
  caffeinate: /^-[tw]$/,
  npx: /^(-[pw]|--(package|workspace))$/,
  bunx: /^(-p|--package)$/,
  pnpx: /^(-p|--package)$/,
  uvx: /^(--from|--with|-p|--python)$/,
}
/** Programs that do so after a word of their own. */
const running: Record<string, string> = { uv: "run", poetry: "run", pipx: "run", bundle: "exec", op: "run", doppler: "run", infisical: "run", dotenvx: "run" }
const runningValues = /^(-[pfec]|--(with|python|env-file|env|config|project|package))$/

const shells = /^(sh|bash|zsh|dash|ksh)$/
/** Programs that run a file. */
const interpreters = /^(node|tsx|deno|python|python3|ruby)$/
const interpreterValues = /^(-r|-C|-W|--(import|require|loader|experimental-loader|env-file|conditions|config))$/
/** Programs that run tasks by name. */
const taskRunners = /^(make|gmake|just|task|rake|turbo|mise|fastlane|gradle|gradlew|mvn|mvnw)$/
const taskValues = /^(-[CfIoWFp]|--(directory|file|filter|project|projects|justfile|working-directory|cwd))$/

/** What a script, a task or a file does, by a name such as `deploy:prod` or `scripts/release.sh`. */
const named = (name: string): string | undefined => {
  if (/\.((test|spec)\.\w+|env|json|md)$/.test(name)) return
  const file = basename(name)
  // Alchemy's file deploys when it runs, and an entry file does what its folder says.
  if (/^alchemy\.run\.\w+$/.test(file) || /(^|\/)deploy\/(index|main|mod|run)\.\w+$/.test(name)) return deploy
  const parts = file.split(/[:_.-]/)
  // `deploy:check` only checks and `build:release` only builds, but `check-and-deploy` also deploys.
  const several = parts.some((part) => /^(and|with|then)$/.test(part))
  if (!several && parts.some((part) => /^(notes|changelog|dry|check|lint|validate|status|logs|diff|plan)$/.test(part))) return
  if (!several && (parts[0] === "test" || (parts[0] === "build" && !parts.includes("deploy") && !parts.includes("publish")))) return
  return parts.includes("deploy") ? deploy : parts.some((part) => part === "publish" || part === "release") ? publish : undefined
}

/** What each program is told to do to change what is live. */
const deploys: Record<string, RegExp> = {
  wrangler: /^(deploy|publish|rollback|delete|put|bulk)$/,
  cf: /^(deploy|publish|rollback|delete|put|bulk|push)$/,
  vercel: /^(deploy|promote|rollback|redeploy|remove|rm|alias)$/,
  netlify: /^deploy$/,
  fly: /^(deploy|launch|destroy)$/,
  flyctl: /^(deploy|launch|destroy)$/,
  firebase: /^deploy$/,
  railway: /^(up|deploy|redeploy|down)$/,
  heroku: /^(container:release|releases:rollback|pipelines:promote|apps:destroy)$/,
  convex: /^deploy$/,
  prisma: /^deploy$/,
  eas: /^(submit|update|deploy)$/,
  alchemy: /^(deploy|destroy)$/,
  sst: /^(deploy|remove)$/,
  cdk: /^(deploy|destroy)$/,
  serverless: /^(deploy|remove)$/,
  sls: /^(deploy|remove)$/,
  pulumi: /^(up|destroy)$/,
  helm: /^(install|upgrade|uninstall|rollback)$/,
  aws: /^(deploy|create-deployment|update-service|update-function-code)$/,
  gcloud: /^deploy$/,
  az: /^(deploy|up)$/,
  eb: /^(deploy|terminate)$/,
  cap: /^deploy$/,
  kamal: /^(deploy|redeploy|rollback|setup|remove)$/,
}
const kubectlChanges = /^((apply|create|delete|replace|patch|scale|set|autoscale|drain)\b|rollout (restart|undo|pause|resume))/
/** What each program is told to do to publish, as its first word. */
const publishes: Record<string, RegExp> = {
  cargo: /^(publish|yank)$/,
  gem: /^(push|yank)$/,
  twine: /^upload$/,
  uv: /^publish$/,
  poetry: /^publish$/,
  docker: /^push$/,
  podman: /^push$/,
  changeset: /^publish$/,
  lerna: /^publish$/,
  jsr: /^publish$/,
  vsce: /^publish$/,
  ovsx: /^publish$/,
  "pkg-pr-new": /^publish$/,
  goreleaser: /^release$/,
}
const releasers = /^(semantic-release|release-it|np)$/
/** Asks a program what it would do, or how it works, and changes nothing. Only for programs known
 * to heed it: a script of the project may ignore it and deploy. */
const harmless = /^(--dry-run(=(client|server))?|--dryrun|--dry|-?-help|--version)$/

const pushRisk = (args: ReadonlyArray<string>): string | undefined => {
  if (args.some((word) => word === "--dry-run" || word === "-n")) return
  // Short options can share one dash, except after -o, whose value may follow at once.
  const short = (letter: string) => args.some((word) => new RegExp(`^-[a-np-zA-Z]*${letter}`).test(word))
  // Git accepts a long option cut short.
  const long = (option: RegExp) => args.some((word) => option.test(word) && word !== "--force-if-includes")
  if (short("f") || long(/^--(forc|mi)/) || args.some((word) => /^\+./.test(word))) return forcePush
  if (short("d") || long(/^--(de|pru)/) || args.some((word) => /^:./.test(word))) return deletion
  // These hosts deploy what is pushed to them.
  if (/^(heroku|dokku)$/.test(operands(args, /^(-o|--push-option|--repo)$/)[0] ?? "")) return deploy
}

const gitHubRisk = (args: ReadonlyArray<string>): string | undefined => {
  const words = operands(args, /^(-[RXHFfqt]|--(repo|method|header|field|raw-field|jq|template))$/)
  const erased = "This deletes something from GitHub."
  return Match.value(words.slice(0, 2).join(" ")).pipe(
    Match.when("release create", () => publish),
    Match.when("release edit", () => (args.includes("--draft=false") ? publish : undefined)),
    Match.whenOr("release delete", "repo delete", () => erased),
    Match.when("workflow run", () => "This starts a GitHub workflow, which can deploy."),
    Match.whenOr("pr merge", "pr close", () => (args.some((word) => /^(--delete-branch(=true)?|-[a-z]*d[a-z]*)$/.test(word)) ? deletion : undefined)),
    Match.when((text) => text.startsWith("api "), () => {
      const at = args.findIndex((word) => /^(-X|--method)/.test(word))
      // With a field to send, it posts.
      const method = at < 0
        ? args.some((word) => /^(-[fF]|--(raw-)?field|--input)/.test(word)) ? "POST" : "GET"
        : (/^(?:-X|--method=)(.+)$/.exec(args[at]!)?.[1] ?? args[at + 1] ?? "").toUpperCase()
      if (method === "DELETE") return erased
      if (method === "PATCH" && /git\/refs/.test(words[1]!)) return forcePush
      if (method === "POST" && /\/(releases|dispatches|deployments)$/.test(words[1]!)) return deploy
    }),
    Match.orElse(() => undefined),
  )
}

/** Gets each program that a script runs, with its arguments and the variables set in front of it. */
type Visit = (program: string, args: ReadonlyArray<string>, set: ReadonlyArray<string>) => void

/** Why one command needs the user, if it does. `depth` counts the commands it is inside. */
const commandRisk = ({ words, input }: Command, depth: number, visit?: Visit): string | undefined => {
  const start = words.findIndex((word) => !leading.test(word))
  if (start < 0) return
  if (depth > 6) return "This runs a command inside a command too many times to check."
  const [first, ...args] = words.slice(start) as [string, ...Array<string>]
  // `npx wrangler@4` runs wrangler.
  const program = basename(first).replace(/(.)@.*$/, "$1").replace(/^(netlify-cli|firebase-tools)$/, (name) => name.split("-")[0]!)
  const script = (text: string) => riskIn(text, depth + 1, visit)
  const command = (rest: ReadonlyArray<string>) => commandRisk({ words: [...rest], input }, depth + 1, visit)
  visit?.(program, args, words.slice(0, start))
  const asks = args.some((word) => harmless.test(word))

  const packageRisk = (): string | undefined => {
    // pnpm's -w takes no value.
    const at = operandsAt(args, /^(--(workspace|prefix|dir|cwd|filter|package|registry|tag|access|otp)|-C|-F)$/)
      .filter((index) => program === "pnpm" || args[index - 1] !== "-w")
    // `yarn workspace web deploy`, `yarn workspaces foreach run deploy`, `yarn npm publish`
    const skip = Match.value(args[at[0] ?? -1]).pipe(
      Match.when("workspace", () => 2),
      Match.when("workspaces", () => 2),
      Match.whenOr("npm", "recursive", "multi", () => 1),
      Match.orElse(() => 0),
    )
    const [index = -1, next = -1] = at.slice(skip)
    const verb = args[index] ?? ""
    if (/^(run|run-script|rum)$/.test(verb)) {
      // A script named for a program, such as `cdk`, hands it the rest.
      return next < 0 ? undefined : named(args[next]!) ?? command(args.slice(next))
    }
    if (/^(publish|unpublish|deprecate)$/.test(verb) || (verb === "dist-tag" && /^(add|rm)$/.test(args[next] ?? ""))) return asks ? undefined : publish
    if (/^(exec|x|dlx)$/.test(verb)) return command(args.slice(next < 0 ? args.length : next))
    // Any manager but npm also runs a script, or a program, by its bare name.
    if (program !== "npm" && index >= 0) return named(verb) ?? command(args.slice(index))
  }

  return Match.value(program).pipe(
    Match.when("git", () => {
      const [sub = "", ...rest] = pastOptions(args, /^(-C|-c|--(git-dir|work-tree|namespace|exec-path|config-env))$/)
      return /^(push|send-pack)$/.test(sub) ? pushRisk(rest) : undefined
    }),
    Match.when("gh", () => gitHubRisk(args)),
    Match.when("eval", () => script(args.join(" "))),
    Match.when("ssh", () => script(pastOptions(args, /^-[bcDEeFIiJLlmOopQRSWw]$/).slice(1).join(" "))),
    Match.when("find", () => {
      const at = args.flatMap((word, index) => (/^-(exec|execdir|ok)$/.test(word) ? [index + 1] : []))
      return at.map((from, i) => command(args.slice(from, at[i + 1]))).find((risk) => risk !== undefined)
    }),
    Match.whenOr("source", ".", () => named(args[0] ?? "")),
    Match.when((name) => /^(npm|pnpm|yarn|bun)$/.test(name), packageRisk),
    Match.when((name) => name in wrappers, (name) => {
      // It only looks the program up.
      if (name === "command" && /^-[vV]$/.test(args[0] ?? "")) return
      const rest = pastOptions(args, wrappers[name]!)
      return command(name.endsWith("timeout") ? rest.slice(1) : rest)
    }),
    Match.when((name) => shells.test(name), () => {
      const { options, rest: [file = ""] } = opening(args, /^(-[a-zA-Z]*[oO]|--rcfile|--init-file)$/)
      if (options.some((word) => /^-[a-zA-Z]*c$/.test(word))) return script(file)
      // It only checks the syntax.
      if (options.some((word) => /^-[a-z]*n$/.test(word))) return
      // Without a file, a shell runs what it is fed.
      return named(file) ?? script([file, input].join("\n"))
    }),
    Match.when((name) => interpreters.test(name), () => {
      const { options, rest } = opening(args, interpreterValues)
      if (options.includes("-m")) return command(rest)
      if (options.some((word) => /^(--test|--check|--eval|--print|-[cep])$/.test(word))) return
      const [file = "", task = ""] = operands(rest, interpreterValues)
      if (file.includes("/.bin/")) return command(rest)
      return named(program === "deno" && /^(run|task)$/.test(file) ? task : file)
    }),
    Match.when((name) => taskRunners.test(name), () =>
      asks || args.includes("-n") ? undefined : operands(args, taskValues)
        // Gradle's `:deploy:test` runs `test` in the project `deploy`.
        .map((task) => named(/^gradlew?$/.test(program) ? task.replace(/^.*:/, "") : task)).find((risk) => risk !== undefined)),
    Match.when("nx", () => {
      if (asks) return
      // `nx deploy web`, `nx run web:deploy:production`, `nx affected --target=deploy`
      const [verb = "", task = ""] = operands(args, /^(-[tpc]|--(target|targets|project|projects|configuration))$/)
      const at = args.findIndex((word) => /^(-t|--targets?)(=|$)/.test(word))
      // `-t lint deploy` names several, up to the next option.
      const after = args.slice(at + 1)
      const end = after.findIndex((word) => word.startsWith("-"))
      const targets = at < 0 ? [] : [args[at]!.split("=")[1] ?? "", ...after.slice(0, end < 0 ? undefined : end)]
      return named(verb === "run" ? task.replace(/^[^:]*:/, "") : verb) ?? targets.flatMap((target) => target.split(",")).map(named).find((risk) => risk !== undefined)
    }),
    Match.when((name) => releasers.test(name), () => (asks ? undefined : publish)),
    Match.orElse((name) => {
      // A script by its path, or the one in `uv run deploy.py`.
      const own = first.includes("/") || /\.\w+$/.test(first) ? named(first) : undefined
      if (own ?? asks) return own
      const files = /^(docker|podman|kubectl|helm)$/.test(name) ? args.filter((word, index) => !/^(-[fH]|--(file|host|project-name|filename))$/.test(args[index - 1] ?? "")) : args
      const plain = operands(files, /^(-[nCStp]|--(namespace|context|kubeconfig|scope|token|cwd|directory|manifest-path|profile|region))$/)
      const [verb = "", then = ""] = plain.filter((word) => !word.startsWith("+"))
      if (/^(wrangler|cf)$/.test(name) && args.includes("--local") && verb !== "deploy") return
      // These only look things up, such as `cf cli search deploy`.
      if (name === "cf" && /^(cli|schema)$/.test(verb)) return
      if (name === "render" && verb === "deploys" && then === "create") return deploy
      if (name === "amp" && verb === "boxes" && then === "deploy") return deploy
      if (/^(wrangler|cf)$/.test(name) && args.includes("--remote") && plain.some((word) => /^(apply|execute)$/.test(word))) return deploy
      if (name === "aws" && plain[0] === "s3" && (plain[1] === "rm" || (/^(sync|cp|mv)$/.test(plain[1] ?? "") && plain[3]?.startsWith("s3:")))) return deploy
      // On its own, or with only options, it deploys the folder.
      if (name === "vercel" && (!verb || /^[./]/.test(verb) || args.includes("--prod")) && !args.some((word) => /^-[vh]$/.test(word))) return deploy
      if (name === "vercel" && verb === "alias" && /^(ls|list)$/.test(then)) return
      if (name === "gh-pages") return deploy
      if (name === "supabase") return /^(deploy|push)$/.test(then) ? deploy : undefined
      if (/^(terraform|tofu|terragrunt)$/.test(name)) return /^(apply|destroy)$/.test(verb === "run-all" || verb === "run" ? then : verb) ? deploy : undefined
      if (name === "kubectl") return kubectlChanges.test(verb + " " + then) ? deploy : undefined
      if (running[name] !== undefined && verb === running[name]) return command(pastOptions(args.slice(args.indexOf(verb) + 1), runningValues))
      // `aws deploy` is a service of its own, which mostly only lists.
      if (plain.slice(name === "aws" ? 1 : 0).some((word) => deploys[name]?.test(word))) return deploy
      if (publishes[name]?.test(/^(image|compose|manifest)$/.test(verb) ? then : verb)) return publish
      if (/^(docker|podman)$/.test(name) && args.includes("--push")) return publish
    }),
  )
}

const riskIn = (script: string, depth: number, visit?: Visit): string | undefined =>
  commandsIn(script).map((command) => commandRisk(command, depth, visit)).find((risk) => risk !== undefined)

/** Why `command`, a shell script, needs the user's approval, or nothing if it doesn't. */
export const riskOf = (command: string): string | undefined => riskIn(command, 0)

/** The files that a patch of Codex changes. */
export const patchedFiles = (patch: string) => [...patch.matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm)].map(([, path]) => path!.trim())

/** Whether `command` has git change files or commits where it runs, or only `mends` a checkout: it leaves an unfinished
 * merge, or goes to a branch. Like `riskOf`, it reads the command. What else changes files isn't told. */
export const movesFiles = (command: string): "moves" | "mends" | undefined => {
  const found: Array<"moves" | "mends"> = []
  riskIn(command, 0, (program, args) => {
    if (program !== "git") return
    const { rest: [sub = "", ...rest] } = opening(args, /^(-C|-c|--(git-dir|work-tree|namespace|exec-path|config-env))$/)
    if ((/^(merge|rebase|cherry-pick|revert|am)$/.test(sub) && rest.length === 1 && rest[0] === "--abort") || (sub === "switch" && rest.length === 1 && !rest[0]!.startsWith("-"))) found.push("mends")
    else if (moving.test(sub) || /^(add|stage|switch|checkout|restore|rm|mv|apply|read-tree|checkout-index)$/.test(sub) || (sub === "clean" && !dry(rest)) || (sub === "stash" && !/^(list|show)$/.test(rest[0] ?? ""))) found.push("moves")
  })
  return found.includes("moves") ? "moves" : found[0]
}

/** Where a conversation's agents work, for `mainRiskOf`. */
export interface Around {
  /** The folder that the command starts in. */
  readonly cwd: string
  /** The worktree that is theirs. */
  readonly own: string
  /** The main folder, and where the worktrees are in it. */
  readonly root: string
  readonly worktrees: string
  /** The branch that only the user merges into. */
  readonly target: string
  /** The branch that is theirs. */
  readonly branch: string
}

/** `path` without the links in it. */
export const real = (path: string) => {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}
/** Whether nobody but the worktree `own` can lose anything when its branch `name` is deleted or given to another
 * commit: there is no such branch, or it was made there, each commit it ever had was checked out there, and no other
 * checkout is on it. Git's own files say so without a call of git. In doubt it isn't. */
const isSpare = (own: string, name: string): boolean => {
  const ref = "refs/heads/" + name.replace(/^refs\/heads\//, "")
  const lines = (path: string) => readFileSync(path, "utf8").split("\n").filter(Boolean)
  try {
    const dir = resolve(own, /^gitdir: (.+)$/m.exec(readFileSync(join(own, ".git"), "utf8"))![1]!)
    const common = resolve(dir, "../..")
    // Another way to keep branches, which these files don't show.
    if (/[$*?`]/.test(name) || existsSync(join(common, "reftable"))) return false
    const packed = existsSync(join(common, "packed-refs")) && lines(join(common, "packed-refs")).some((line) => line.toLowerCase().endsWith(" " + ref.toLowerCase()))
    if (!packed && !existsSync(join(common, ref))) return true
    const others = [common, ...readdirSync(join(common, "worktrees")).map((id) => join(common, "worktrees", id))].filter((other) => real(other) !== real(dir))
    if (others.some((other) => existsSync(join(other, "HEAD")) && readFileSync(join(other, "HEAD"), "utf8").trim() === "ref: " + ref)) return false
    const [log, here] = [lines(join(common, "logs", ref)), lines(join(dir, "logs/HEAD"))]
    const after = (line: string) => line.split(" ")[1]
    const seen = new Set(here.map(after))
    return /^0+ /.test(log[0] ?? "") && here.some((line) => line.endsWith(" to " + ref.slice("refs/heads/".length))) && log.every((line) => seen.has(after(line)))
  } catch {
    return false
  }
}
/** Whether these arguments of `git clean` have it only say what it would delete. What follows an `e` is a pattern. */
const dry = (args: ReadonlyArray<string>) => args.some((word, index) =>
  !/^(-[a-zA-Z]*e|--exclude)$/.test(args[index - 1] ?? "") && (word === "--dry-run" || /^-[a-df-zA-Z]*n/.test(word)))
const isIn = (path: string, folder: string) => path === folder || path.startsWith(folder + sep)
/** What makes a commit on the branch that is checked out, or moves it. */
const moving = /^(commit|merge|pull|rebase|cherry-pick|revert|reset|am)$/
const installs = /^(i|install|add|ci|clean-install|update|up|upgrade|remove|rm|uninstall|un|dedupe|prune|link)$/

/** Why an agent of a conversation with a branch of its own may not run `command`, or may only once the user
 * `asked` for it: nobody but the user merges into the main branch, commits in the main folder or pushes that
 * branch. Neither may it change packages that other worktrees use. Like `riskOf`, it reads the command, not
 * what that goes on to do. */
export const mainRiskOf = (command: string, { cwd, own, root, worktrees, target, branch }: Around): { readonly refused?: string; readonly asked?: string } => {
  const [main, apart] = [real(root), real(worktrees)]
  let refused: string | undefined
  let asked: string | undefined
  // Where the script is by now, or nothing once only the shell knows.
  let at: string | undefined = cwd
  const from = (dir: string | undefined, path: string) =>
    /[$*?`]/.test(path) || path === "-" ? undefined
      : path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1))
      : path.startsWith("/") ? path : dir === undefined ? undefined : resolve(dir, path)
  const named = (ref: string) => ref.replace(/^\+/, "").replace(/^refs\/heads\//, "") === target
  const pushed = `This pushes ${target}, which only the user does.`

  const git: Visit = (_, args, set) => {
    const { options, rest: [sub = "", ...rest] } = opening(args, /^(-C|-c|--(git-dir|work-tree|namespace|exec-path|config-env))$/)
    const value = (option: string, variable: string) => {
      const index = options.findIndex((word) => word === option || word.startsWith(option + "="))
      return index >= 0 ? options[index]!.split("=")[1] ?? options[index + 1] : set.findLast((word) => word.startsWith(variable + "="))?.slice(variable.length + 1)
    }
    let dir = options.reduce((dir, word, index) => word === "-C" ? from(dir, options[index + 1] ?? "") : dir, at)
    const [work, repository] = [value("--work-tree", "GIT_WORK_TREE"), value("--git-dir", "GIT_DIR")]
    // Its own `.git` says which checkout a command changes, whatever folder it runs in.
    if (repository !== undefined) dir = from(dir, repository.replace(/\/\.git\/?$/, "") || "/")
    else if (work !== undefined) dir = from(dir, work)
    const where = dir === undefined ? undefined : real(dir)
    const inMain = where !== undefined && isIn(where, main) && !(isIn(where, apart) && where !== apart)
    const words = operands(rest, /^(-[oCcmbB]|--(push-option|repo|receive-pack|exec|depth))$/)
    if (/^(push|send-pack)$/.test(sub)) {
      const refs = words.slice(1)
      const all = rest.some((word) => /^--(all|branches|mirror)$/.test(word))
      const current = refs.length === 0 || refs.some((ref) => /^\+?(HEAD|@)$/.test(ref))
      if (!rest.some((word) => word === "--dry-run" || word === "-n") && (all || refs.some((ref) => named(ref.split(":").at(-1)!)) || (current && (inMain || where === undefined)))) asked ??= pushed
      return
    }
    const forced = sub === "branch" && rest.some((word) => /^(-[a-zA-Z]*[fMmDdC][a-zA-Z]*|--(force|move|delete|copy))$/.test(word)) && rest.some(named)
    const taken = /^(fetch|pull)$/.test(sub) && words.slice(1).some((ref) => ref.includes(":") && named(ref.split(":").at(-1)!))
    if (forced || taken || (sub === "update-ref" && (rest.includes("--stdin") || rest.some(named)))) refused ??= `This moves ${target}, and only the user merges into it.`
    // Its next commit would then be one on that branch, from whatever folder.
    // A new branch, or one that it moves here first: `-C main`, `-Bmain`, `--force-create=main`.
    const made = /^(switch|checkout|worktree)$/.test(sub) ? rest.flatMap((word, index) => {
      const [, value] = /^(?:-[a-zA-Z]*?[cCbB]|--(?:force-)?create=?|--orphan=?)(.*)$/.exec(word) ?? []
      return value === undefined ? [] : [value || (rest[index + 1] ?? "")]
    }) : []
    const placed = sub === "worktree" && words[0] === "add" && made.length === 0 && words[2] !== undefined && named(words[2]) && !rest.some((word) => /^(--detach|-d)$/.test(word))
    if (made.some(named) || placed || (sub === "symbolic-ref" && !/^(-d|--delete)$/.test(rest[0] ?? "") && words.length > 1 && named(words[1]!)) || (/^(switch|checkout)$/.test(sub) && made.length === 0 && words.length === 1 && named(words[0]!) && !rest.some((word) => /^(--detach|-d|--)$/.test(word))))
      refused ??= `This has your next commit move ${target}, and only the user merges into it. Stay on your own branch.`
    if (sub === "worktree" && words[0] === "remove") {
      const folder = words[1] === undefined ? undefined : from(where, words[1])
      const gone = folder === undefined ? undefined : real(folder)
      if (gone === undefined || (isIn(gone, main) && !(isIn(gone, real(own)) && gone !== real(own)))) refused ??= "This removes the folder of another thread, with whatever is only there. The server removes such folders itself."
    }
    if (sub === "branch" && !rest.some((word) => /^(-[a-zA-Z]*r[a-zA-Z]*|--remotes)$/.test(word))) {
      const has = (letters: RegExp, long: string) => rest.some((word) => letters.test(word) || word === long)
      const force = has(/^-[a-zA-Z]*f/, "--force")
      const removes = has(/^-[a-zA-Z]*D/, "") || (force && has(/^-[a-zA-Z]*d/, "--delete"))
      const moves = has(/^-[a-zA-Z]*[MC]/, "") || (force && (has(/^-[a-zA-Z]*[mc]/, "--move") || has(/^$/, "--copy")))
      const names = operands(rest, /^$/)
      // A forced move also takes the old name away, which with one name is that of the branch that is checked out.
      const copies = has(/^-[a-zA-Z]*[cC]/, "--copy")
      const hit = removes ? names : moves ? names.slice(copies ? -1 : 0) : force ? names.slice(0, 1) : []
      const here = where !== undefined && isIn(where, real(own))
      if (hit.some((name) => name.replace(/^refs\/heads\//, "") !== branch && !(here && isSpare(own, name))))
        refused ??= removes ? `This can lose work: it isn't certain that only you worked on that branch. git branch -d deletes one whose work is merged. Otherwise leave it, and name it in your reply.`
          : `This can lose the work on a branch that isn't yours. Yours is ${branch}. Take a name that no branch has.`
    }
    const undoes = /^(restore|rm|mv|read-tree|checkout-index)$/.test(sub) || (sub === "clean" && !dry(rest)) || (sub === "stash" && !/^(list|show)$/.test(words[0] ?? "")) || (sub === "checkout" && rest.length > 0)
    if (undoes && inMain) refused ??= `This can throw away edits of the user in the main folder. Work in your worktree, ${own}, instead.`
    if (!undoes && !moving.test(sub)) return
    if (inMain) refused ??= `This changes ${target} in the main folder, and only the user merges into it. Commit in your worktree, ${own}, instead.`
    if (where === undefined) refused ??= `It can't tell in which folder this git ${sub} runs, and it may not be the main one. Write the folder out in full, or run it by itself in your worktree.`
  }
  const packages: Visit = (program, args) => {
    const [verb = program === "yarn" ? "install" : ""] = operands(args, /^(--(prefix|dir|cwd|filter|registry)|-C|-F)$/)
    if (!installs.test(verb) || args.some((word) => /^(-g|--global|--dry-run|--help|-h)$/.test(word)) || at === undefined || !isIn(real(at), apart)) return
    // The nearest one is what the package manager writes to.
    for (let dir = real(at); isIn(dir, apart) && dir !== apart; dir = resolve(dir, "..")) {
      const modules = join(dir, "node_modules")
      try {
        if (!lstatSync(modules).isSymbolicLink()) return
        const copy = process.platform === "darwin" ? "cp -cR" : "cp -R --reflink=auto"
        refused ??= `node_modules here is a link to the packages that others use too, and this would change those. First give this worktree its own copy, then run it again: rm '${modules}' && ${copy} '${real(modules)}' '${modules}'`
        return
      } catch {
        // None here.
      }
    }
  }
  riskIn(command, 0, (program, args, set) => {
    if (/^(cd|pushd)$/.test(program)) at = from(at, args.find((word) => word === "-" || !word.startsWith("-")) ?? "~")
    else if (program === "popd") at = undefined
    else if (program === "git") git(program, args, set)
    else if (program === "gh" && args.includes("pr") && args.includes("merge")) asked ??= `This merges on GitHub, which only the user does.`
    else if (/^(npm|pnpm|yarn|bun)$/.test(program)) packages(program, args, set)
  })
  return { ...(refused !== undefined && { refused }), ...(asked !== undefined && { asked }) }
}
