import { Context, Effect, Layer, Stream, SubscriptionRef } from "effect"
import { Page } from "@adeptus/core/web"

/** The room the window has. A phone shows one thing at a time, and only a wide window has room for a
 * panel beside the page. The server can't know, and a page without JavaScript never does, so there
 * the panel stays and nothing covers it. */
export class Room extends Context.Service<Room, SubscriptionRef.SubscriptionRef<"phone" | "narrow" | "wide" | undefined>>()("harness/Room") {
  static readonly layer = Layer.effect(Room, SubscriptionRef.make<"phone" | "narrow" | "wide" | undefined>(undefined))
}
export const followRoom = Page.ref<HTMLElement>()(() => Effect.flatMap(Room, (room) => {
  const phone = matchMedia("(max-width: 760px)")
  const narrow = matchMedia("(max-width: 1180px)")
  const read = () => (phone.matches ? "phone" as const : narrow.matches ? "narrow" as const : "wide" as const)
  return Stream.merge(Stream.fromEventListener(phone, "change"), Stream.fromEventListener(narrow, "change")).pipe(
    Stream.map(read),
    Stream.prepend([read()]),
    Stream.runForEach((now) => SubscriptionRef.set(room, now)),
  )
}))
