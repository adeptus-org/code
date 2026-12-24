import { Page } from "@adeptus/core/web"
import { sameJobs, withChanges } from "../../model/crew"
import { Effort, Jobs, type Limits, Model, type PlanStates, type Providers } from "../../model/threads"
import { newDraft } from "../composer/drafts"
import { NewCrew } from "../crew/drafts"
import { CrewJobs } from "../crew/jobs"
import type { Intent } from "../parts/actions"
import { Room } from "../parts/room"

/** The crew of a conversation that hasn't started: the usual one, with what the person changed here. */
export const NewCrewJobs = Page.component(
  { uses: { crew: NewCrew }, follows: ({ crew }) => ({ changes: crew.changes }) },
  ({ usual, runs, ...props }: { readonly usual: Jobs; readonly runs: { readonly model: Model; readonly effort: Effort }; readonly providers: Providers; readonly plans: PlanStates | undefined; readonly limits: Limits | undefined; readonly keep: Intent<"keepJobs">; readonly open: string | undefined; readonly href: (job?: string) => string }, { crew }, ui, { changes }) => {
    const list = withChanges(usual, changes)
    return CrewJobs(ui, { key: "jobs", ...props, lead: { id: newDraft, ...runs }, helpers: [], jobs: { list, usual: sameJobs(list, usual) }, set: crew.change, fresh: true })
  },
)
/** That crew, sent with the first message once something in it was changed. Without it, the usual one counts, as on a
 * phone, which doesn't show the crew. */
export const NewCrewField = Page.component(
  { uses: { crew: NewCrew, room: Room }, follows: ({ crew, room }) => ({ changes: crew.changes, room }) },
  ({ usual }: { readonly usual: Jobs }, _services, ui, { changes, room }) => room === "phone" || Object.keys(changes).length === 0 ? ui.el("span", { hidden: true })
    : ui.el("input", { type: "hidden", name: "crew", value: JSON.stringify(withChanges(usual, changes)) }),
)
