import { Effect, Stream } from "effect"
import { Page } from "@adeptus/core/web"
import { type Spent, spentBy, tokenCount, tokenWords, untilNext, workedBy, workTime } from "../../model/groups"
import { unseen } from "../../design"
import { LiveFeed } from "../../model/turn"
import type { Pulse, ThreadSummary } from "../../model/threads"

/** Draws the time again when its words change, and rests while the page is hidden. `own` when it goes by
 * this computer's clock. */
const keepTime = Page.ref<HTMLElement, { readonly now: number | undefined; readonly own: boolean; readonly wait: number | undefined; readonly set: (now: number) => Effect.Effect<void> }>()((element, { now, own, wait, set }) => Effect.suspend(() => {
  if (wait === undefined) return Effect.void
  const from = Date.now()
  const page = element.ownerDocument
  // Time went on while the feed was lost, so its own clock may already be past the change. What the
  // server says of the thread by then is drawn first.
  return Effect.sleep(own && now !== undefined ? Math.max(500, now + wait - from) : wait).pipe(
    Effect.andThen(Effect.suspend(() => page.hidden ? Stream.runDrain(Stream.fromEventListener(page, "visibilitychange").pipe(Stream.filter(() => !page.hidden), Stream.take(1))) : Effect.void)),
    Effect.andThen(Effect.suspend(() => set(own || now === undefined ? Date.now() : now + Date.now() - from))),
  )
}))

/** How long helpers worked and how many tokens they used. It goes on by itself while one works, from
 * `read`, the server's time, so that the browser first draws what the server did. It stands still while
 * the server can't be heard, which then tells the time again. `card` also says what
 * came from the cache, and `crew` whose sum it is. */
const SpentLine = Page.component(
  { uses: { feed: LiveFeed }, follows: ({ feed }) => ({ lost: feed.lost }), state: () => undefined as number | undefined },
  ({ spent, read, look = "row" }: { readonly spent: Spent; readonly read: number | undefined; readonly look?: "row" | "card" | "crew" }, _services, ui, { lost }) => {
    const ticked = ui.state.value
    const now = read === undefined ? ticked ?? lost : Math.max(read, ticked ?? 0)
    const worked = workedBy(spent, now)
    // The time is told in whole units, so a moment past the change is enough.
    const wait = spent.since.length === 0 || lost !== undefined ? undefined : now === undefined ? 0 : untilNext(worked) / spent.since.length + 20
    const said = (inWords: boolean) => [
      ...(worked || spent.since.length ? [workTime(worked, inWords) + (inWords || look !== "row" ? " of work" : "")] : []),
      ...(spent.tokens ? [tokenWords(spent.tokens, inWords)] : []),
      ...(look === "card" && spent.tokens && spent.cached ? [tokenCount(spent.cached, inWords) + " from the cache"] : []),
    ]
    const whose = look === "crew" ? "Helpers: " : ""
    return ui.el("span", { class: "spent", ref: keepTime({ now, own: read === undefined, wait, set: ui.state.set }) },
      ui.el("span", { "aria-hidden": "true" }, whose, ...said(false).flatMap((part, index) => [...(index ? [look === "card" ? ", " : " · "] : []), ui.el("span", {}, part)])),
      unseen(ui, whose + said(true).join(", ")))
  },
)
/** What `threads` spent by now, each with its newest pulse, whose tokens are newer than the thread's.
 * One that hasn't started shows nothing. */
export const spentLine = (ui: Page.TemplateUI, threads: ReadonlyArray<readonly [ThreadSummary, Pulse | undefined]>, { read, ...more }: { readonly read?: number; readonly look?: "row" | "card" | "crew" } = {}) => {
  const spent = spentBy(threads.map(([{ worked, workingSince, tokens, cached }, pulse]) => ({ worked, workingSince, ...(pulse?.tokens === undefined ? { tokens, cached } : { tokens: pulse.tokens, cached: pulse.cached }) })))
  const times = [read, ...threads.map(([, pulse]) => pulse?.now)].filter((time) => time !== undefined)
  return spent ? [SpentLine(ui, { key: "spent " + (threads.length === 1 ? threads[0]![0].id : ""), spent, read: times.length ? Math.max(...times) : undefined, ...more })] : []
}
