import { App } from "@adeptus/core/web"
import { callTextsEndpoint, logEndpoint } from "./model/turn"
import { actionsEndpoint, mergedEndpoint, plansEndpoint, threadEndpoint, workspaceEndpoint } from "./model/threads"
import { shell } from "./screens/shell/shell"

/** The reads the browser fetches from the server; the generated entries wire them. */
export const queries = [workspaceEndpoint, threadEndpoint, plansEndpoint, actionsEndpoint, mergedEndpoint, logEndpoint, callTextsEndpoint] as const

export const app = App.define({ pages: [shell] })
