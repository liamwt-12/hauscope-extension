import { defineContentScript } from "wxt/sandbox";
import {
  extractRightmoveListing,
  getRightmoveListingId,
} from "../lib/extractors/rightmove";
import { BAR_ENABLED } from "../lib/flags";
import { startBar } from "hauscope-bar";
import type { ExtractReply, ListingChangedMessage } from "../lib/types";

/** Rightmove content script: it reads, and with BAR_ENABLED off it does
 *  nothing else. It never adds a node, a style or a font to Rightmove's
 *  page (BUILD-SPEC E10 rule 4, Rightmove terms 8.3).
 *
 *  Two jobs:
 *    1. Answer EXTRACT from the service worker with the listing on screen,
 *       via the same extractor 0.3.0 used. It reads only when asked, and
 *       it is only asked when the person has the panel open.
 *    2. Notice Rightmove's in-page navigation to another listing and say
 *       so (LISTING_CHANGED), so an open panel refreshes. That sends the
 *       listing id only, no page content.
 *
 *  Watching for URL changes with a MutationObserver reads the DOM and never
 *  writes it. */
export default defineContentScript({
  matches: ["*://*.rightmove.co.uk/*"],
  runAt: "document_idle",
  cssInjectionMode: "manual",

  main(ctx) {
    if (BAR_ENABLED) {
      startBar(ctx);
    }

    const onMessage = (
      raw: unknown,
      _sender: chrome.runtime.MessageSender,
      sendResponse: (reply: ExtractReply) => void,
    ) => {
      if ((raw as { type?: string } | undefined)?.type !== "EXTRACT") return false;
      let listing: ExtractReply["listing"] = null;
      try {
        listing = extractRightmoveListing();
      } catch {
        listing = null;
      }
      sendResponse({ listing });
      return false;
    };
    chrome.runtime.onMessage.addListener(onMessage);

    let lastListingId = getRightmoveListingId(location.href);
    let lastUrl = location.href;
    const check = () => {
      if (location.href === lastUrl) return;
      lastUrl = location.href;
      const id = getRightmoveListingId(location.href);
      if (id === lastListingId) return;
      lastListingId = id;
      const msg: ListingChangedMessage = { type: "LISTING_CHANGED", listingId: id };
      // No receiver (no panel open, worker asleep) is normal: swallow it.
      chrome.runtime.sendMessage(msg).catch(() => {});
    };
    const observer = new MutationObserver(check);
    observer.observe(document, { subtree: true, childList: true });
    window.addEventListener("popstate", check);

    ctx.onInvalidated(() => {
      observer.disconnect();
      window.removeEventListener("popstate", check);
      chrome.runtime.onMessage.removeListener(onMessage);
    });
  },
});
