import { Context, Effect, Layer, Option, Schema } from "effect"
import type { ClientNeedsOf, NeedsOf } from "@adeptus/core/renderer/template"
import { Page } from "@adeptus/core/web"
import { disclosure } from "../../design"
import type { Pane } from "../../model/turn"
import { readStored, saveStored } from "../parts/storage"
import { Fold, foldsAfter, isOpen } from "./place"

/** What a reader unfolded in one conversation. */
export interface Unfolded {
  readonly isOpen: (fold: Fold) => boolean
  /** Keeps that the reader opened or closed one. */
  readonly keep: (fold: Fold, open: boolean) => void
  /** Whether they did since this was last asked. */
  readonly changed: () => boolean
}

const foldsWire = Schema.fromJsonString(Schema.Array(Fold))
const decodeFolds = Schema.decodeUnknownOption(foldsWire)

/** Keeps it for as long as the tab is open, also when the page loads again. */
const unfoldedAt = (key: string): Unfolded => {
  let folds: ReadonlyArray<Fold> = Option.getOrElse(Option.flatMap(readStored(key), decodeFolds), () => [])
  let changed = false
  return {
    isOpen: (fold) => isOpen(folds, fold),
    keep: (fold, open) => {
      changed = true
      folds = foldsAfter(folds, fold, open)
      saveStored(key, folds.length ? JSON.stringify(folds) : "")
    },
    changed: () => {
      const was = changed
      changed = false
      return was
    },
  }
}

/** What a reader unfolded, by the pane and the thread in it. */
export class Folds extends Context.Service<Folds, { readonly of: (pane: Pane, thread: string) => Unfolded }>()("harness/Folds") {
  static readonly layer = Layer.sync(Folds, () => {
    const all = new Map<string, Unfolded>()
    return {
      of: (pane, thread) => {
        const key = `adeptus-code:folds:${pane}:${thread}`
        const unfolded = all.get(key) ?? unfoldedAt(key)
        all.set(key, unfolded)
        return unfolded
      },
    }
  })
}

/** Where a part of a turn stands. The first turn is 1. A message that its agent read on the way ends one part and begins the
 * next, so a turn without any has only part 0. These stay the same while the turn grows, and once it is over. */
export interface TurnPart { readonly pane: Pane; readonly thread: string; readonly turn: number; readonly part: number }

interface TurnFoldProps {
  readonly at: TurnPart
  /** What folds away. A part of a turn has each of them once. */
  readonly kind: "steps" | "edits" | "notes"
  readonly class: string
  readonly words: ReadonlyArray<Page.TemplateNode | string>
  /** Whether what is in it isn't drawn while it is closed. A server draws it all the same, for a page without JavaScript. */
  readonly lazy?: boolean | undefined
}

interface Drawn { readonly placed: boolean }
/** Says that a fold is in a page. A server never does. */
const inPage = Page.ref<HTMLElement, { readonly update: (change: (was: Drawn) => Drawn) => Effect.Effect<void> }>()(
  (_, { update }) => Effect.suspend(() => update((was) => (was.placed ? was : { placed: true }))))

const TurnFold = Page.component(
  { uses: { folds: Folds }, state: (): Drawn => ({ placed: false }) },
  ({ at: { pane, thread, turn, part }, kind, class: own, words, lazy = false, content }: TurnFoldProps & { readonly content: (drawn: boolean) => ReadonlyArray<Page.TemplateNode> }, { folds }, ui) => {
    const { value: { placed }, update } = ui.state
    const fold = { turn, name: kind + part }
    const unfolded = folds.of(pane, thread)
    // The server has them all closed. The browser opens those of its reader as it takes the page over.
    const open = unfolded.isOpen(fold)
    return disclosure(ui, { id: `${pane}-${turn}-${fold.name}`, look: "line", class: own, words, open,
      // A new object draws it again.
      onOpenChange: (next) => Effect.andThen(Effect.sync(() => unfolded.keep(fold, next)), update((was) => ({ ...was }))),
      ...(lazy && { attrs: { ref: inPage({ update }) } }) }, ...content(open || !lazy || !placed))
  },
)
/** A part of a turn that folds away below a line. It is as the reader left it when they come back to the conversation, and when
 * its turn moves into the history. `content` is told whether to draw all of it. */
// ADEPTUS-WORKAROUND: Page.component can't be generic. See ../../design/dialog/dialog.ts.
export const turnFold = <const T extends ReadonlyArray<Page.TemplateNode<unknown, unknown>>>(ui: Page.TemplateUI, props: TurnFoldProps & { readonly content: (drawn: boolean) => T }): Page.TemplateRoot<NeedsOf<T[number]> | Folds, ClientNeedsOf<T[number]>> =>
  TurnFold(ui, props as unknown as Parameters<typeof TurnFold>[1])
