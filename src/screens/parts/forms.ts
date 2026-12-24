import { Match } from "effect"
import { Page } from "@adeptus/core/web"

/** What a form of the dock was refused, when it was this thread's. */
export const refusalOf = (run: { readonly _tag: string }): string =>
  Match.value(run as { readonly _tag: string; readonly error?: unknown; readonly message?: string; readonly issues?: ReadonlyArray<{ readonly message: string }> }).pipe(
    Match.when({ _tag: "Refused" }, ({ error }) => String(error)),
    Match.when({ _tag: "Failed" }, ({ message = "" }) => message),
    Match.when({ _tag: "Invalid" }, ({ issues = [] }) => issues.map(({ message }) => message).join(" ")),
    Match.orElse(() => ""),
  )

/** Each of the side pane's forms names its thread, since the page's own is the other one. */
export const threadField = (ui: Page.TemplateUI, id: string) => ui.el("input", { type: "hidden", name: "thread", value: id })
