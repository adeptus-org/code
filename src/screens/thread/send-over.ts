import { Match } from "effect"
import { Page, RouterStatus } from "@adeptus/core/web"
import { Button, notice } from "../../design"
import type { Pane, ReadThread } from "../../model/turn"
import { type Intent, sendBack, sendBeside } from "../parts/actions"
import { panes } from "./panes"

interface SendProps {
  readonly from: string
  readonly to: string
  readonly intent: Intent<"sendBeside" | "sendBack">
  readonly log: ReadThread["log"]
  readonly otherLog: ReadThread["log"]
}
/** Under a pane's finished reply: sends it to the thread in the other pane. */
const sendOver = (pane: Pane) =>
  Page.component(
    {
      uses: { ...panes, status: RouterStatus },
      follows: (services, { log, otherLog }: SendProps) => {
        const { reply, status } = services[pane].of(log)
        return {
          reply,
          state: status,
          sent: services.status.form(pane === "main" ? sendBeside : sendBack),
          other: services[pane === "main" ? "side" : "main"].of(otherLog).status,
        }
      },
    },
    (
      props: SendProps,
      _services,
      ui,
      { reply, state, sent, other },
    ) => {
      // "Already running" stops being true once the other thread's turn ends, so it goes then.
      const busy = other._tag === "Connecting" || other._tag === "Running"
      const said = Match.value(sent).pipe(
        Match.when({ _tag: "Refused", error: (error: string) => !busy && error.startsWith("This thread is already running") }, () => ""),
        Match.tag("Refused", ({ error }) => "Not sent: " + error),
        Match.tag("Failed", ({ message }) => "Not sent: " + message),
        Match.orElse(() => ""),
      )
      const pending = sent._tag === "Pending"
      return ui.el(
        "form",
        { method: "post", class: "send-over" },
        ...(state._tag === "Done" && reply.join("").trim() !== ""
          ? [
              ui.el("input", { type: "hidden", name: "from", value: props.from }),
              ui.el("input", { type: "hidden", name: "to", value: props.to }),
              Button(ui, { id: pane + "-send-over", submit: true, text: pending ? "Sending…" : "Send this reply to the thread beside", busy: pending, attrs: props.intent }),
            ]
          : []),
        notice(ui, said),
      )
    },
  )

export const SendBeside = sendOver("main")
export const SendBack = sendOver("side")
