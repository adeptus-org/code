import { lstatSync } from "node:fs"
import { basename, join } from "node:path"
import { defineConfig } from "vite-plus"
import { recommended } from "@adeptus/core/lint"
import { adeptus } from "@adeptus/core/vite"
import { strict } from "@effect/tsgo/oxlint-presets"

// `npm run link:adeptus` replaces @adeptus/* with links to ../adeptus. While they are linked,
// resolve their imports from the link, so the app keeps one copy of effect and @ui-sdk/core,
// and transform them for server rendering too, which would otherwise hand them to Node, which
// follows the link to ../adeptus/node_modules. Dependencies are re-bundled on every start so
// a rebuild in ../adeptus shows up after a restart.
const linked = lstatSync("node_modules/@adeptus/core").isSymbolicLink()

// A builder's worktree links to this checkout's node_modules, where Vite keeps its bundled
// dependencies. Each needs a folder of its own, or its dev server replaces files another one serves.
const borrowed = lstatSync("node_modules").isSymbolicLink()

export default defineConfig({
  ...(borrowed && { cacheDir: "node_modules/.vite-" + basename(import.meta.dirname) }),
  ...(linked && {
    resolve: { preserveSymlinks: true },
    ssr: { noExternal: [/^@adeptus\//] },
    optimizeDeps: { force: true },
  }),
  // The stable copy builds in here. Vite would reload the app, and end its turns, for each build's
  // tsconfig.json. Only this checkout's folder: a builder's worktree is inside one, and its own dev
  // server must see its edits.
  server: { watch: { ignored: [join(import.meta.dirname, ".adeptus-code") + "/**"] } },
  // The tests start real processes, which take seconds on a busy machine: one test runs git 59
  // times in a row, at about 4 s each when it was measured under load. Builders' worktrees in
  // .adeptus-code have their own copies of the tests, which are not this checkout's to run.
  test: { include: ["src/**/*.test.ts"], globalSetup: "./scripts/test-queue.mjs", testTimeout: 300_000 },
  // The practices of Effect as lint rules, for all of src, and those of Adeptus, for the app without its tests.
  // `npm run lint` checks them. It runs vp through effect-tsgo, whose Oxlint has Effect's rules. The modules of Effect
  // without a stable version that may be used are in tsconfig.json, where those rules look for them.
  lint: {
    jsPlugins: ["@adeptus/core/lint", "@adeptus/ui/lint"],
    // Effect's rules go by the types.
    options: { typeAware: true },
    // This mode would turn these on too. They were never on here, and what they find is taste.
    rules: {
      "typescript/await-thenable": "off",
      "typescript/no-array-delete": "off",
      "typescript/no-base-to-string": "off",
      "typescript/no-duplicate-type-constituents": "off",
      "typescript/no-floating-promises": "off",
      "typescript/no-for-in-array": "off",
      "typescript/no-implied-eval": "off",
      "typescript/no-meaningless-void-operator": "off",
      "typescript/no-misused-spread": "off",
      "typescript/no-redundant-type-constituents": "off",
      "typescript/no-unsafe-unary-minus": "off",
      "typescript/no-useless-default-assignment": "off",
      "typescript/require-array-sort-compare": "off",
      "typescript/restrict-template-expressions": "off",
      "typescript/unbound-method": "off",
    },
    overrides: [
      {
        // Every rule that Effect has on by default. The two that are off would come with the plugin, and Effect has
        // them off by default.
        files: ["src/**"],
        plugins: strict.plugins,
        rules: {
          ...strict.rules,
          "effecttsgo/any-unknown-in-error-context": "off",
          "effecttsgo/unsafe-effect-type-assertion": "off",
        },
      },
      {
        // What runs on the server has no promises or clocks of its own beside Effect's.
        files: ["src/server/**", "src/domain/**"],
        excludeFiles: ["src/**/*.test.ts", "src/**/*.fake.ts"],
        plugins: strict.plugins,
        rules: {
          "effecttsgo/async-function": "error",
          "effecttsgo/new-promise": "error",
          "effecttsgo/global-date": "error",
          "effecttsgo/global-date-in-effect": "error",
          "effecttsgo/effect-try-without-catch": "error",
          "effecttsgo/prefer-schema-tagged-error": "error",
        },
      },
      {
        files: ["src/**"],
        excludeFiles: ["src/**/*.test.ts"],
        rules: {
          ...recommended,
          "adeptus-dom/no-raw-control": "error",
          "adeptus-dom/no-imperative-dom": "error",
        },
      },
      {
        // These can't do without it yet, so here it only warns. Items 26 to 30 in docs/adeptus-feedback/README.md say
        // what Adeptus lacks for that. A file without a finding goes off this list, and no other comes on it.
        files: [
          "src/design/dialog/dialog.ts",
          "src/design/menu/menu.ts",
          "src/screens/dock/keys.ts",
          "src/screens/parts/guard.ts",
          "src/screens/place/back.ts",
          "src/screens/place/follow.ts",
          "src/screens/shell/shell.ts",
          "src/screens/thread/focus.ts",
          "src/screens/voice/voice.ts",
        ],
        rules: { "adeptus-dom/no-imperative-dom": "warn" },
      },
    ],
  },
  plugins: [
    adeptus({ devtools: true }),
  ],
})
