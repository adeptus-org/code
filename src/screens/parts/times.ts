

export const seconds = (value: number) => value.toFixed(1) + " s"

/** How long `ms` is, in one unit. */
export const ageOf = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return seconds < 60 ? `${seconds} s` : seconds < 7200 ? `${Math.floor(seconds / 60)} min` : `${Math.floor(seconds / 3600)} h`
}

export const clockTime = (began?: number) => began === undefined ? "—" : new Date(began).toTimeString().slice(0, 5)
const dayOf = (at: number) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })
const midnightOf = (at: number) => new Date(at).setHours(0, 0, 0, 0)
/** A time, with its day when that isn't today. */
export const sentAt = (at?: number) => at === undefined ? "" : (midnightOf(at) === midnightOf(Date.now()) ? "" : dayOf(at) + ", ") + clockTime(at)
