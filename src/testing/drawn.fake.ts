import { Effect, Exit, Layer, Option, Result, Scope } from "effect"
import { ViewRenderer } from "@adeptus/core/renderer"
import { describe, renderer, type Description, type TemplateRoot } from "@adeptus/core/renderer/template"
import { Testing } from "@adeptus/core/testing"
import { App, Page } from "@adeptus/core/web"
import { vi } from "vitest"

// What a view draws, described as the browser describes it before it touches the document. It knows nothing about the app,
// whose pages are in page.fake.ts.
export type Drawn = Extract<Description, { readonly _tag: "Element" }>
type Before = NonNullable<Parameters<typeof describe>[2]>
type View = () => TemplateRoot<unknown, unknown>

const childrenOf = (node: Drawn) => node.children.filter((child) => child._tag === "Element")
/** What was drawn before, which keeps the state of its components. */
const before = (node: Drawn): Before => ({
  node,
  child: (position) => childrenOf(node).filter((child) => child.identity?.position === position).map(before)[0],
})
/** An element and those around it, from the inside out. */
const pathTo = (node: Drawn, wanted: (node: Drawn) => boolean): ReadonlyArray<Drawn> => {
  if (wanted(node)) return [node]
  for (const child of childrenOf(node)) {
    const path = pathTo(child, wanted)
    if (path.length > 0) return [...path, node]
  }
  return []
}
export const find = (node: Drawn, wanted: (node: Drawn) => boolean): Drawn | undefined => pathTo(node, wanted)[0]

/** The time that an element is on the page: its `signal`, which aborts once it has `left`. */
export const mounting = Effect.gen(function* () {
  const scope = yield* Scope.make()
  const signal = yield* Effect.provideService(Effect.abortSignal, Scope.Scope, scope)
  return { signal, left: Scope.close(scope, Exit.void) }
})

/** A server's renderer that also adds each view it draws to `views`. */
export const keeping = (views: Array<View>) => Layer.succeed(ViewRenderer, {
  ...renderer,
  render: (view, input, target) => {
    if (view._tag === "DescribedView") views.push(() => view.describe(input) as TemplateRoot<unknown, unknown>)
    return renderer.render(view, input, target)
  },
})
/** Draws a view over what was there. */
export const drawn = (view: View, last?: Drawn) =>
  Result.getOrThrow(describe(view(), { render: Option.none(), prefix: "", cache: Option.none() }, last && before(last))).node

/** What a handler asks of an element. */
class Element extends EventTarget {
  readonly isConnected = true
  readonly ownerDocument = { nodeType: 9 }
  readonly #path: () => ReadonlyArray<Drawn>
  constructor(path: () => ReadonlyArray<Drawn>) { super(); this.#path = path }
  get localName() { return this.#path()[0]!.tag }
  get tagName() { return this.localName.toUpperCase() }
  hasAttribute(name: string) { return this.getAttribute(name) !== null }
  getAttribute(name: string) { return this.#path()[0]!.attributes[name] ?? null }
  /** Knows classes and the values of attributes, such as `.menu` and `[role='radio']`. */
  closest(selector: string) {
    return this.#path().find(({ attributes }) => selector.split(/(?=[.[])/).every((part) =>
      attributes.class?.split(" ").includes(part.slice(1)) || Object.entries(attributes).some(([name, value]) => part === `[${name}='${value}']`))) ?? null
  }
}
class KeyboardEvent extends Event {}

/** Draws `view` on a page of its own, on which presses and keys reach an element and then those around it, as in the
 * browser. It is drawn again after each. An element is known by its `id`, and one without by its key. */
export const acting = (view: (ui: Page.TemplateUI) => TemplateRoot<unknown, unknown>, provides: Layer.Layer<never> = Layer.empty) => Effect.gen(function* () {
  yield* Effect.acquireRelease(Effect.sync(() => vi.stubGlobal("Element", Element).stubGlobal("KeyboardEvent", KeyboardEvent)), () => Effect.sync(() => vi.unstubAllGlobals()))
  const views: Array<View> = []
  const page = Page.define({ path: "/", provides, view: (_, ui) => ui.el("main", {}, view(ui) as TemplateRoot) })
  const server = yield* Testing.server(App.define({ pages: [page] }), { services: keeping(views) })
  yield* Effect.flatMap(server.fetch("/"), (response) => Effect.promise(() => response.text()))
  let now = drawn(views[0]!)

  const pathOf = (id: string) => pathTo(now, ({ attributes }) => (attributes.id ?? attributes["data-router-key"]) === id)
  const held = new Map<string, Element>()
  const { signal, left } = yield* mounting
  yield* Effect.addFinalizer(() => left)
  /** Gives the controls what they were drawn with, as the browser does after each drawing. */
  const commit = () => held.forEach((element, id) => Option.map(pathOf(id)[0]?.ref ?? Option.none(), (ref) => ref.commit?.(element as never)))
  const draw = Effect.gen(function* () {
    // An event can start something, and so can the drawing after it, such as what a menu does once it has closed.
    for (const _ of ["the event", "the drawing"]) {
      yield* Effect.promise(() => new Promise((done) => setTimeout(done)))
      now = drawn(views[0]!, now)
      commit()
    }
  })
  return {
    /** The attributes of an element, as it is drawn now. */
    at: (id: string) => pathOf(id)[0]?.attributes,
    /** Mounts an element, with a stand-in that also `has` this. A control does something only once one of its parts is. */
    mount: (id: string, has: object = {}) => Effect.gen(function* () {
      const element = Object.assign(new Element(() => pathOf(id)), has)
      held.set(id, element)
      const ref = Option.getOrThrow(pathOf(id)[0]!.ref)
      ref.commit?.(element as never)
      yield* Effect.forkScoped(ref.run(element as never, {} as never, signal) as Effect.Effect<unknown>, { startImmediately: true })
    }),
    /** Sends an event to an element, and answers whether something prevented what the browser would do. */
    send: (id: string, type: string, about: object = {}) => Effect.gen(function* () {
      const event = Object.defineProperties("key" in about ? new KeyboardEvent(type, { cancelable: true }) : new Event(type, { cancelable: true }), Object.getOwnPropertyDescriptors(about))
      const target = held.get(id) ?? new Element(() => pathOf(id))
      const path = pathOf(id)
      for (const [index, { on }] of path.entries()) {
        Object.defineProperties(event, { target: { value: target, configurable: true }, currentTarget: { value: index === 0 ? target : new Element(() => path.slice(index)), configurable: true } })
        const does = (on as Record<string, ((event: Event) => unknown) | undefined>)[type]?.(event)
        if (Effect.isEffect(does)) yield* Effect.forkScoped(does as Effect.Effect<unknown>, { startImmediately: true })
      }
      yield* draw
      return event.defaultPrevented
    }),
  }
})
