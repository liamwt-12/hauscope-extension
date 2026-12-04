import { defineBackground } from "wxt/sandbox";
import {
  analyseListing,
  AnalyseApiError,
  AnalyseConfigError,
  postShown,
} from "../lib/api";
import { cacheGet, cacheSet } from "../lib/cache";
import { getRightmoveListingId } from "../lib/extractors/rightmove";
import { TOOLBAR_DOT } from "../lib/flags";
import { ACCOUNT } from "../lib/release";
import { recordChecked } from "../lib/account";
import { flushPendingSaves, handleAccountMessage } from "../lib/account-handlers";
import type {
  AccountMessage,
  AnalyseErrorKind,
  AnalyseMessage,
  AnalyseRequest,
  AnalyseResponse,
  ExtractMessage,
  ExtractReply,
  PanelState,
  PanelStateMessage,
  ShownMessage,
} from "../lib/types";

/** Background service worker.
 *
 *  1. Enables the side panel on Rightmove listing tabs, and only there
 *     (BUILD-SPEC E2). Everywhere else it is disabled, so it closes itself on
 *     search pages and never appears on other sites.
 *  2. Routes the toolbar icon: on a listing it opens the panel; anywhere else
 *     it opens the welcome page.
 *  3. Answers PANEL_STATE: asks the tab's content script for the listing on
 *     screen, then the 24h cache, else POST /api/extension/analyse. Exactly
 *     one listing, the one on screen, and only because the person opened the
 *     panel or moved to another listing with it open (E10 rule 6).
 *
 *  Why fetch lives here: hauscope.com is in host_permissions, so a service
 *  worker fetch is privileged and needs no CORS on our API. */

const PANEL_PATH = "sidepanel.html";
const WELCOME_PATH = "welcome.html";

function isListingUrl(url: string | undefined): boolean {
  return !!url && /^https?:\/\/([a-z0-9-]+\.)*rightmove\.co\.uk\//i.test(url) &&
    getRightmoveListingId(url) !== null;
}

export default defineBackground(() => {
  // The action never auto-opens the panel: onClicked decides, so a click on
  // a non-listing tab can open the welcome page instead of doing nothing.
  // (With openPanelOnActionClick on, Chrome swallows the click on tabs where
  // the panel is disabled.)
  void chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: false })
    .catch(() => {});

  chrome.runtime.onInstalled.addListener((details) => {
    void initialiseTabs();
    if (details.reason === "install") {
      void chrome.tabs.create({ url: chrome.runtime.getURL(WELCOME_PATH) });
    }
  });
  chrome.runtime.onStartup.addListener(() => void initialiseTabs());

  // URL changes, including Rightmove's in-page (pushState) navigation, which
  // Chrome reports here too. tab.url is only visible to us for Rightmove
  // tabs (host permission); for every other site it is undefined and the
  // panel is simply disabled.
  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.url !== undefined || changeInfo.status === "loading") {
      void syncTab(tabId, tab.url);
    }
  });

  chrome.action.onClicked.addListener((tab) => {
    if (tab.id !== undefined && isListingUrl(tab.url)) {
      // Called synchronously inside the click so the user gesture holds.
      // setOptions first (queued in order) in case onUpdated hasn't run yet.
      void chrome.sidePanel.setOptions({
        tabId: tab.id,
        path: panelPath(tab.id),
        enabled: true,
      });
      void chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
      return;
    }
    void chrome.tabs.create({ url: chrome.runtime.getURL(WELCOME_PATH) });
  });

  chrome.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
    const message = raw as { type?: string } | undefined;
    switch (message?.type) {
      case "PANEL_STATE":
        void panelState((message as PanelStateMessage).tabId).then(sendResponse);
        return true;
      case "SHOWN":
        void postShown((message as ShownMessage).token);
        return false;
      case "LISTING_CHANGED":
        // The panel listens for this itself; here it only keeps the panel's
        // enablement and the dot in step when onUpdated is late.
        if (sender.tab?.id !== undefined) void syncTab(sender.tab.id, sender.tab.url);
        return false;
      case "ANALYSE":
        // The retired top bar (BAR_ENABLED) asks directly.
        void analyse((message as AnalyseMessage).payload).then(sendResponse);
        return true;
      default:
        if (ACCOUNT && ACCOUNT_TYPES.has(message?.type ?? "")) {
          void handleAccountMessage(message as AccountMessage).then(sendResponse);
          return true;
        }
        return false;
    }
  });
});

const ACCOUNT_TYPES = new Set([
  "AUTH_STATE",
  "SIGN_IN",
  "SIGN_OUT",
  "SAVE",
  "SAVED_STATE",
  "COMPARE_CANDIDATES",
  "COMPARE",
  "ALAN_ASK",
]);

/** The path carries the tab id so a panel always knows whose listing it is
 *  showing, without needing the `tabs` permission to ask. */
function panelPath(tabId: number): string {
  return `${PANEL_PATH}?tabId=${tabId}`;
}

async function initialiseTabs(): Promise<void> {
  // Off by default: the manifest's side_panel entry would otherwise offer the
  // panel on every tab of every site.
  await chrome.sidePanel.setOptions({ enabled: false }).catch(() => {});
  // Rightmove tabs already open when we're installed or Chrome restarts.
  // Matching by URL needs only the host permission.
  const tabs = await chrome.tabs
    .query({ url: "*://*.rightmove.co.uk/properties/*" })
    .catch(() => [] as chrome.tabs.Tab[]);
  for (const t of tabs) if (t.id !== undefined) await syncTab(t.id, t.url);
}

async function syncTab(tabId: number, url: string | undefined): Promise<void> {
  const listing = isListingUrl(url);
  await chrome.sidePanel
    .setOptions(
      listing
        ? { tabId, path: panelPath(tabId), enabled: true }
        : { tabId, enabled: false },
    )
    .catch(() => {});
  if (TOOLBAR_DOT) {
    if (listing) {
      await chrome.action
        .setBadgeBackgroundColor({ tabId, color: "#b6e3c6" })
        .catch(() => {});
      await chrome.action.setBadgeText({ tabId, text: " " }).catch(() => {});
    } else {
      await chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
    }
  }
}

// ─── PANEL_STATE ──────────────────────────────────────────────────────

async function panelState(tabId: number): Promise<PanelState> {
  let reply: ExtractReply | undefined;
  try {
    const msg: ExtractMessage = { type: "EXTRACT" };
    reply = (await chrome.tabs.sendMessage(tabId, msg)) as ExtractReply | undefined;
  } catch {
    // Nothing listening: the tab was open before Hauscope was installed or
    // updated, so it has no content script until it is reloaded. We have no
    // `scripting` permission to inject one, by design.
    return {
      listing: null,
      result: { ok: false, kind: "extract_failed", error: "no_receiver" },
    };
  }
  const extracted = reply?.listing ?? null;
  if (!extracted) {
    return {
      listing: null,
      result: { ok: false, kind: "extract_failed", error: "extractor returned null" },
    };
  }
  const listing = {
    listingId: extracted.listingId,
    url: extracted.url,
    address: extracted.address,
    price: extracted.price,
  };
  const result = await analyse(extracted);
  if (ACCOUNT) {
    // Saves made offline go now that a panel is open (E5: no timers).
    void flushPendingSaves();
    // Kept locally for "Compare these homes" (E6): only homes the person
    // opened the panel on, and only with a report we can look up.
    if (result.ok === true && result.data.reportId) {
      await recordChecked({
        listingId: extracted.listingId,
        reportId: result.data.reportId,
        listingUrl: extracted.url,
        address: extracted.address,
      }).catch(() => {});
    }
  }
  return { listing, result };
}

/** One request per listing at a time: a panel reopened, or a second panel in
 *  another window, while the first analyse is still running shares it. */
const inFlight = new Map<string, Promise<AnalyseResponse>>();

function analyse(payload: AnalyseRequest): Promise<AnalyseResponse> {
  const existing = inFlight.get(payload.listingId);
  if (existing) return existing;
  const p = runAnalyse(payload).finally(() => inFlight.delete(payload.listingId));
  inFlight.set(payload.listingId, p);
  return p;
}

async function runAnalyse(payload: AnalyseRequest): Promise<AnalyseResponse> {
  const cached = await cacheGet(payload.listingId).catch(() => null);
  if (cached) return { ok: true, data: cached };
  try {
    const data = await analyseListing(payload);
    await cacheSet(payload.listingId, data).catch(() => {});
    return { ok: true, data };
  } catch (err) {
    if (err instanceof AnalyseApiError && err.declined) {
      return { ok: "declined", declined: err.declined };
    }
    return { ok: false, ...classify(err) };
  }
}

/** Turn a thrown error into the kind the panel branches on. One place knows
 *  what an HTTP status means; the panel decides only what to say. */
function classify(err: unknown): { kind: AnalyseErrorKind; error: string } {
  const error = err instanceof Error ? err.message : "Analyse failed";

  if (err instanceof AnalyseConfigError) return { kind: "config", error };

  if (err instanceof AnalyseApiError) {
    // A letting is a refusal, not a failure: the server read it correctly.
    if (err.category === "rental_listing") return { kind: "not_a_sale", error };
    if (err.status === 429) return { kind: "rate_limited", error };
    if (err.status === 401 || err.status === 403) return { kind: "config", error };
    if (err.status === 422) return { kind: "unavailable", error };
    if (err.status >= 500) return { kind: "server", error };
    return { kind: "unavailable", error };
  }

  // fetch() itself rejected: no response, so no status to reason from.
  return { kind: "offline", error };
}
