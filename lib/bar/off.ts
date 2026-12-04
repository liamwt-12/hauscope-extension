import type { ContentScriptContext } from "wxt/client";

/** Stand-in for ./mount.ts while BAR_ENABLED is false (wxt.config.ts aliases
 *  "hauscope-bar" here), so the retired bar, React and its stylesheet are not
 *  even bundled into the Rightmove content script. */
export function startBar(_ctx: ContentScriptContext): void {}
