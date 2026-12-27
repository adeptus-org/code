import type { Message } from "../../../model/prompt"
import type { Passed } from "../../../model/threads"
import type { Entry, TurnEvent } from "../../../model/turn"
import { againOf, haltOf, isByPerson } from "./stops.server"

// How what the person wrote about a helper gets to that helper: the commander reads it, passes it on, and the helper reads that.

/** What the person wrote about helper `thread`, in turn `turn` of its commander, which read it `at` that time. The one that began the turn has no `id`, but
 * its ID in the queue if it was `queued` before. */
interface About { readonly id?: string; readonly queued?: string | undefined; readonly turn: number; readonly at: number; readonly thread: string; readonly text: string }

const plain = (text: string) => text.replace(/\s+/g, " ").trim()

/** What the person wrote about a helper that the thread with `entries` has read, oldest first. */
export const aboutsOf = (entries: ReadonlyArray<Entry>) => {
  let turn = 0
  let start = 0
  return entries.flatMap(({ event, began, at }): ReadonlyArray<About> => {
    if (event._tag === "prompt") {
      turn++
      start = began ?? start
    }
    if (event._tag === "prompt" && !event.forwarded && event.about !== undefined) return [{ queued: event.queued, turn, at: start, thread: event.about, text: event.text }]
    return event._tag === "read" && event.about !== undefined ? [{ id: event.id, turn, at: start + at * 1000, thread: event.about, text: event.text }] : []
  })
}
/** The newest of `abouts` that `text`, for helper `to`, repeats word for word. It can be from an earlier turn: the commander
 * keeps one about a stopped helper until the person wants that to go on. */
export const repeatedIn = (abouts: ReadonlyArray<About>, to: string, text: string) =>
  abouts.findLast((about) => about.thread === to && plain(about.text) === plain(text))

/** Whether `text` is all of `abouts` in one, word for word. */
export const isWhole = (abouts: ReadonlyArray<About>, text: string) => plain(abouts.map((about) => about.text).join(" ")) === plain(text)

/** What a commander passed on, with the messages of the person that each is `of`, and whether it `changed` their words.
 * Older logs don't say which: there, other words are for all that its turn has read about that helper and not passed on yet. */
export const passesOf = (entries: ReadonlyArray<Entry>) => {
  const done = new Set<string>()
  const keyOf = ({ turn, id }: About) => `${turn} ${id}`
  return entries.flatMap(({ event }, index): ReadonlyArray<Extract<TurnEvent, { _tag: "passed" }> & Pick<Passed, "of" | "changed">> => {
    if (event._tag !== "passed") return []
    // The helper can have it before its commander.
    if (event.direct !== undefined) {
      const about = aboutsOf(entries).find(({ id, queued }) => id === event.direct || queued === event.direct)
      if (about) done.add(keyOf(about))
      return [{ ...event, of: [about ? { turn: about.turn, id: about.id } : { turn: event.turn, id: event.direct }], changed: false }]
    }
    const abouts = aboutsOf(entries.slice(0, index))
    const same = repeatedIn(abouts, event.thread, event.text)
    const of = same ? [same] : event.of ? abouts.filter((about) => event.of!.some(({ turn, id }) => turn === about.turn && id === about.id)) : abouts.filter((about) => about.turn === event.turn && about.thread === event.thread && !done.has(keyOf(about)))
    for (const about of of) done.add(keyOf(about))
    return [{ ...event, of: of.map(({ turn, id }) => ({ turn, id })), changed: of.length === 0 || !isWhole(of, event.text) }]
  })
}

/** When the helper with `entries` read a message, if it did. An agent has its prompt once it starts. One that was cut off
 * before that reads it in the turn that goes on with it, so until then the message is `due`. */
export const readingOf = (entries: ReadonlyArray<Entry>, same: (message: Message) => boolean): { readonly at?: number; readonly due: boolean } => {
  let began = 0
  let due = false
  for (const entry of entries) {
    const { event } = entry
    if (event._tag === "prompt") {
      began = entry.began ?? began
      due = event.from?.some(same) === true || (due && event.resumes !== undefined)
    }
    if ((event._tag === "start" && due) || (event._tag === "heard" && same(event.from))) return { at: began + entry.at * 1000, due: false }
  }
  return { due }
}

/** What the person wrote about helper `to`, with `its` entries, that its commander `from`, with `entries`, can pass on now in
 * other words. For a helper that they stopped, that is all it read since the last turn that the helper began and that didn't
 * reach it. For one at work, it is what this turn read since the helper last went on and didn't pass on. */
export const openFor = (entries: ReadonlyArray<Entry>, from: string, to: string, its: ReadonlyArray<Entry>) => {
  if (!isByPerson(haltOf(its))) {
    const [turn, again] = [entries.filter(({ event }) => event._tag === "prompt").length, againOf(its) ?? 0]
    const done = passesOf(entries).flatMap(({ of }) => of)
    return aboutsOf(entries).filter((about) => about.thread === to && about.turn === turn && about.at >= again && !done.some(({ turn, id }) => turn === about.turn && id === about.id))
  }
  const began = its.slice(0, its.findLastIndex(({ event }) => event._tag === "start") + 1).findLast(({ event }) => event._tag === "prompt")?.began ?? 0
  const reached = passesOf(entries).filter(({ thread, at, text }) => thread === to && readingOf(its, (message) => message.thread === from && message.at === at && message.text === text).at !== undefined)
  return aboutsOf(entries).filter(({ thread, at, turn, id }) => thread === to && at > began && !reached.some(({ of }) => of.some((message) => message.turn === turn && message.id === id)))
}
