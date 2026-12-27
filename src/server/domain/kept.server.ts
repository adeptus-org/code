import { readdirSync, rmSync } from "node:fs"
import { join } from "node:path"

// Without imports from packages, since `scripts/stable.mjs` runs it too.

/** What is the person's in the folder of the stable copy: the threads, and beside them the usual crew and the domain. What the
 * domain wrote last can be in a file whose name only starts like it, and one that was broken is kept as well. */
const isKept = (name: string) => name === "threads" || name === "crew.json" || name.startsWith("domain.db")
/** Deletes all else in `home`, except what is called `current`. */
export const clearOld = (home: string, current: string) => {
  for (const name of readdirSync(home)) if (!isKept(name) && name !== current) rmSync(join(home, name), { recursive: true, force: true })
}
