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
};

/** Messages exchanged between content script and background. */
export type AnalyseMessage = { type: "ANALYSE"; payload: AnalyseRequest };
export type AnalyseResponse =
  | { ok: true; data: ExtensionSummary }
  | { ok: false; error: string };
