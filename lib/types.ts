/** Mirrors the response shape from /api/extension/analyse on the main
 *  Hauscope codebase. Keep this in sync if the server contract changes. */

export type Source = "rightmove" | "zoopla";

export type VerdictLabel =
  | "significant-above"
  | "marginal-above"
  | "in-range"
  | "marginal-below"
  | "significant-below";

export type Confidence = "High" | "Medium" | "Low";

export type AnalyseRequest = {
  source: Source;
  listingId: string;
  url: string;
  price: number;
  address: string;
  /** Full postcode when Rightmove's page model carries outcode AND incode,
   *  the bare outcode when it carries only that, absent when it carries
   *  neither — and absent on the DOM-scrape path, which has no honest source
   *  for one. Never expanded and never scraped out of the rendered page: the
   *  server accepts an outcode and re-derives the rest itself. */
  postcode?: string;
  bedrooms: number;
  propertyType: string;
  listingDate?: string;
  agent?: { name: string; branchName: string };
};

/** One comparable sale, as the server sends it. Every string is pre-formatted
 *  by the main app so the bar prints character-for-character what the report
 *  prints — the extension does no money or date formatting of its own. */
export type ExtensionComparable = {
  address: string;
  /** "£412,000" */
  soldPrice: string;
  /** "Jan 2026", or null when the source date would not parse. */
  soldDate: string | null;
  /** "0.2 miles" */
  distance: string;
};

export type ExtensionSummary = {
  reportId: string;
  reportUrl: string;
  verdict: {
    gap: number;
    gapFormatted: string;
    label: VerdictLabel;
    askingPrice: number;
    fairValue: number;
    confidence: Confidence;
    /** 30% or more above the estimate (FR-51). The server's own sentence for
     *  it rides in `headline`. Optional: a cached summary may predate it. */
    wellAboveEvidence?: boolean;
    headline?: string | null;
  };
  suggestedOffer: number;
  suggestedOfferFormatted: string;
  comparablesCount: number;
  daysOnMarket: number | null;
  /** Did the listing actually tell us when it first appeared?
   *
   *  The server's parse falls back to a constant 45 days when it did not, and
   *  the main app treats an ungated duration as a wrong statement rather than
   *  a rough one. Optional here on purpose: a build newer than the deployed
   *  server would otherwise read `undefined` as if it meant something. Absent
   *  is treated as false — silence is the failure mode. */
  daysOnMarketKnown?: boolean;
  /** Up to three of the sales the valuation actually used. Optional so a build
   *  newer than the deployed server, or a summary cached before the field
   *  shipped, renders no strip rather than crashing on undefined. */
  comparables?: ExtensionComparable[];
  source: Source;
  /** The area's broker (lib/extension/local-expert.ts on the server), present
   *  only while extension.local_expert_enabled is on. */
  localExpert?: LocalExpert;
} & Partial<PanelFields>;

/** The area's broker line. Every string is the server's. `token` is spent by
 *  POST /api/extension/shown once the line has really been seen. */
export type LocalExpert = {
  name: string;
  firm: string;
  fcaLine: string;
  pageUrl: string;
  token: string;
};

/** BUILD-SPEC S1: optional fields on the 200, behind the server's
 *  extension.panel_fields_enabled. Every one is optional here so 0.4.0 renders
 *  correctly on today's response and lights each part up as the server sends
 *  it. */
export type PanelFields = {
  /** "facts" means no figure, no range, no offer. */
  claimLevel: "full" | "range" | "facts";
  /** The report's own verdict sentence. */
  headline: string;
  range: {
    low: number;
    high: number;
    lowFormatted: string;
    highFormatted: string;
  } | null;
  alanOpening: string;
  chips: string[];
};

/** A 422 with category "evidence_unavailable": the server read the listing
 *  and is declining to put a figure on it, in words it wrote for buyers.
 *  Not a failure, so it is not an AnalyseErrorKind. */
export type Declined = {
  /** "no_number" | "too_few_sales" | "temporary_failure" | "scotland_index_only",
   *  or null from a server older than categoryDetail. */
  detail: string | null;
  headline: string | null;
  message: string;
  reportUrl: string | null;
};

/** Why an analyse failed, in terms the panel can act on.
 *
 *  The point of the distinction is the ACTION, not the taxonomy: a Retry
 *  button is only honest for the kinds where trying again could plausibly
 *  produce a different answer. Offering it for a rental listing, a bad build
 *  key or a rate limit tells the buyer to keep pressing a button that cannot
 *  work — which is what a single undifferentiated error state did. */
export type AnalyseErrorKind =
  /** We could not read the listing off the page. An SPA navigation mid-read
   *  or a markup change; trying again can genuinely help. */
  | "extract_failed"
  /** The server read the listing perfectly and it is not a sale. Terminal,
   *  and `message` is a sentence the main app wrote for buyers. */
  | "not_a_sale"
  /** The server could not extract it. Terminal for this attempt; `message`
   *  is a diagnostic and must not be shown. */
  | "unavailable"
  /** 429. Trying again immediately makes it worse. */
  | "rate_limited"
  /** 401/403/500-with-no-key — a build or deployment fault, not a listing
   *  fault. A buyer pressing Retry cannot fix it. */
  | "config"
  /** 5xx. Ours, and transient often enough to be worth another go. */
  | "server"
  /** The fetch never completed. */
  | "offline";

export type AnalyseFailure = {
  ok: false;
  kind: AnalyseErrorKind;
  /** Diagnostic detail. Only ever rendered when kind is "not_a_sale". */
  error: string;
};

/** What the service worker answers for one listing. */
export type AnalyseResponse =
  | { ok: true; data: ExtensionSummary }
  | { ok: "declined"; declined: Declined }
  | AnalyseFailure;

// ─── Messages ─────────────────────────────────────────────────────────

/** Bar (BAR_ENABLED only): the content script asks for an analysis itself. */
export type AnalyseMessage = { type: "ANALYSE"; payload: AnalyseRequest };

/** Service worker → content script: read the listing on screen. */
export type ExtractMessage = { type: "EXTRACT" };
export type ExtractReply = { listing: AnalyseRequest | null };

/** Content script → everyone: the tab's listing id changed without a page
 *  load (Rightmove's in-page navigation), or left listings altogether. */
export type ListingChangedMessage = {
  type: "LISTING_CHANGED";
  listingId: string | null;
};

/** Panel → service worker: everything the panel shows for one tab. */
export type PanelStateMessage = { type: "PANEL_STATE"; tabId: number };

/** The listing as the page shows it, echoed so the panel can print the
 *  address and asking price even when the analysis fails. */
export type PanelListing = {
  listingId: string;
  address: string;
  price: number;
};

export type PanelState =
  | { listing: PanelListing | null; result: AnalyseResponse }
  /** The tab isn't a listing (or not one we can read). */
  | { listing: null; result: null };

/** Panel → service worker: the broker line was seen (half in view, 1s). */
export type ShownMessage = { type: "SHOWN"; token: string };
