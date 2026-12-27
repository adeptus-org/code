import * as Domain from "@alchemy.run/domain"
import { AdeptusCode } from "./AdeptusCode.model"

/** What the person who uses Adeptus Code reaches. `StartCrew` isn't in it: a crew starts with its conversation. */
export class PersonApi extends Domain.Api("PersonApi", {
  model: AdeptusCode,
  commands: ["SetJob", "SaveJob", "DropJob", "KeepCrew", "KeepJobs"],
  views: ["CrewJobs", "UsualJobs"],
}, { description: "The crews of the conversations on this server, and the usual one." }) {}
