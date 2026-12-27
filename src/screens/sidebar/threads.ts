import type { Held } from "../../design"
import type { Crew } from "../../model/groups"
import type { FileChange, Layout, Pulse, ThreadSummary } from "../../model/threads"

export interface RowProps {
  /** Holds its link, for the focus. */
  readonly held: ReturnType<Held["ref"]>
  readonly row: ThreadsProps["threads"][number]
  /** What the person must see to, on the thread that asks for it. */
  readonly asks?: Pick<Crew<ThreadsProps["threads"][number]>, "need" | "from">
  /** Whether it started other threads. They show below it, and say what they do themselves. */
  readonly leads: "no" | "open" | "closed"
  readonly commander: string | undefined
  readonly pulse?: Pulse | undefined
}

export interface ThreadsProps {
  readonly project: string
  readonly branch: string
  readonly newHref: string
  readonly layout: Layout
  /** `beside` opens the thread next to the one on screen; there is none on the new-thread page.
   * `files` is what a helper changed in its own worktree: what it hasn't merged, or else what it did. `details` opens the
   * thread's details over this page. */
  readonly threads: ReadonlyArray<{ readonly thread: ThreadSummary; readonly href: string; readonly details: string; readonly beside?: string; readonly files?: ReadonlyArray<FileChange> }>
}

/** The threads of the list, and those that only have a tab. */
export const everyThread = ({ threads, older = [] }: { readonly threads: ReadonlyArray<ThreadSummary>; readonly older?: ReadonlyArray<ThreadSummary> | undefined }) => [...threads, ...older]
