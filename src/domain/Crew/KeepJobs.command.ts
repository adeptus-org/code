import * as Domain from "@alchemy.run/domain"
import { Jobs } from "../../model/threads"
import { UsualCrewKept } from "./UsualCrewKept.event"

/** Has new conversations start with `jobs`, which no conversation has yet. */
export class KeepJobs extends Domain.Command("KeepJobs", { input: { jobs: Jobs }, events: [UsualCrewKept] },
  { description: "Have new conversations start with these jobs." }) {}
