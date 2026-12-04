import { resolve } from "node:path";
import { defineConfig } from "wxt";
import { manifestConfig } from "./manifest.config";
import { BAR_ENABLED } from "./lib/flags";

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  manifest: manifestConfig,
  srcDir: ".",
  // WXT_OUT_DIR lets the e2e run build a test copy without touching dist/.
  outDir: process.env.WXT_OUT_DIR ?? "dist",
  vite: () => ({
    resolve: {
      alias: {
        // The retired top bar is swapped for a no-op at build time when it is
        // off: a constant `if` can't drop react-dom's side-effectful imports.
        "hauscope-bar": resolve(__dirname, BAR_ENABLED ? "lib/bar/mount.ts" : "lib/bar/off.ts"),
      },
    },
  }),
});
