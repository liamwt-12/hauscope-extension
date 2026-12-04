import { resolve } from "node:path";
import { defineConfig } from "wxt";
import { manifestConfig } from "./manifest.config";
import { BAR_ENABLED } from "./lib/flags";
import { atLeast, RELEASES } from "./lib/release";

/** Which release to build (lib/release.ts). Defaults to the newest. */
const RELEASE = process.env.HSC_RELEASE ?? RELEASES[RELEASES.length - 1];
if (!(RELEASES as readonly string[]).includes(RELEASE)) {
  throw new Error(`HSC_RELEASE must be one of ${RELEASES.join(", ")}; got ${RELEASE}`);
}

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  manifest: manifestConfig(RELEASE),
  srcDir: ".",
  // WXT_OUT_DIR lets the e2e run build a test copy without touching dist/.
  outDir: process.env.WXT_OUT_DIR ?? "dist",
  zip: { artifactTemplate: `hauscope-extension-${RELEASE}-chrome.zip` },
  vite: () => ({
    define: {
      __HSC_RELEASE__: JSON.stringify(RELEASE),
      __HSC_ACCOUNT__: JSON.stringify(atLeast(RELEASE, "0.5.0")),
      __HSC_ALAN_IN_PANEL__: JSON.stringify(atLeast(RELEASE, "0.6.0")),
    },
    resolve: {
      alias: {
        // The retired top bar is swapped for a no-op at build time when it is
        // off: a constant `if` can't drop react-dom's side-effectful imports.
        "hauscope-bar": resolve(__dirname, BAR_ENABLED ? "lib/bar/mount.ts" : "lib/bar/off.ts"),
      },
    },
  }),
});
