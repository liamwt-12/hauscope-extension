import type {
  AnalyseErrorKind,
  ExtensionSummary,
  VerdictLabel,
} from "./types";

/** What the panel says, decided outside React so it can be tested alone.
 *  Every rule here comes from BUILD-SPEC E3/E7 or the design guide. */

/** Verdicts are words, never colours (FR-86, BUILD-SPEC E7). */
export const VERDICT_WORDS: Record<VerdictLabel, string> = {
  "significant-above": "Well above what the sales support",
  "marginal-above": "A little above the sales",
  "in-range": "In line with the sales",
  "marginal-below": "A little below the sales",
  "significant-below": "Well below the sales",
};

/** The server's own sentence wins whenever it sends one: S1's `headline`,
 *  then the well-above-evidence headline already on today's response, then
 *  our mapping. */
export function verdictSentence(s: ExtensionSummary): string {
  return s.headline || s.verdict.headline || VERDICT_WORDS[s.verdict.label];
}

/** One figure is shown only at claim level "full" (or with no claim level,
 *  today's server). At "range" the range is the answer and no single figure
 *  is printed (FR-94); at "facts" there is neither (contract §9). */
export function hasFigure(s: ExtensionSummary): boolean {
  return (s.claimLevel === undefined || s.claimLevel === "full") && s.verdict.fairValue > 0;
}

/** Claim level "range", with the range to show. */
export function isRangeAnswer(s: ExtensionSummary): boolean {
  return s.claimLevel === "range" && !!s.range && s.range.high >= s.range.low && s.range.low > 0;
}

/** Anything the sales support: a figure or a range. */
export function hasAnswer(s: ExtensionSummary): boolean {
  return hasFigure(s) || isRangeAnswer(s);
}

/** Never at or above asking, never at "facts". The server already guarantees
 *  it; this makes sure a cached or future response can't break it either. */
export function offerToShow(s: ExtensionSummary): string | null {
  if (!hasAnswer(s)) return null;
  if (!s.suggestedOfferFormatted || !(s.suggestedOffer > 0)) return null;
  if (s.suggestedOffer >= s.verdict.askingPrice) return null;
  return s.suggestedOfferFormatted;
}

/** The asking price against the figure, in words. Suppressed when the asking
 *  price is well above the evidence: the server's guidance is to show its
 *  headline and the sales there, not the gap. */
export function gapWords(s: ExtensionSummary): string | null {
  if (s.verdict.wellAboveEvidence) return null;
  if (isRangeAnswer(s)) {
    const { low, high } = s.range!;
    const asking = s.verdict.askingPrice;
    if (asking > high) return `${money(asking - high)} above the range`;
    if (asking < low) return `${money(low - asking)} below the range`;
    return "Within the range";
  }
  if (!hasFigure(s)) return null;
  const gap = s.verdict.askingPrice - s.verdict.fairValue;
  if (gap === 0) return "The same as the figure";
  return `${money(Math.abs(gap))} ${gap > 0 ? "above" : "below"} the figure`;
}

/** Days listed, only when the listing really said (daysOnMarketKnown). */
export function daysListed(s: ExtensionSummary): string | null {
  if (s.daysOnMarketKnown !== true || s.daysOnMarket == null || s.daysOnMarket < 0) {
    return null;
  }
  if (s.daysOnMarket === 0) return "Listed today";
  if (s.daysOnMarket === 1) return "Listed yesterday";
  return `Listed ${s.daysOnMarket} days ago`;
}

/** The source line under the figure. */
export function sourceLine(s: ExtensionSummary): string {
  const conf = `${s.verdict.confidence} confidence`;
  if (s.comparablesCount > 0) {
    const n = s.comparablesCount;
    return `From ${n} sale${n === 1 ? "" : "s"} recorded by HM Land Registry · ${conf}`;
  }
  return conf;
}

export const ALAN_FALLBACK_LINE =
  "I've read this listing and the sales nearby. Ask me anything about it.";

export const DEFAULT_CHIPS = [
  "Is the asking price fair?",
  "What should I offer?",
  "What would a survey cost?",
] as const;

export function alanLine(s: ExtensionSummary): string {
  return s.alanOpening?.trim() || ALAN_FALLBACK_LINE;
}

export function alanChips(s: ExtensionSummary): string[] {
  const fromServer = (s.chips ?? []).filter((c) => typeof c === "string" && c.trim());
  if (fromServer.length > 0) return fromServer.slice(0, 3);
  // Without a figure, "What should I offer?" has nothing to stand on.
  return hasAnswer(s)
    ? [...DEFAULT_CHIPS]
    : DEFAULT_CHIPS.filter((c) => c !== "What should I offer?");
}

/** v1: a chip opens the report's Alan on hauscope.com with the question. */
export function chipHref(reportUrl: string, chip: string): string {
  const base = reportUrl.split("#")[0];
  return `${base}#alan?q=${encodeURIComponent(chip)}`;
}

/** "£412,000". Used only for numbers the server sends unformatted (the
 *  figure, the asking price, the gap); every pre-formatted string the server
 *  sends is printed as it is. */
export function money(n: number): string {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "GBP",
    maximumFractionDigits: 0,
  }).format(n);
}

/** Where the asking price and the range sit on one scale, as 0–100%. */
export function rangeGeometry(low: number, high: number, asking: number, figure = asking) {
  const min = Math.min(low, asking, figure);
  const max = Math.max(high, asking, figure);
  const pad = (max - min) * 0.08 || Math.max(1, max * 0.02);
  const lo = min - pad;
  const span = max + pad - lo;
  const pct = (v: number) => ((v - lo) / span) * 100;
  return {
    bandLeft: pct(low),
    bandRight: pct(high),
    asking: pct(asking),
    figure: pct(figure),
  };
}

/** What a failure says, and whether it offers Retry. The Retry rules are
 *  0.3.0's, unchanged: only where trying again could produce a different
 *  answer. */
export const FAILURE_COPY: Record<AnalyseErrorKind, { text: string; retry: boolean }> = {
  extract_failed: { text: "Couldn't read this listing", retry: true },
  // Terminal, and its sentence comes from the server.
  not_a_sale: { text: "This isn't a home for sale", retry: false },
  unavailable: { text: "Couldn't analyse this listing yet", retry: false },
  rate_limited: { text: "Too many checks just now. Try again in a minute.", retry: false },
  config: { text: "Hauscope is unavailable right now", retry: false },
  server: { text: "Something went wrong at our end", retry: true },
  offline: { text: "Couldn't reach Hauscope. Check your connection.", retry: true },
};

/** The one extract failure with a better answer than Retry: the tab was open
 *  before Hauscope was installed, so nothing on it is listening yet. */
export const NO_RECEIVER_COPY = "Reload the listing page, then open Hauscope again";

/** A decline the server says is temporary ("Couldn't load the sales just
 *  now") is worth another go; the others are answers. */
export function declineRetry(detail: string | null): boolean {
  return detail === "temporary_failure";
}
