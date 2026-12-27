import { Context, Effect, Layer, Queue, Semaphore, Stream, SubscriptionRef } from "effect"
import { NavigationStatus, Page } from "@adeptus/core/web"
import { Thread, Workspace } from "../../model/threads"
import { type Held, held } from "../../design"
import { type Edges, edgesIn } from "./edges"

/** The width of each tab by its thread, and the room of New thread's closed one, which holds a strip that has scrolled. */
interface Kept { readonly widths: Readonly<Record<string, number>>; readonly room: number }

/** What the tabs of the layout without a sidebar show beside the threads themselves. */
export class Tabs extends Context.Service<Tabs, {
  /** What commanders last reported, by thread, for the cards of their tabs. */
  readonly reports: SubscriptionRef.SubscriptionRef<Readonly<Record<string, string>>>
  readonly readReport: (id: string) => Effect.Effect<void>
  /** What of the strip is out of sight, once it was measured. */
  readonly edges: SubscriptionRef.SubscriptionRef<Edges | undefined>
  /** The strip and the parts of its tabs that are on the page. See `partOf`. */
  readonly parts: Held
  readonly measure: (strip: HTMLElement) => Effect.Effect<void>
  /** The tab that has the focus, which is the strip's one stop for the Tab key meanwhile. */
  readonly held: SubscriptionRef.SubscriptionRef<string | undefined>
  /** The tab that the pointer moved on. A tab that scrolls under a resting pointer isn't pointed at. */
  readonly pointer: { on: string | undefined }
  /** The widths of the tabs since one was closed with the pointer, until it leaves the bar. */
  readonly kept: SubscriptionRef.SubscriptionRef<Kept | undefined>
  /** The tabs that were closed here, until the server has said so too. */
  readonly shut: SubscriptionRef.SubscriptionRef<ReadonlyArray<string>>
  /** Takes the tabs of `threads` away without telling the server, for a moment before `close` does. */
  readonly hide: (threads: ReadonlyArray<string>) => Effect.Effect<void>
  /** Closes the tabs of `threads` at once, and tells the server after. One that it doesn't close is back then. */
  readonly close: (threads: ReadonlyArray<string>, to: "closed" | "over") => Effect.Effect<void>
  /** The person opened a conversation, so its tab is no longer closed. */
  readonly opened: (thread: string, closed: boolean) => Effect.Effect<void>
  /** No navigation, for a bar that has no use for the real one: following that draws every tab three more times on each. */
  readonly still: SubscriptionRef.SubscriptionRef<NavigationStatus>
}>()("harness/Tabs") {
  static readonly layer = Layer.effect(Tabs, Effect.gen(function* () {
    const reports = yield* SubscriptionRef.make<Readonly<Record<string, string>>>({})
    const edges = yield* SubscriptionRef.make<Edges | undefined>(undefined)
    const read = (id: string) => Thread.get({ id })
    // Until the threads are read again, the page draws the old ones, with a tab that was just closed.
    const readAll = Effect.ignore(Effect.andThen(Workspace.invalidate({}), Workspace.get({})))
    const reads = yield* Effect.context<Effect.Services<ReturnType<typeof read>> | Effect.Services<typeof readAll>>()
    const scope = yield* Effect.scope
    const shut = yield* SubscriptionRef.make<ReadonlyArray<string>>([])
    // One after the other, so that the last word is the person's.
    const line = yield* Semaphore.make(1)
    // ADEPTUS-WORKAROUND: Only a form in the page can run a FormAction. Its run belongs to the page and its contract, so a
    // navigation at the same moment or a second tab closed would take its place. This posts the same fields by itself.
    const tell = (threads: ReadonlyArray<string>, to: "closed" | "over" | "back") => Effect.tryPromise(() =>
      fetch("/", { method: "POST", body: new URLSearchParams({ intent: "closeTabs", threads: threads.join(" "), to }), redirect: "manual", keepalive: true })).pipe(
      Effect.andThen(readAll), Effect.ignore, line.withPermits(1), Effect.provideContext(reads))
    const without = (threads: ReadonlyArray<string>) => SubscriptionRef.update(shut, (all) => all.filter((id) => !threads.includes(id)))
    const hide = (threads: ReadonlyArray<string>) => SubscriptionRef.update(shut, (all) => [...new Set([...all, ...threads])])
    const parts = held()
    return {
      parts,
      shut,
      hide,
      close: (threads, to) => threads.length === 0 ? Effect.void : Effect.andThen(
        hide(threads),
        Effect.asVoid(Effect.forkIn(Effect.ensuring(tell(threads, to), without(threads)), scope))),
      opened: (thread, closed) => Effect.flatMap(SubscriptionRef.get(shut), (all) => !closed && !all.includes(thread) ? Effect.void
        : Effect.andThen(without([thread]), Effect.asVoid(Effect.forkIn(tell([thread], "back"), scope)))),
      pointer: { on: undefined },
      held: yield* SubscriptionRef.make<string | undefined>(undefined),
      kept: yield* SubscriptionRef.make<Kept | undefined>(undefined),
      still: yield* SubscriptionRef.make<NavigationStatus>({ _tag: "Idle" }),
      reports,
      edges,
      measure: (strip) => Effect.flatMap(SubscriptionRef.get(edges), (was) => {
        const now = edgesIn(strip, parts)
        return JSON.stringify(now) === JSON.stringify(was) ? Effect.void : SubscriptionRef.set(edges, now)
      }),
      // A card shows without the report if it can't be read.
      readReport: (id) => read(id).pipe(
        Effect.flatMap(({ crew }) => SubscriptionRef.update(reports, (all) => ({ ...all, [id]: crew?.report?.text ?? "" }))), Effect.ignore, Effect.provideContext(reads)),
    }
  }))
}
/** Brings back the closed tab of the conversation that opens. Only when another one opens: closed in a second browser, it
 * stays closed there while it is open here. */
export const reopen = Page.ref<HTMLElement, { readonly open: string }>()((_, { open }) => Effect.flatMap(Tabs, ({ opened, parts }) => open === "" ? Effect.void
  // Its tab can be drawn with this one.
  : Effect.andThen(Effect.yieldNow, Effect.suspend(() => opened(open, parts.all("tab").find(({ dataset }) => dataset.open !== undefined)?.dataset.closed !== undefined)))))
/** Looks again at what the strip hides when a tab comes, goes, needs the person or changes its width.
 * The strip itself hears when it scrolls. */
export const watchEdges = Page.ref<HTMLElement, { readonly tabs: string; readonly needs: string }>()(() => Effect.flatMap(Effect.tap(Tabs, () => Effect.yieldNow), ({ measure, parts }) => {
  const strip = parts.find("strip")
  if (!strip) return Effect.void
  return Stream.callback<void>((queue) => Effect.acquireRelease(
    Effect.sync(() => {
      const sized = new ResizeObserver(() => Queue.offerUnsafe(queue, undefined))
      for (const part of [strip, ...strip.children]) sized.observe(part)
      return sized
    }),
    (sized) => Effect.sync(() => sized.disconnect()),
  )).pipe(Stream.runForEach(() => measure(strip)))
}))
