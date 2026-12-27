// Another process with a domain, for the tests: `node other.fake.ts <file> <how>`. Node runs the TypeScript itself,
// and has to be told that imports here leave out the ending.
import { registerHooks } from "node:module"
import { writeSync } from "node:fs"

registerHooks({ resolve: (name, context, next) => next(name.startsWith(".") && !/\.\w*[jt]s$/.test(name) ? name + ".ts" : name, context) })
const { Effect, Layer } = await import("effect")
const NodeServices = await import("@effect/platform-node/NodeServices")
const { layerDomainHost } = await import("./host.server")
const { jar, savings, SavingsApi } = await import("./savings.fake")

const [file, how] = process.argv.slice(2)
const die = Effect.sync(() => process.kill(process.pid, "SIGKILL"))
await Effect.runPromise(Effect.gen(function* () {
  const api = yield* SavingsApi.clientInProcess
  // Each part of the write is a line, also when the process is killed right after.
  const say = (text: string) => Effect.sync(() => writeSync(1, text + "\n"))
  if (how === "hold") return yield* Effect.andThen(say("ready"), Effect.never)
  const { version } = yield* api.DropCoins({ jar: jar("a"), coins: 5 })
  yield* say("version " + version)
  if (how === "answer") yield* die
  // The policy ends the process, in the middle of its work.
  return yield* Effect.never
}).pipe(
  Effect.scoped,
  Effect.provide(savings(how === "policy" ? die : undefined).pipe(Layer.provideMerge(layerDomainHost(file)), Layer.provide(NodeServices.layer))),
))
