import { defineConfig } from "vite-plus"
import { adeptus } from "@adeptus/core/vite"

export default defineConfig({
  plugins: [
    adeptus({ devtools: true }),
  ],
})
