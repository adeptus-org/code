import * as Domain from "@alchemy.run/domain"
import { Jobs } from "../../model/threads"

export class UsualCrewKept extends Domain.Event("UsualCrewKept", { jobs: Jobs }) {}
