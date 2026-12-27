import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { vi } from "vitest"
import { acting } from "../../testing/drawn.fake"
import { Press } from "../button/button"
import { actions, choiceGroup, choices } from "./menu"

/** A form with a choice in a menu, "effort", and one in the page, "may". `did` tells what came of them since it was asked last. */
const form = Effect.gen(function* () {
  const chosen = { effort: "high", may: "read" }
  let did: Array<string> = []
  const does = (what: string) => Effect.sync(() => { did.push(what) })
  const page = yield* acting((ui) => {
    const group = (id: "effort" | "may", ...values: ReadonlyArray<string>) => choiceGroup(ui, {
      id, name: id, label: id, chosen: chosen[id], onChoose: (value) => Effect.andThen(does("chose " + value), Effect.sync(() => { chosen[id] = value })),
    }, ({ choice }) => values.map((value) => choice({ value, label: value })))
    return ui.el("form", {}, choices(ui, { id: "menu", look: "flat", text: ["Effort"], onClosed: does("closed") }, group("effort", "low", "high")), group("may", "read", "change"))
  })
  for (const id of ["menu-trigger", "effort-low", "may-read"]) yield* page.mount(id)
  return {
    ...page,
    open: () => page.at("menu-trigger")?.["aria-expanded"] === "true",
    did: () => did.splice(0),
    /** Presses an element with the pointer. A browser tells a click that a key made by its `detail`, which is 0. */
    press: (id: string) => page.send(id, "click", { detail: 1 }),
  }
})

it.effect("closes after a choice made with the pointer, and not while a key goes through the choices", () => Effect.gen(function* () {
  const { at, did, open, press, send } = yield* form
  expect(open()).toBe(false)
  yield* press("menu-trigger")
  expect(open()).toBe(true)
  expect(at("menu")).toMatchObject({ "data-open": "" })
  expect(at("menu-content")).not.toHaveProperty("hidden")
  yield* send("effort-low", "click", { detail: 0 })
  expect([open(), did(), at("effort-low")!["aria-checked"], at("effort-high")!["aria-checked"]]).toEqual([true, ["chose low"], "true", "false"])
  // Also on the one that is chosen already.
  yield* press("effort-low")
  expect([open(), did()]).toEqual([false, ["closed"]])
  expect(at("menu")).not.toHaveProperty("data-open")
  expect(at("menu-content")).toHaveProperty("hidden")
}))

it.effect("closes at Enter without sending its form, which a choice in the page does", () => Effect.gen(function* () {
  const { did, open, press, send } = yield* form
  /** Whether Enter on a choice goes on to send the form. Its control asks for that whether the key is only held. */
  const sends = (id: string) => Effect.gen(function* () {
    const held = vi.fn(() => false)
    yield* send(id, "keydown", { key: "Enter", get repeat() { return held() } })
    return held.mock.calls.length > 0
  })
  yield* press("menu-trigger")
  expect(yield* sends("effort-low")).toBe(false)
  expect([open(), did()]).toEqual([false, ["closed"]])
  expect(yield* sends("may-read")).toBe(true)
}))

it.effect("keeps Escape on its button to itself, and only while it is open", () => Effect.gen(function* () {
  const { did, open, press, send } = yield* form
  // The page's own Escape, which stops a turn, goes by whether this was prevented.
  const escape = send("menu-trigger", "keydown", { key: "Escape" })
  expect([yield* escape, open(), did()]).toEqual([false, false, []])
  yield* press("menu-trigger")
  expect([yield* escape, open(), did()]).toEqual([true, false, ["closed"]])
  expect(yield* escape).toBe(false)
}))

it.effect("closes a menu of links and buttons at a click on one, however it was made, and at no key", () => Effect.gen(function* () {
  const page = yield* acting((ui) => actions(ui, { id: "more", label: "More", icon: "kebab" }, ui.el("a", { key: "rename", href: "/rename" }, "Rename"), Press(ui, { id: "close", content: ["Close"] })))
  yield* page.mount("more-trigger")
  const open = () => page.at("more-trigger")?.["aria-expanded"] === "true"
  for (const item of ["rename", "close"]) for (const detail of [0, 1]) {
    yield* page.send("more-trigger", "click", { detail: 1 })
    // The browser makes a click of it, unless something prevents that.
    expect([yield* page.send(item, "keydown", { key: "Enter" }), open()], item).toEqual([false, true])
    expect([yield* page.send(item, "click", { detail }), open()], item).toEqual([false, false])
  }
}))
