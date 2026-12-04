import type { UserManifest } from "wxt";
import { BAR_ENABLED } from "./lib/flags";
import { atLeast } from "./lib/release";

/**
 * MV3 manifest fragment merged into wxt.config.ts. The version is the release
 * being built (HSC_RELEASE, lib/release.ts); side_panel.default_path comes
 * from entrypoints/sidepanel.
 *
 * Permissions, and why each is the narrowest that works (BUILD-SPEC E1):
 *   storage   — the 24-hour answer cache (lib/cache.ts).
 *   sidePanel — the panel itself.
 *   identity  — sign-in (0.5.0 on), via chrome.identity.launchWebAuthFlow.
 *     Not requested by 0.4.0, which has no sign-in: a permission a build
 *     doesn't use is one the store review rightly questions.
 *
 * host_permissions:
 *   rightmove.co.uk — the content script reads the listing on screen, and the
 *     service worker may see a Rightmove tab's URL to enable the panel there
 *     and nowhere else. No `tabs`, no `<all_urls>`: other sites' URLs are
 *     never visible to us.
 *   hauscope.com — the service worker and panel fetch our API. Declaring it
 *     makes those fetches privileged, so the server needs no CORS headers.
 *
 * No popup: the action opens the panel on a listing, and the welcome page
 * anywhere else (entrypoints/background.ts).
 *
 * web_accessible_resources is empty unless the retired top bar is built back
 * in: with BAR_ENABLED off nothing of ours loads into Rightmove's page, fonts
 * included.
 */
export const manifestConfig = (release: string): UserManifest => ({
  version: release,
  name: "Hauscope",
  description:
    "Open any Rightmove listing and see what the real sales nearby say it's worth, in a panel beside the page.",
  permissions: atLeast(release, "0.5.0")
    ? ["storage", "sidePanel", "identity"]
    : ["storage", "sidePanel"],
  host_permissions: ["*://*.rightmove.co.uk/*", "https://hauscope.com/*"],
  ...(BAR_ENABLED
    ? {
        web_accessible_resources: [
          { resources: ["fonts/*.woff2"], matches: ["*://*.rightmove.co.uk/*"] },
        ],
      }
    : {}),
  action: {
    default_title: "Hauscope",
  },
  icons: {
    16: "icons/icon-16.png",
    32: "icons/icon-32.png",
    48: "icons/icon-48.png",
    128: "icons/icon-128.png",
  },
});
