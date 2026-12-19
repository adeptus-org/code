import { Effect, Schema } from "effect"
import { App, Page } from "@adeptus/core/web"

const trails = ["Calima", "Dapa", "Pance", "Farallones"]

// After a navigation the router focuses the element marked data-router-focus, so
// keyboard and screen reader users land on the new page instead of the body.
const focusHere = { tabindex: "-1", "data-router-focus": "" }

const trail = Page.define({
  path: "/trails/:name",
  params: { name: Schema.String },
  load: { success: Schema.String, run: ({ params }) => Effect.succeed("Notes for " + params.name) },
  ssr: true,
  head: (page) => ({ title: page.data }),
  view: (page, { el }) => el("article", {}, el("h1", focusHere, page.data), el("a", { href: "/" }, "All trails")),
})

const home = Page.define({
  path: "/",
  head: () => ({ title: "Trail notes" }),
  view: (page, { el }) =>
    el(
      "section",
      {},
      el("h1", focusHere, "Trail notes"),
      el("ul", {}, ...trails.map((name) => el("li", {}, el("a", { href: page.href(trail, { name }) }, name)))),
    ),
})

export const app = App.define({ pages: [home, trail] })
