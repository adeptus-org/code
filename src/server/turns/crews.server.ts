import { dirname, join } from "node:path"
import { Context, Deferred, Effect, FileSystem, Layer, Option, Queue, Schema } from "effect"
import * as Domain from "@alchemy.run/domain"
import { AdeptusCode, AdeptusCodeHandlers } from "../../domain/AdeptusCode.model"
import { Conversations } from "../../domain/Crew/Conversations.external"
import { KeepJobs } from "../../domain/Crew/KeepJobs.command"
import { UsualCrew } from "../../domain/Crew/UsualCrew.aggregate"
import { usualCrew } from "../../domain/Crew/UsualCrew.id"
import { UsualCrewKept } from "../../domain/Crew/UsualCrewKept.event"
import { UsualJobs } from "../../domain/Crew/UsualJobs.view"
import { completeJobs, sameJobs } from "../../model/crew"
import { Jobs } from "../../model/threads"
import { layerDomainHost } from "../domain/host.server"
import { domainFile } from "../domain/store.server"
import type { Refused } from "../refused.server"

// The crews are in the domain, which decides every change of them. This runs it for `Turns`, which goes by them.

/** What the domain has to say: the jobs of the conversation that `thread` leads now, or that another crew is the usual one. */
export type CrewNews = { readonly _tag: "Changed"; readonly thread: string; readonly jobs: Jobs } | { readonly _tag: "Usual" }

/** Brings the news of the domain to `Turns`. The two can't know each other, since `Turns` sends commands to the domain: it is
 * built after it, and empties this box for as long as it runs. */
export class CrewPost extends Context.Service<CrewPost, {
  /** Waits until the news was dealt with. What fails here, or is cut off by a restart, the domain gives again. */
  readonly give: (news: CrewNews) => Effect.Effect<void, Refused>
  readonly empty: (hear: (news: CrewNews) => Effect.Effect<void, Refused>) => Effect.Effect<never>
}>()("harness/CrewPost") {
  static readonly layer = Layer.effect(CrewPost, Effect.map(Queue.unbounded<{ readonly news: CrewNews; readonly heard: Deferred.Deferred<void, Refused> }>(), (box) => ({
    give: Effect.fnUntraced(function* (news) {
      const heard = yield* Deferred.make<void, Refused>()
      yield* Queue.offer(box, { news, heard })
      yield* Deferred.await(heard)
    }),
    empty: (hear) => Queue.take(box).pipe(
      // A failure is for the one who gave it, and the next news can still be heard.
      Effect.flatMap(({ news, heard }) => Effect.ignoreCause(Effect.onExit(hear(news), (exit) => Deferred.done(heard, exit)))),
      Effect.forever,
    ),
  })))
}

/** The usual crew in a file of its own, `crew.json`. It was kept only there before the domain had it. Now it is a copy, for an
 * older version of the app and for a domain that lost its file. One that isn't `decided` was written by such a version, which
 * leaves out that mark, so it is newer than what the domain has. An edit by hand that keeps the mark doesn't count. */
const UsualFile = Schema.fromJsonString(Schema.Struct({ jobs: Jobs, decided: Schema.optional(Schema.Boolean) }))
const writeUsual = Effect.fnUntraced(function* (file: string, jobs: Jobs) {
  const files = yield* FileSystem.FileSystem
  // Written whole before it takes the place of the old one.
  yield* files.makeDirectory(dirname(file), { recursive: true }).pipe(
    Effect.andThen(files.writeFileString(file + ".part", JSON.stringify({ jobs, decided: true }, null, 2) + "\n")),
    Effect.andThen(files.rename(file + ".part", file)),
    Effect.catch((error) => Effect.logWarning("Could not save " + file, error.message)),
    Effect.uninterruptible,
  )
})
/** Takes the usual crew over from `file`, unless the domain has one that is as new. */
const takeUsual = Effect.fnUntraced(function* (file: string) {
  const [files, usual, jobs, ref] = [yield* FileSystem.FileSystem, yield* UsualCrew, yield* UsualJobs, UsualCrew.ref(usualCrew)]
  const known = yield* jobs.get(ref)
  const text = yield* Effect.option(files.readFileString(file))
  if (Option.isNone(text)) return
  const read = Schema.decodeOption(UsualFile)(text.value)
  if (Option.isNone(read)) return yield* Option.isSome(known) ? Effect.void : Effect.logWarning(`${file} can't be read as a crew, so the built-in one counts.`)
  const kept = completeJobs(read.value.jobs)
  if (Option.isSome(known)) {
    if (read.value.decided === true) return
    // The news of it writes the file again, with its mark.
    if (!sameJobs(completeJobs(known.value.jobs), kept)) return yield* jobs.get(ref, { atLeast: yield* usual.send(new KeepJobs({ jobs: kept })) })
    return yield* writeUsual(file, kept)
  }
  // Imported, so that no policy takes it for news.
  const receipt = yield* usual.import(ref, [new UsualCrewKept({ jobs: kept })], { commandId: "crew.json" })
  yield* jobs.get(ref, { atLeast: receipt })
  yield* writeUsual(file, kept)
}, Effect.catchTags({
  // The domain has one already, and its view is only late.
  UnexpectedVersion: () => Effect.void, ConsistencyTimeout: () => Effect.void,
}), Effect.orDie)

/** The domain, in a file beside the folder `threads`, with the usual crew. Without a folder it is only in memory. */
export const crewsLayer = (threads?: string) => {
  const usualFile = threads === undefined ? undefined : join(dirname(threads), "crew.json")
  const conversations = Conversations.toLayer(Effect.gen(function* () {
    const [post, files] = [yield* CrewPost, yield* FileSystem.FileSystem]
    return {
      crewChanged: ({ crew, jobs }) => Effect.orDie(post.give({ _tag: "Changed", thread: crew, jobs })),
      usualCrewKept: ({ jobs }) => Effect.andThen(
        usualFile === undefined ? Effect.void : Effect.provideService(writeUsual(usualFile, jobs), FileSystem.FileSystem, files), Effect.orDie(post.give({ _tag: "Usual" }))),
    }
  }))
  // Every crew has a copy, in its thread's log or in crew.json, so a broken file keeps nobody out.
  const host = threads === undefined ? Domain.InMemory : layerDomainHost(domainFile(threads), { replace: true })
  const domain = AdeptusCode.layer(AdeptusCodeHandlers.pipe(Layer.provide(conversations))).pipe(Layer.provideMerge(host), Layer.provideMerge(CrewPost.layer))
  return usualFile === undefined ? domain : Layer.effectDiscard(takeUsual(usualFile)).pipe(Layer.provideMerge(domain))
}
