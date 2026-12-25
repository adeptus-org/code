import { Option } from "effect"
import { Mime } from "effect/http"
import { readFile } from "node:fs/promises"
import { basename, join } from "node:path"
import { Duplex } from "node:stream"
import { constants, createGzip } from "node:zlib"

// Adeptus's own server leaves compression to a proxy, and the stable copy has none.

/** The parts of a built server entry that answer requests. */
interface Entry {
  readonly apiPrefixes?: ReadonlyArray<string>
  readonly render: (request: Request, template: string) => Response | Promise<Response>
  readonly handleRequest?: (request: Request, template: () => Promise<string>) => Response | undefined | Promise<Response | undefined>
}

const text = /^(text\/(?!event-stream)|application\/(json|javascript))/

/** `response` with its text compressed, if the browser takes that. An event stream stays as it is, and each part of
 * a page that is sent in parts still leaves at once. */
const packed = (request: Request, response: Response) => {
  if (response.body === null || response.headers.has("content-encoding") || !text.test(response.headers.get("content-type") ?? "")) return response
  const headers = new Headers(response.headers)
  headers.append("vary", "accept-encoding")
  if (!/\bgzip\b/.test(request.headers.get("accept-encoding") ?? "")) return new Response(response.body, { status: response.status, headers })
  headers.set("content-encoding", "gzip")
  headers.delete("content-length")
  const gzip = Duplex.toWeb(createGzip({ level: 4, flush: constants.Z_SYNC_FLUSH })) as ReadableWritablePair<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>
  return new Response(response.body.pipeThrough(gzip), { status: response.status, headers })
}

/** `entry` with compressed answers, also for the build's files in `clientDir`, which it answers for itself then. */
export const compressed = (entry: Entry, clientDir: string): Entry => ({
  ...entry,
  // The server looks for a file before it asks the entry, except under these.
  apiPrefixes: [...entry.apiPrefixes ?? [], "/assets"],
  render: async (request, template) => packed(request, await entry.render(request, template)),
  handleRequest: async (request, template) => {
    const { pathname } = new URL(request.url)
    if (pathname.startsWith("/assets/")) {
      const type = Option.getOrElse(Mime.getType(pathname), () => "application/octet-stream")
      const file = await readFile(join(clientDir, "assets", basename(pathname))).catch(() => undefined)
      // The name of such a file changes with its content.
      return file === undefined ? undefined : packed(request, new Response(file, { headers: { "content-type": type, "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff" } }))
    }
    const response = await entry.handleRequest?.(request, template)
    return response && packed(request, response)
  },
})
