import * as Domain from "@alchemy.run/domain"
import { completeJobs } from "../../model/crew"
import { Crew } from "./Crew.aggregate"
import { KeepCrew } from "./KeepCrew.command"
import { notOnServer } from "./NotOnServer.rejection"
import { UsualCrew } from "./UsualCrew.aggregate"
import { usualCrew } from "./UsualCrew.id"
import { UsualCrewKept } from "./UsualCrewKept.event"

/** Reads a conversation's crew and records it as the usual one, both at once. */
export class KeepingCrew extends Domain.Decision(KeepCrew, {
  reads: { crew: Crew, usual: UsualCrew },
  keyOf: ({ crew }) => ({ crew, usual: usualCrew }),
  decide: ({ crew, usual }) => crew.state._tag === "Started" ? [usual.record(new UsualCrewKept({ jobs: completeJobs(crew.state.jobs) }))] : notOnServer(),
}) {}
