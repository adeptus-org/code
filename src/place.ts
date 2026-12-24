import { Schema } from "effect"

/** What stood at the top of a conversation: a block of one of its turns, such as a paragraph, and how far
 * into it the reader was. It still holds when more turns came, steps folded or the width changed, which a
 * number of pixels from the top doesn't. */
export const Anchor = Schema.Struct({
  /** The first turn is 1. */
  turn: Schema.Number,
  /** Its number among the blocks of its turn, from 0. */
  block: Schema.Number,
  /** From the top of the block to the top of what shows. Below 0, the block started lower. */
  offset: Schema.Number,
  /** How high the block was. */
  height: Schema.Number,
})
export type Anchor = typeof Anchor.Type

/** Something that the reader unfolded, such as the steps of a turn: the turn, and its name there. */
const Fold = Schema.Struct({ turn: Schema.Number, name: Schema.String })
export type Fold = typeof Fold.Type
/** How many of them a conversation keeps, about 5 kB. */
export const mostFolds = 100
const isFold = ({ turn, name }: Fold) => (other: Fold) => other.turn === turn && other.name === name
export const isOpen = (folds: ReadonlyArray<Fold> = [], fold: Fold) => folds.some(isFold(fold))
/** What is unfolded once `fold` opened or closed. Past the most, the one opened longest ago goes. */
export const foldsAfter = (folds: ReadonlyArray<Fold> = [], fold: Fold, open: boolean): ReadonlyArray<Fold> => {
  const others = folds.filter((other) => !isFold(fold)(other))
  return open ? [...others, fold].slice(-mostFolds) : others
}

/** Where a reader left a conversation. */
export const Left = Schema.Struct({
  /** Missing when they were at its end, or had never scrolled. */
  anchor: Schema.optional(Anchor),
  /** The newest turn that had ended when they scrolled in it. Its answer isn't shown from the start again. */
  read: Schema.Number,
  /** The links to a turn that were followed already, by their entry in the browser's history. */
  links: Schema.Array(Schema.String),
  /** What they had unfolded, in every turn. A place counts its height, so it is unfolded again first. */
  folds: Schema.optional(Schema.Array(Fold)),
})
export type Left = typeof Left.Type
export const nowhere: Left = { read: 0, links: [] }

/** A block of a turn, by its distance from the top of what shows. */
export interface Block {
  readonly top: number
  readonly height: number
  /** False inside something that is folded away. */
  readonly shown: boolean
}

/** What stands at the top now, in turn `turn` with these blocks. */
export const anchorAt = (turn: number, blocks: ReadonlyArray<Block>): Anchor | undefined => {
  const above = blocks.findLastIndex(({ shown, top }) => shown && top <= 0)
  const block = above < 0 ? blocks.findIndex(({ shown }) => shown) : above
  const at = blocks[block]
  return at && { turn, block, offset: -at.top, height: at.height }
}

/** How far to scroll to have `anchor` at the top again, given the blocks its turn has now and where that turn
 * ends. Undefined while the log hasn't come as far as that block. */
export const scrollFor = ({ block, offset, height }: Anchor, blocks: ReadonlyArray<Block>, end: number): number | undefined => {
  const at = blocks[block]
  if (at === undefined) return undefined
  const next = blocks.slice(block + 1).find(({ shown }) => shown)?.top ?? end
  // A note on the way folds away once its turn ends. What follows it takes its place.
  if (!at.shown) return next
  // Inside the block, it is the same part of it at another width. Past it stood something that can have
  // folded, such as steps, so it goes no further than to what comes after.
  const into = offset > 0 && offset <= height ? offset * at.height / height : offset
  return Math.min(at.top + into, next)
}
