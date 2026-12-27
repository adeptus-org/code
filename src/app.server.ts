import * as Cache from "@adeptus/core/cache"
import * as NodeServices from "@effect/platform-node/NodeServices"
import { Git } from "./server/git/git.server"
import { Accounts } from "./server/agents/accounts.server"
import { Posted } from "./screens/thread/thread"
import { threadServices } from "./server/turns/threads.server"
import { MissingThread } from "./model/threads"
import { Held } from "./model/turn"
import { Effect, Layer, Option, Schema } from "effect"
import { crewsLayer } from "./server/turns/crews.server"
import { guardRoute, messagingRoutes } from "./server/turns/messages.server"
import { WorkingTree } from "./server/git/tree.server"
import { personLayer, personRoutes } from "./server/turns/person.server"
import { routes as turnRoutes } from "./server/turns/routes.server"
import { ServerOrigin, threadsDir, Turns } from "./server/turns/turns.server"
import { Voice, voiceRoute } from "./server/voice/voice.server"

// Server-only services. This module never reaches the browser.
/** `ADEPTUS_CODE_BRANCHES=1` gives each new conversation a worktree and a branch, which the person merges as a
 * whole. Off by default. Threads that exist go on as they began, whatever it says. */
const branches = process.env.ADEPTUS_CODE_BRANCHES === "1"
// Built once for the server and released on shutdown, which stops any running turn and the
// working tree's watcher.
export const appLayer = threadServices.pipe(
  Layer.provideMerge(personLayer),
  Layer.provideMerge(Layer.mergeAll(Layer.provideMerge(Turns.layer(branches), Accounts.layer), WorkingTree.layer, Voice.layer)),
  Layer.provideMerge(crewsLayer(threadsDir)),
  Layer.provide(Git.layer), Layer.provide(NodeServices.layer),
)
// A turn gives its CLI the request's origin to reach the messaging tools. The first request also
// resumes work a restart left waiting. Any page can send that one, so only its port is trusted.
export const services = (request: Request) => {
  const { origin, port } = new URL(request.url)
  return Layer.mergeAll(Held.layer, Layer.succeed(Posted, request.method === "POST"), Layer.effect(ServerOrigin, Effect.flatMap(Turns, (turns) => turns.resume).pipe(
    Effect.provideService(ServerOrigin, "http://localhost:" + port),
    Effect.as(origin),
  )))
}
// Extra HTTP endpoints, served by the generated entry under /api: the turns' events, and what each
// turn's CLI calls: the messaging tools, and the check before a shell command. A recording is posted there too,
// and a crew can be changed there.
export const routes = Layer.mergeAll(turnRoutes, messagingRoutes, guardRoute, voiceRoute,
  // The same Layer value as above, so nothing is built twice.
  personRoutes.pipe(Layer.provide(appLayer)))

// Missing threads render as data so a refresh can clear just one pane. Keep document 404s.
const missing = Schema.is(MissingThread)
export const options = {
  // Kept for one request. The shell and most of its pages read the same query, and each would run it when it is
  // answered at once. The document then has neither answer, so the browser draws the page that it was sent again.
  cache: Cache.memory,
  status: ({ screen }: { screen: { _tag: string; data?: unknown } }) =>
    screen._tag === "Ready" && missing(screen.data) ? Option.some(404) : Option.none(),
}
