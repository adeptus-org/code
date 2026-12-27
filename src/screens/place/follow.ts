import { Effect, Option, Schema } from "effect"
import type { ClientNeedsOf, NeedsOf } from "@adeptus/core/renderer/template"
import { Page } from "@adeptus/core/web"
import type { Pane } from "../../model/turn"
import { type Anchor, anchorAt, type Block, foldsAfter, isOpen, Left, nowhere, scrollFor } from "./place"
import { Landmarks } from "../parts/landmarks"
import { threadHref } from "../parts/links"
import { readStored, saveStored } from "../parts/storage"
import { WayBack } from "./back"

/** The parts of a turn that a place in it is told by. They are the same while it runs and after, and none
 * of them is a step, since those fold away. */
const turnBlocks = ".user-message, .brief > *, .brief .reply > *, .results li, .note, .agent-message .reply .part > *"
/** A conversation, and the element of its history. */
interface Turns { readonly element: HTMLElement; readonly history: () => HTMLElement | undefined }
/** What turn `turn` of a conversation is drawn as. The newest isn't in the history yet. */
const turnParts = ({ element: conversation, history: find }: Turns, turn: number): ReadonlyArray<Element> => {
  const history = find()
  const past = history?.children[turn - 1]
  if (past) return [past]
  if (turn !== (history?.childElementCount ?? 0) + 1) return []
  return [...conversation.children].filter((part) => part !== history && !part.matches(".queued"))
}
// ADEPTUS-WORKAROUND: Refs can't hold what Markdown draws, so these two search for what they measure.
const blocksIn = (conversation: Turns, turn: number): ReadonlyArray<Block> => {
  const { top } = conversation.element.getBoundingClientRect()
  return turnParts(conversation, turn).flatMap((part) => [...(part.matches(turnBlocks) ? [part] : []), ...part.querySelectorAll(turnBlocks)]).map((block) => {
    const at = block.getBoundingClientRect()
    // What is folded away can still have a box.
    return { top: at.top - top, height: at.height, shown: block.checkVisibility() }
  })
}

/** What can be folded away in turn `turn`, by a name that stays the same while the turn grows. */
const foldsIn = (conversation: Turns, turn: number): ReadonlyArray<readonly [string, HTMLDetailsElement]> => {
  const seen = new Map<string, number>()
  return turnParts(conversation, turn).flatMap((part) => [...part.querySelectorAll<HTMLDetailsElement>("details.disclosure")]).map((fold) => {
    const name = fold.className + "/" + (fold.children[1]?.className ?? "")
    const before = seen.get(name) ?? 0
    seen.set(name, before + 1)
    return [name + before, fold]
  })
}

const placeKey = (pane: Pane, id: string) => `adeptus-code:place:${pane}:${id}`
const leftWire = Schema.fromJsonString(Left)
const decodeLeft = Schema.decodeUnknownOption(leftWire)

/** Keeps a conversation at its newest message as it grows, such as a turn the thread beside
 * started, while the reader is at the bottom. One who scrolled up to read stays where they are.
 * When a turn has ended, it shows its answer from the start instead of the answer's last lines,
 * until the reader scrolls: from then on the end is where they went, so it keeps them there. A link
 * to one turn, such as `#turn-2`, or to `#goals`, opens the page's own thread there instead, or the helper
 * open beside its commander.
 *
 * A reader who comes back finds the conversation where they left it, for as long as the tab is open. It is
 * held there until the reader scrolls or writes. */
const followNewest = Page.ref<HTMLElement, { readonly id: string; readonly pane: Pane; readonly heard: Heard; readonly sent: { free: (() => void) | undefined } }>()((element, { id, pane, heard, sent }) => Effect.flatMap(Effect.all([WayBack, Landmarks]), ([way, landmarks]) =>
  Effect.asVoid(
    Effect.acquireRelease(
      Effect.sync(() => {
        const key = placeKey(pane, id)
        const history = () => landmarks.find(`history ${pane}`)
        const conversation: Turns = { element, history }
        let left = Option.getOrElse(Option.flatMap(readStored(key), decodeLeft), () => nowhere)
        const leave = (at: Partial<Left>) => {
          left = { ...left, ...at }
          saveStored(key, JSON.stringify(left))
        }
        let atEnd = true
        let height = element.scrollHeight
        let placed = -1
        let turns = 0
        const past = () => history()?.childElementCount ?? 0
        /** The answer of the newest turn, once that has ended. After a message in the middle of it, that can be all it said. */
        const ended = () => {
          const reply = landmarks.find(`reply ${pane}`)
          return reply?.matches('[aria-busy="false"]') ? [...reply.children].find((part) => part.matches(".part")) ?? landmarks.find(`answer ${pane}`) : undefined
        }
        // The address changes while the page before is still there, whose turns the link doesn't mean.
        const here = () => (pane === "main" ? location.pathname === threadHref(id) : new URLSearchParams(location.search).get("with") === id)
        /** The turn that the link names. The goals are in the first. */
        const linkedTurn = () => pane !== (element.closest(".panes[data-helper]") ? "side" : "main") || !here() ? 0 : location.hash === "#goals" ? 1 : Number(/^#turn-(\d+)$/.exec(location.hash)?.[1] ?? 0)
        // Back leads to the entry of a link again, and then to where the reader went from there.
        const entry = () => { const at = window.navigation?.currentEntry?.key; return at && at + location.hash }
        let linked = linkedTurn()
        let link = entry()
        if (linked && left.anchor && (link ? left.links.includes(link) : way.returning)) linked = 0
        /** The place that it is held at. */
        let kept = linked ? undefined : left.anchor
        const free = () => {
          if (kept === undefined) return
          kept = undefined
          atEnd = false
        }
        const toKept = (kept: Anchor) => {
          turns = past()
          atEnd = false
          // Another part of the page is in its place, as on a phone.
          if (element.clientHeight === 0) return
          const end = kept.turn > turns ? element.scrollHeight - element.scrollTop : blocksIn(conversation, kept.turn + 1).find(({ shown }) => shown)?.top ?? element.scrollHeight - element.scrollTop
          const by = scrollFor(kept, blocksIn(conversation, kept.turn), end)
          const to = by === undefined ? undefined : element.scrollTop + by
          if (to !== undefined) element.scrollTop = to
          placed = element.scrollTop
          height = element.scrollHeight
        }
        /** Keeps where the reader is now. */
        const leaveHere = () => {
          if (element.clientHeight === 0) return
          const { top } = element.getBoundingClientRect()
          const exchanges = [...history()?.children ?? []]
          const at = exchanges.findIndex((exchange) => exchange.getBoundingClientRect().bottom > top)
          const turn = at < 0 ? exchanges.length + 1 : at + 1
          leave({ anchor: atEnd ? undefined : anchorAt(turn, blocksIn(conversation, turn)) })
        }
        /** What each fold on the page was when it was last set to how the reader had it. A turn is drawn anew
         * as it goes into the history, and an element can be used again for the next turn. */
        const set = new WeakMap<HTMLDetailsElement, string>()
        const unfold = () => {
          for (const turn of new Set([...(left.folds ?? []).map(({ turn }) => turn), past() + 1])) for (const [name, fold] of foldsIn(conversation, turn)) {
            const [was, is] = [set.get(fold), turn + "/" + name]
            if (was === is) continue
            set.set(fold, is)
            const open = isOpen(left.folds, { turn, name })
            if (open || was !== undefined) fold.open = open
          }
        }
        const toLinked = () => {
          turns = past()
          const [part] = turnParts(conversation, linked)
          const turn = (location.hash === "#goals" ? landmarks.all("goals").find((goals) => element.contains(goals)) : null) ?? part
          if (turn) element.scrollTop += turn.getBoundingClientRect().top - element.getBoundingClientRect().top - 16
          placed = element.scrollTop
          atEnd = false
          if (!turn) return
          leaveHere()
          if (link && !left.links.includes(link)) leave({ links: [...left.links, link].slice(-20) })
        }
        const followLink = () => {
          linked = linkedTurn()
          if (!linked) return
          link = entry()
          kept = undefined
          toLinked()
        }
        const toEnd = () => {
          if (linked) return toLinked()
          if (kept) return toKept(kept)
          // A new turn is where the reader wants to be, wherever they were in the last one.
          if (past() > turns) atEnd = true
          turns = past()
          if (!atEnd) return
          const answer = ended()
          element.scrollTop = answer && left.read !== turns + 1
            ? element.scrollTop + answer.getBoundingClientRect().top - element.getBoundingClientRect().top - 16
            : element.scrollHeight
          placed = element.scrollTop
          if (left.anchor) leave({ anchor: undefined })
        }
        // A scroll is the reader's when it follows their wheel, touch, key or pointer, or when the
        // content kept its height. Otherwise the content changed under it, such as a turn redrawn
        // from its start, and the browser moved the scroll: that says nothing about the reader.
        let byReader = false
        let holding = false
        const reader = () => {
          byReader = true
          free()
        }
        const hold = (down: boolean) => () => {
          holding = down
          if (down) free()
        }
        /** The reader went to where they are now, or changed what is there. */
        const stay = () => {
          atEnd = element.scrollHeight - element.scrollTop - element.clientHeight < 80
          linked = 0
          leaveHere()
          leave({ read: ended() ? past() + 1 : 0 })
        }
        const onScroll = () => {
          if (Math.abs(element.scrollTop - placed) > 1 && element.clientHeight > 0 && (byReader || holding || element.scrollHeight === height)) {
            free()
            stay()
          }
          byReader = false
          height = element.scrollHeight
        }
        // What the reader unfolds is part of where they are. What the page unfolded for them is as they had it.
        const onToggle = ({ target }: Event) => {
          if (!(target instanceof HTMLDetailsElement)) return
          const exchange = target.closest(".exchange")
          const turn = exchange ? [...exchange.parentElement!.children].indexOf(exchange) + 1 : past() + 1
          const name = foldsIn(conversation, turn).find(([, fold]) => fold === target)?.[0]
          if (name === undefined || isOpen(left.folds, { turn, name }) === target.open) return
          set.set(target, turn + "/" + name)
          leave({ folds: foldsAfter(left.folds, { turn, name }, target.open) })
          if (element.clientHeight === 0) return
          free()
          stay()
        }
        const inputs = [
          ["wheel", reader],
          ["touchmove", reader],
          ["keydown", reader],
          ["pointerdown", hold(true)],
          ["pointerup", hold(false)],
          ["pointercancel", hold(false)],
        ] as const
        const grown = new MutationObserver(() => {
          unfold()
          toEnd()
        })
        // Also when the pane is shown, such as the phone's Beside tab: while hidden it had no height.
        let hidden = element.clientHeight === 0
        const resized = new ResizeObserver(() => {
          // Not every browser keeps the scroll of what is hidden.
          if (hidden && element.clientHeight > 0 && !linked && !atEnd) kept ??= left.anchor
          hidden = element.clientHeight === 0
          toEnd()
        })
        heard.scroll = onScroll
        // ADEPTUS-WORKAROUND: It doesn't bubble, and `on` has no capture phase.
        element.addEventListener("toggle", onToggle, { capture: true })
        for (const [name, listener] of inputs) element.addEventListener(name, listener, { passive: true })
        // What the reader writes takes them to it, as any new turn does unless it is held.
        sent.free = free
        grown.observe(element, { childList: true, subtree: true, characterData: true, attributeFilter: ["aria-busy"] })
        resized.observe(element)
        // ADEPTUS-WORKAROUND: `on` can't hear the window.
        window.addEventListener("hashchange", followLink)
        // The router moves within a page without that event.
        let hash = location.hash
        const followEntry = () => {
          if (location.hash === hash) return
          hash = location.hash
          followLink()
        }
        window.navigation?.addEventListener("currententrychange", followEntry)
        unfold()
        toEnd()
        return () => {
          window.removeEventListener("hashchange", followLink)
          window.navigation?.removeEventListener("currententrychange", followEntry)
          grown.disconnect()
          resized.disconnect()
          if (sent.free === free) sent.free = undefined
          if (heard.scroll === onScroll) heard.scroll = undefined
          element.removeEventListener("toggle", onToggle, { capture: true })
          for (const [name, listener] of inputs) element.removeEventListener(name, listener)
        }
      }),
      (stop) => Effect.sync(stop),
    ),
  )),
)

/** What the element of a conversation hears, for the one that follows it. */
interface Heard { scroll: (() => void) | undefined }
const Kept = Page.component({ state: (): Heard => ({ scroll: undefined }) }, ({ id, pane, sent, content }: { readonly id: string; readonly pane: Pane; readonly sent: { free: (() => void) | undefined }; readonly content: ReadonlyArray<Page.TemplateNode> }, _services, ui) =>
  ui.el("div", { class: "conversation", ref: followNewest({ id, pane, sent, heard: ui.state.value }), on: { scroll: () => ui.state.value.scroll?.() } }, ...content))
/** The turns of a thread, which scroll in its pane. It keeps the reader's place in them. */
// ADEPTUS-WORKAROUND: Page.component can't be generic. See ../../design/dialog/dialog.ts.
export const conversation = <const T extends ReadonlyArray<Page.TemplateNode<unknown, unknown>>>(ui: Page.TemplateUI, props: { readonly key?: string; readonly id: string; readonly pane: Pane; /** Hears that something was sent in the pane. */ readonly sent: { free: (() => void) | undefined } }, ...content: T): Page.TemplateRoot<NeedsOf<T[number]>, ClientNeedsOf<T[number]> | Landmarks | WayBack> =>
  Kept(ui, { ...props, content: content as ReadonlyArray<Page.TemplateNode> })
