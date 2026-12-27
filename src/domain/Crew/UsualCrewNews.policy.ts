import * as Domain from "@alchemy.run/domain"
import { Effect } from "effect"
import { Conversations } from "./Conversations.external"
import { UsualCrew } from "./UsualCrew.aggregate"
import { UsualCrewKept } from "./UsualCrewKept.event"

/** Whenever another crew is the usual one, the server hears of it. */
export class UsualCrewNews extends Domain.Policy("UsualCrewNews", { from: UsualCrew, on: [UsualCrewKept] },
  { description: "Tells the server which crew new conversations start with." }) {}

export const UsualCrewNewsLive = UsualCrewNews.toLayer(Effect.gen(function* () {
  const conversations = yield* Conversations
  return ({ event }) => conversations.usualCrewKept({ jobs: event.jobs })
}))
