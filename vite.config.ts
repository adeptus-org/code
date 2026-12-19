import { lstatSync } from "node:fs"
import { defineConfig } from "vite-plus"
import { adeptus } from "@adeptus/core/vite"

// `npm run link:adeptus` replaces @adeptus/* with links to ../adeptus. While they are linked,
// resolve their imports from the link, so the app keeps one copy of effect and @ui-sdk/core,
// and transform them for server rendering too, which would otherwise hand them to Node, which
// follows the link to ../adeptus/node_modules. Dependencies are re-bundled on every start so
// a rebuild in ../adeptus shows up after a restart.
const linked = lstatSync("node_modules/@adeptus/core").isSymbolicLink()

export default defineConfig({
  ...(linked && {
    resolve: { preserveSymlinks: true },
    ssr: { noExternal: [/^@adeptus\//] },
    optimizeDeps: { force: true },
  }),
  plugins: [
    // ADEPTUS-WORKAROUND: DevTools calls crypto.randomUUID in the browser, which only exists in
    // secure contexts, so over http to a LAN address the app fails to mount. Off when HARNESS_HOSTS
    // opens the app to other devices.
    adeptus({ devtools: !process.env.HARNESS_HOSTS }),
  ],
})
