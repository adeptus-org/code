import { Context, Effect, Layer } from "effect"
import { Page } from "@adeptus/core/web"
import { type Held, held, iconLink, type IconWords, keepAt } from "../../design"
import type { Pane } from "../../model/turn"

/** What takes the focus from another part of the page, which can't reach it by itself. */
export type Landmark = "crew button" | "changes button" | "details button" | "thread menu" | `${Pane} title` | "part tab" | `tab ${Pane}` | `write ${Pane}` | `history ${Pane}` | `reply ${Pane}` | `answer ${Pane}` | "goals"

/** The landmarks on the page, by name. */
export class Landmarks extends Context.Service<Landmarks, Held>()("harness/Landmarks") {
  static readonly layer = Layer.sync(Landmarks, held)
}
/** Makes an element a landmark, where no component has the service. */
export const landmark = Page.ref<HTMLElement, { readonly name: Landmark }>()((element, { name }, _, signal) =>
  Effect.map(Landmarks, (landmarks) => { keepAt(landmarks.spot(name), element, signal) }))

/** Puts the focus into the text field at the bottom of a pane, once what is being drawn is on the page. */
export const writeIn = (pane: Pane) => Effect.flatMap(Landmarks, (landmarks) =>
  Effect.andThen(Effect.yieldNow, Effect.sync(() => landmarks.find(`write ${pane}`)?.focus())))

/** A link that goes away with what it closes or replaces, so it gives the focus to a button that stays. */
export const LinkAway = Page.component(
  { uses: { landmarks: Landmarks } },
  ({ to, title, ...link }: IconWords & { readonly href: string; readonly to: Landmark; readonly title?: string }, { landmarks }, ui) =>
    iconLink(ui, { ...link, attrs: { ...(title !== undefined && { title }), on: { click: () => Effect.sync(() => landmarks.find(to)?.focus()) } } }))
