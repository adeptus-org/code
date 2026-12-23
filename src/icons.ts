import type { Page } from "@adeptus/core/web"
import alert from "@primer/octicons/build/svg/alert-16.svg?raw"
import arrowRight from "@primer/octicons/build/svg/arrow-right-16.svg?raw"
import check from "@primer/octicons/build/svg/check-16.svg?raw"
import chevronDown from "@primer/octicons/build/svg/chevron-down-16.svg?raw"
import chevronLeft from "@primer/octicons/build/svg/chevron-left-16.svg?raw"
import chevronRight from "@primer/octicons/build/svg/chevron-right-16.svg?raw"
import columns from "@primer/octicons/build/svg/columns-16.svg?raw"
import comment from "@primer/octicons/build/svg/comment-16.svg?raw"
import copy from "@primer/octicons/build/svg/copy-16.svg?raw"
import eye from "@primer/octicons/build/svg/eye-16.svg?raw"
import fileAdded from "@primer/octicons/build/svg/file-added-16.svg?raw"
import fileDiff from "@primer/octicons/build/svg/file-diff-16.svg?raw"
import fileRemoved from "@primer/octicons/build/svg/file-removed-16.svg?raw"
import gitBranch from "@primer/octicons/build/svg/git-branch-16.svg?raw"
import gitCommit from "@primer/octicons/build/svg/git-commit-16.svg?raw"
import gitMerge from "@primer/octicons/build/svg/git-merge-16.svg?raw"
import gitMergeQueue from "@primer/octicons/build/svg/git-merge-queue-16.svg?raw"
import hourglass from "@primer/octicons/build/svg/hourglass-16.svg?raw"
import kebab from "@primer/octicons/build/svg/kebab-horizontal-16.svg?raw"
import link from "@primer/octicons/build/svg/link-16.svg?raw"
import linkExternal from "@primer/octicons/build/svg/link-external-16.svg?raw"
import pencil from "@primer/octicons/build/svg/pencil-16.svg?raw"
import plus from "@primer/octicons/build/svg/plus-16.svg?raw"
import question from "@primer/octicons/build/svg/question-16.svg?raw"
import reply from "@primer/octicons/build/svg/reply-16.svg?raw"
import screenFull from "@primer/octicons/build/svg/screen-full-16.svg?raw"
import search from "@primer/octicons/build/svg/search-16.svg?raw"
import squareFill from "@primer/octicons/build/svg/square-fill-16.svg?raw"
import stopwatch from "@primer/octicons/build/svg/stopwatch-16.svg?raw"
import sync from "@primer/octicons/build/svg/sync-16.svg?raw"
import terminal from "@primer/octicons/build/svg/terminal-16.svg?raw"
import trash from "@primer/octicons/build/svg/trash-16.svg?raw"
import workflow from "@primer/octicons/build/svg/workflow-16.svg?raw"
import x from "@primer/octicons/build/svg/x-16.svg?raw"
import xCircleFill from "@primer/octicons/build/svg/x-circle-fill-16.svg?raw"
import zap from "@primer/octicons/build/svg/zap-16.svg?raw"

// GitHub Octicons, one file each: the package's main module would put every icon in the browser's
// bundle.
const files = {
  alert, arrowRight, check, chevronDown, chevronLeft, chevronRight, columns, comment, copy, eye, fileAdded, fileDiff, fileRemoved,
  gitBranch, gitCommit, gitMerge, gitMergeQueue, hourglass, kebab, link, linkExternal, pencil, plus, question, reply,
  screenFull, search, squareFill, stopwatch, sync, terminal, trash, workflow, x, xCircleFill, zap,
}
export type IconName = keyof typeof files

/** How far each lopsided icon moves, at 16px, so that the circle around it is centered. */
const offsets: { readonly [name in IconName]?: readonly [x: number, y: number] } = {
  alert: [0, -1.19],
  chevronDown: [0, 1.12],
  gitMerge: [0.82, 0],
  gitMergeQueue: [1, -0.61],
  kebab: [0, 0.5],
  plus: [0.25, 0.25],
}

interface IconOptions {
  readonly size?: number
  /** For an icon alone in a tile or a button. In a line of text an icon keeps its box. */
  readonly alone?: boolean
  /** What it says, when no word beside it does. */
  readonly label?: string
}

export const icon = (ui: Page.TemplateUI, name: IconName, { size = 16, alone = false, label }: IconOptions = {}) => {
  const [x, y] = (alone ? offsets[name] : undefined) ?? [0, 0]
  const scale = size / 16
  return ui.svg(
    "svg",
    {
      class: "octicon",
      width: String(size),
      height: String(size),
      viewBox: "0 0 16 16",
      fill: "currentColor",
      ...(label === undefined ? { "aria-hidden": "true" } : { role: "img", "aria-label": label }),
      ...(x || y ? { style: `transform: translate(${x * scale}px, ${y * scale}px)` } : {}),
    },
    ...Array.from(files[name].matchAll(/ d="([^"]+)"/g), ([, d]) => ui.svg("path", { d: d! })),
  )
}
