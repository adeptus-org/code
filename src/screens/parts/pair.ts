import { Effect, Option, Schema } from "effect"
import { Page } from "@adeptus/core/web"
import { buttonLink } from "../../design"
import { SideTurn } from "../../model/turn"
import { pairHref } from "./links"
import { lastPair, readStored, saveStored } from "./storage"

const decodePair = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String])))

/** Remembers the last pair whose threads both exist. */
export const rememberPair = Page.ref<HTMLElement, { readonly id: string; readonly with: string | undefined; readonly pair: boolean }>()(
  (_, { id, with: side, pair }) => Effect.gen(function* () {
    if (pair) saveStored(lastPair, JSON.stringify([id, side]))
    // The page stays when the thread beside is closed, and so does its reader.
    if (side === undefined || side === id) yield* (yield* SideTurn).leave
  }),
)
const readPair = Page.ref<HTMLElement, { show: (href: string) => Effect.Effect<void> }>()((_, { show }) =>
  Option.match(Option.flatMap(readStored(lastPair), decodePair), {
    onNone: () => Effect.void,
    onSome: ([main, side]) => show(pairHref(main, side)),
  }),
)
export const ReopenPair = Page.component({ state: () => "" }, (_: {}, _services, ui) =>
  ui.state.value
    ? buttonLink(ui, { class: "reopen", href: ui.state.value, text: "Reopen last pair" })
    : ui.el("span", { hidden: true, ref: readPair({ show: ui.state.set }) }),
)
