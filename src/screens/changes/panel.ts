import { Match } from "effect"
import { Page, RouterStatus } from "@adeptus/core/web"
import { notice } from "../../design"
import { LiveFeed } from "../../model/turn"
import type { HelperChanges, ThreadSummary, Worktree } from "../../model/threads"
import { changeCount, fileCount } from "../parts/files"
import { glyph } from "../parts/glyph"
import { threadHref } from "../parts/links"
import { Room } from "../parts/room"
import { heldWords, standing } from "../parts/standing"
import { titleOf } from "../parts/words"
import { BranchChanges } from "./branch"
import { type ChangesProps, sharedWords } from "./changes"
import { DrawerCommit, PanelCommit, SharedFiles } from "./commit"
import { fileList, MergedFiles, type PanelPlace } from "./files"

/** What takes the commit form's place for a builder's changes, which the server merges itself. */
const mergeStatus = (ui: Page.TemplateUI, { branch, state, detail, helps, shared }: Worktree) =>
  ui.el(
    "div",
    { class: "commit" },
    notice(ui,
      Match.value(state).pipe(
        Match.when("working", () => shared ? `On ${branch}, which it shares with the others. It is finished once it has committed its work and the checks pass.` : `On ${branch}. Its commits are merged when a turn finishes and the checks pass.`),
        Match.when("merging", () => shared ? "Running the checks…" : "Running the checks, then merging…"),
        Match.when("merged", () => helps ? `Finished. Its work is in the conversation's branch${detail ? " as " + detail : ""}.` : `Merged as ${detail ?? "a new commit"}.`),
        Match.when("held", () => `${heldWords({ shared })}. ${detail ?? ""}`),
        Match.when("unchanged", () => shared ? "Finished without a change." : "Finished with nothing to merge."),
        Match.exhaustive,
      ),
      { tone: state === "held" ? "fault" : "ok", class: "merge-said" }),
  )

/** A commander's helper that changed files. It opens that helper's own changes. */
const helperChanges = (ui: Page.TemplateUI, { thread, changes: { files, merged } }: { readonly thread: ThreadSummary; readonly changes: HelperChanges }) => {
  const { words, tone } = standing(thread)
  return ui.el("li", { key: thread.id }, ui.el("a", { class: "helper-changes", href: threadHref(thread.id, { panel: "changes" }) },
    glyph(ui, thread),
    ui.el("span", { class: "title" }, titleOf(thread.title)),
    ui.el("span", { class: "counts" }, ...changeCount(ui, files)),
    ui.el("small", {}, ui.el("span", { "data-tone": tone }, words), files.length ? ", " + fileCount(files) : "", merged && tone !== "merged" ? thread.worktree?.helps ? " finished earlier" : " merged earlier" : "")))
}

type PanelNode = Page.TemplateNode<RouterStatus | LiveFeed, LiveFeed | Room>
/** The panel's body, and what stands below it. */
export const changesPanel = (ui: Page.TemplateUI, at: PanelPlace, { shown, shared, checkout, intent, merge, phone }: ChangesProps & { readonly phone?: boolean }): ReadonlyArray<PanelNode> => {
  const body = (...content: ReadonlyArray<PanelNode>): PanelNode => ui.el("div", { class: "panel-body", key: shown.of }, ...content)
  const Commit = at === "panel" ? PanelCommit : DrawerCommit
  return Match.value(shown).pipe(
    Match.when({ of: "helper" }, ({ thread: { id, worktree }, changes, unread }) => {
      const { files = [], merged, lost } = changes ?? {}
      return [
        body(
          ...(merged && files.length && worktree?.state !== "merged" ? [ui.el("p", { key: "earlier" }, worktree?.helps ? "It has nothing new. This is what it finished earlier." : "It has nothing new. This is what it merged earlier.")] : []),
          ...(lost ? [ui.el("p", { key: "lost" }, files.length ? "Git no longer knows what some of its merges changed." : "Git no longer knows what this merge changed.")] : []),
          ...(files.length === 0 ? lost ? [] : [ui.el("p", { key: "none" }, unread ? "Reading its changes…" : "No changes")]
            : merged ? [MergedFiles(ui, { key: "merged " + id, at, thread: id, commit: merged, files })] : [fileList(ui, at, files)])),
        worktree ? mergeStatus(ui, worktree) : ui.el("div", { class: "commit" }, notice(ui, "It only tests. Nothing it changes in its worktree is merged.", { tone: "note", class: "merge-said" })),
      ]
    }),
    Match.when({ of: "conversation" }, (shown) => [body(BranchChanges(ui, { key: shown.thread.id, at, shown, intent: merge }))]),
    Match.when({ of: "shares" }, ({ thread, lead }) => [body(ui.el("p", { key: "shares" }, thread.aside ? "Its work was set aside, so none of it counts as a change of the conversation. "
      : "It works in its commander's folder. What it commits there is part of the conversation's changes. ",
      ...(lead ? [ui.el("a", { href: threadHref(lead.id, { panel: "changes" }) }, "Changes of the conversation")] : [])))]),
    Match.when({ of: "crew" }, ({ helpers, unread }) => [
      body(
        helpers.length ? ui.el("ul", { class: "changed-by", "aria-label": "Helpers that changed files" }, ...helpers.map((helper) => helperChanges(ui, helper)))
          : ui.el("p", {}, unread ? "Reading what the helpers changed…" : "No changes yet. When a helper changes files, it is listed here."),
        SharedFiles(ui, { key: "shared", at, files: shared, checkout, intent, phone })),
    ]),
    Match.when({ of: "checkout" }, () => [
      body(ui.el("p", { class: "shared-label", title: checkout.path }, sharedWords(shared.length, checkout) + "."), ...(shared.length ? [fileList(ui, at, shared)] : [])),
      Commit(ui, { intent, checkout, files: shared.length, phone }),
    ]),
    Match.exhaustive,
  )
}
