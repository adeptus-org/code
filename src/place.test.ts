import { expect, it } from "@effect/vitest"
import { anchorAt, foldsAfter, isOpen, mostFolds, scrollFor, type Block, type Fold } from "./place"

/** Blocks of these heights, with 14 pixels between them, the first at `top`. A height of 0 is folded away. */
const blocks = (top: number, ...heights: ReadonlyArray<number>): ReadonlyArray<Block> =>
  heights.map((height, index) => ({ height, shown: height > 0, top: top + heights.slice(0, index).reduce((sum, before) => sum + (before > 0 ? before + 14 : 0), 0) }))

it("brings back the same part of the same block, wherever its turn is now", () => {
  const anchor = anchorAt(3, blocks(-150, 100, 200, 80))!
  expect(anchor).toEqual({ turn: 3, block: 1, offset: 36, height: 200 })
  expect(scrollFor(anchor, blocks(-150, 100, 200, 80), 500)).toBe(0)
  // The turn stands lower, after others that loaded above it or grew.
  expect(scrollFor(anchor, blocks(4000, 100, 200, 80), 5000)).toBe(4150)
  // On a narrower screen it is as far into a longer paragraph.
  expect(scrollFor(anchor, blocks(0, 100, 400, 80), 900)).toBe(114 + 72)
})

it("waits for a block that the log hasn't come to", () => {
  const anchor = anchorAt(1, blocks(-300, 100, 200, 80))!
  expect(anchor.block).toBe(1)
  expect(scrollFor(anchor, blocks(0, 100), 100)).toBeUndefined()
  expect(scrollFor(anchor, [], 0)).toBeUndefined()
})

it("goes no further than what follows when steps folded, or takes that when the block itself did", () => {
  // Between the two blocks stood 900 pixels of opened steps, and the reader was in them.
  const anchor = anchorAt(2, [{ top: -500, height: 40, shown: true }, { top: 440, height: 80, shown: true }])!
  expect(anchor).toMatchObject({ block: 0, offset: 500 })
  expect(scrollFor(anchor, blocks(0, 40, 80), 200)).toBe(54)
  // A note on the way, which folds once the turn has ended.
  const note = anchorAt(2, blocks(-60, 40, 30, 80))!
  expect(note.block).toBe(1)
  expect(scrollFor(note, blocks(0, 40, 0, 80), 200)).toBe(54)
  // The last block of its turn goes no further than the next turn.
  expect(scrollFor({ turn: 1, block: 0, offset: 700, height: 40 }, blocks(0, 40), 60)).toBe(60)
})

it("keeps the room above a first block, and has no place where nothing shows", () => {
  const anchor = anchorAt(1, blocks(8, 40, 80))!
  expect(anchor).toEqual({ turn: 1, block: 0, offset: -8, height: 40 })
  expect(scrollFor(anchor, blocks(8, 40, 80), 200)).toBe(0)
  expect(anchorAt(1, [])).toBeUndefined()
  expect(anchorAt(1, blocks(0, 0, 0))).toBeUndefined()
})

it("remembers what was unfolded in every turn, up to a limit", () => {
  const [steps, files] = [{ turn: 1, name: "steps" }, { turn: 4, name: "files" }]
  const both = foldsAfter(foldsAfter(undefined, steps, true), files, true)
  expect([isOpen(both, steps), isOpen(both, files), isOpen(both, { turn: 4, name: "steps" }), isOpen(undefined, steps)]).toEqual([true, true, false, false])
  expect(foldsAfter(both, steps, false)).toEqual([files])
  // Opened again, it is the newest, so it is the last to go.
  let folds: ReadonlyArray<Fold> = foldsAfter(both, steps, true)
  for (let turn = 10; turn < 10 + mostFolds - 1; turn++) folds = foldsAfter(folds, { turn, name: "steps" }, true)
  expect(folds).toHaveLength(mostFolds)
  expect([isOpen(folds, steps), isOpen(folds, files)]).toEqual([true, false])
})
