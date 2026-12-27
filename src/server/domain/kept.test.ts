import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect } from "effect"
import { expect, it } from "@effect/vitest"
import { clearOld } from "./kept.server"

it.live("clears old builds out of the folder of the stable copy, and nothing of the person's", () => Effect.gen(function* () {
  const home = yield* Effect.acquireRelease(Effect.promise(() => mkdtemp(join(tmpdir(), "stable-"))), (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })))
  const kept = ["crew.json", "domain.db", "domain.db-shm", "domain.db-wal", "domain.db.broken-2026-12-26T10-00-00-000Z", "domain.db.broken-2026-12-26T10-00-00-000Z-wal"]
  yield* Effect.promise(async () => {
    for (const name of [...kept, "pid", "crew.json.part"]) await writeFile(join(home, name), "x")
    for (const name of ["threads", "abc1234-new", "abc1234-old", "browser"]) {
      await mkdir(join(home, name))
      await writeFile(join(home, name, "a"), "x")
    }
  })
  clearOld(home, "abc1234-new")
  expect((yield* Effect.promise(() => readdir(home))).sort()).toEqual([...kept, "threads", "abc1234-new"].sort())
  expect(yield* Effect.promise(() => readdir(join(home, "threads")))).toEqual(["a"])
}))
