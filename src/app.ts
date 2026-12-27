import { App } from "@adeptus/core/web"
import { callTextsEndpoint, Held, logEndpoint } from "./model/turn"
import { actionsEndpoint, mergedEndpoint, plansEndpoint, threadEndpoint, workspaceEndpoint } from "./model/threads"
import { shell } from "./screens/shell/shell"

/** The reads the browser fetches from the server; the generated entries wire them. */
export const queries = [workspaceEndpoint, threadEndpoint, plansEndpoint, actionsEndpoint, mergedEndpoint, logEndpoint, callTextsEndpoint] as const

/** What the whole app shares in the browser, whichever page is open. The server has its own in src/app.server.ts. */
export const client = { provide: Held.layer }

export const app = App.define({ pages: [shell] })
