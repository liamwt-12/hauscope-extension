/** Which release this build is. One codebase builds every version:
 *
 *    HSC_RELEASE=0.4.0  the side panel (shipped from tag v0.4.0)
 *    HSC_RELEASE=0.5.0  + sign-in, save, compare
 *    HSC_RELEASE=0.6.0  + Alan answering inside the panel
 *
 *  wxt.config.ts turns it into a compile-time constant, so a release's
 *  switched-off features are dropped from its bundle, not shipped dormant.
 *  The server side of each is docs/SERVER-CONTRACT.md. */

export const RELEASES = ["0.4.0", "0.5.0", "0.6.0"] as const;
export type Release = (typeof RELEASES)[number];

export function atLeast(release: string, min: Release): boolean {
  const a = release.split(".").map(Number);
  const b = min.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return true;
}

declare const __HSC_RELEASE__: string;
declare const __HSC_ACCOUNT__: boolean;
declare const __HSC_ALAN_IN_PANEL__: boolean;

/** Set by wxt.config.ts `define`. The typeof guard is for wxt.config.ts
 *  itself, which imports this file in Node, where no define applies. */
export const RELEASE: string =
  typeof __HSC_RELEASE__ !== "undefined" ? __HSC_RELEASE__ : RELEASES[RELEASES.length - 1];

// The switches below are literal booleans in the bundle (wxt.config.ts
// `define`), not calls to atLeast(): only a literal lets the bundler drop the
// code behind a false one, so 0.4.0 carries no sign-in code at all.

/** Sign-in, one-tap save, saved homes, compare (contract §2–§7). */
export const ACCOUNT: boolean =
  typeof __HSC_ACCOUNT__ !== "undefined" ? __HSC_ACCOUNT__ : atLeast(RELEASE, "0.5.0");

/** Alan answers inside the panel (contract §8). */
export const ALAN_IN_PANEL: boolean =
  typeof __HSC_ALAN_IN_PANEL__ !== "undefined" ? __HSC_ALAN_IN_PANEL__ : atLeast(RELEASE, "0.6.0");
