import { execFileSync } from "node:child_process"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { Effect } from "effect"
import { expect, it } from "@effect/vitest"
import { deleteOldReleases } from "../scripts/leftovers"

it.live("deletes the older builds of the stable copy, and nothing else that is beside the threads", () => Effect.gen(function* () {
  const home = yield* Effect.acquireRelease(Effect.promise(() => mkdtemp(join(tmpdir(), "stable-"))), (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })))
  const files = ["crew.json", "domain.db", "domain.db-shm", "domain.db-wal", "domain.db.broken-2026-12-26T10-00-00-000Z", "nobody-thought-of-this", "pid", "a933bf7-NoFold"]
  // The script names a build after what Git says here, which is longer in a large repository.
  const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim() + "-"
  const [older, longer, current] = yield* Effect.promise(() => Promise.all([commit, "e353eb20c1-", commit].map((prefix) => mkdtemp(join(home, prefix)))))
  yield* Effect.promise(async () => {
    for (const name of files) await writeFile(join(home, name), name)
    for (const name of ["threads", "a933bf7", "a933bf7-notes-of-mine", "worktrees"]) await mkdir(join(home, name))
    for (const folder of [older!, longer!, current!, join(home, "threads"), join(home, "worktrees")]) await writeFile(join(folder, "a"), "x")
  })
  deleteOldReleases(home, basename(current!))
  const left = [...files, "threads", "a933bf7", "a933bf7-notes-of-mine", "worktrees", basename(current!)]
  expect((yield* Effect.promise(() => readdir(home))).sort()).toEqual(left.sort())
  for (const folder of [current!, join(home, "threads"), join(home, "worktrees")]) expect(yield* Effect.promise(() => readdir(folder))).toEqual(["a"])
  for (const name of files) expect(yield* Effect.promise(() => readFile(join(home, name), "utf8"))).toBe(name)
}))
