import { readdirSync, rmSync } from "node:fs"
import { join } from "node:path"

/** What `npm run stable` calls the folder of a build: the short commit, and six characters from `mkdtemp`. */
const release = /^[0-9a-f]{7,40}-[A-Za-z0-9]{6}$/

/** Deletes the older builds in `home`, and not the one called `current`. All else there is the person's, whatever it is
 * called: the threads, the crews, and what is only added later. */
export const deleteOldReleases = (home: string, current: string) => {
  for (const entry of readdirSync(home, { withFileTypes: true })) {
    if (entry.isDirectory() && release.test(entry.name) && entry.name !== current) rmSync(join(home, entry.name), { recursive: true, force: true })
  }
}
