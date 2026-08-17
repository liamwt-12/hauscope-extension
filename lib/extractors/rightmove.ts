import type { AnalyseRequest } from "../types";

/** Pulls the listing id out of a Rightmove property URL.
 *  Format: /properties/<numeric id>[#/…?…]. Anything else (search,
 *  agent, map) returns null and the panel never mounts. */
export function getRightmoveListingId(url: string): string | null {
  const m = url.match(/\/properties\/(\d+)/);
  return m ? m[1] : null;
}

/** Listing extractor.
 *
 *  Primary path reads Rightmove's window.__PAGE_MODEL — the same source
 *  the main app's lib/property/rightmove-provider.ts parses, using the
 *  identical flatted unflatten + listingUpdateReason decode. The
 *  difference is where the payload comes from: a content script runs in
 *  an isolated world and can't see the page's `window`, but it CAN read
 *  the inline bootstrap <script> element's text from the DOM, which
 *  carries the `window.__PAGE_MODEL = {…}` assignment verbatim.
 *
 *  This gives us a real listingDate (firstListedDate) that DOM scraping
 *  can't, plus reliable price/address/postcode/bedrooms/type.
 *
 *  Falls back to DOM scraping when the model is absent, unparseable, or
 *  belongs to a different listing (a stale model left in the DOM after
 *  an SPA navigation). The fallback can't supply listingDate. */
export function extractRightmoveListing(): AnalyseRequest | null {
  const url = window.location.href;
  const listingId = getRightmoveListingId(url);
  if (!listingId) return null;

  const fromModel = extractFromPageModel(listingId);
  // ⚠ THE POSTCODE NO LONGER GATES THIS. It used to: a listing whose page
  // model carried no postcode fell through to the DOM scrape, and if that
  // found none either the panel showed "Couldn't analyse this listing" —
  // for want of a field the server re-derives itself and has never read.
  // Price and address still gate, because those are the two the request is
  // meaningless without.
  if (fromModel && fromModel.price && fromModel.address) {
    return {
      source: "rightmove",
      listingId,
      url,
      price: fromModel.price,
      address: fromModel.address,
      postcode: fromModel.postcode,
      bedrooms: fromModel.bedrooms ?? 0,
      propertyType: fromModel.propertyType,
      listingDate: fromModel.listingDate,
      agent: fromModel.agent,
    };
  }

  return extractFromDom(listingId, url);
}

// ─── PAGE_MODEL extraction ───────────────────────────────────────────
//
// Ported from the main app (lib/property/rightmove-provider.ts). Kept
// in sync deliberately: the unflatten algorithm and the
// listingUpdateReason parser must match the server so both surfaces
// derive the same firstListedDate from the same payload.

// The current double-underscore global and the legacy single-underscore one,
// with or without surrounding whitespace (minified inline scripts may drop
// the spaces the server HTML keeps).
//
// ⚠ ORDER IS SIGNIFICANT and mirrors the main app exactly: the
// double-underscore marker is tried FIRST across the whole text, so a page
// carrying both still resolves to the modern one regardless of which appears
// earlier in the document.
const PAGE_MODEL_MARKERS = [
  /window\.__PAGE_MODEL\s*=/,
  /window\.PAGE_MODEL\s*=/,
] as const;

/** First marker match, preferring `__PAGE_MODEL`. Returns the index just past
 *  the `=` so the caller can slice straight into the JSON value. */
function findPageModelAssignment(text: string): number | null {
  for (const re of PAGE_MODEL_MARKERS) {
    const m = re.exec(text);
    if (m) return m.index + m[0].length;
  }
  return null;
}

function containsPageModel(text: string): boolean {
  return PAGE_MODEL_MARKERS.some((re) => re.test(text));
}

type PageModelFields = {
  price: number | null;
  address: string | null;
  /** Full postcode ("EN6 1PW") when Rightmove's address object carries both
   *  halves, the bare outward code ("EN6") when it carries only that, and
   *  undefined when it carries neither. Sent to the server exactly as it is
   *  found — see the note on the removed postcode-resolution block below. */
  postcode?: string;
  bedrooms: number | null;
  propertyType: string;
  listingDate?: string;
  agent?: { name: string; branchName: string };
};

function extractFromPageModel(listingId: string): PageModelFields | null {
  const propertyData = readPropertyData();
  if (!propertyData) return null;

  // Stale-model guard: after an SPA navigation the inline bootstrap
  // script still holds the listing the document first loaded with.
  // Reject it when its id doesn't match the listing in the URL so we
  // fall through to DOM scraping of the live page.
  const modelId = propertyData.id;
  if (modelId != null && String(modelId) !== listingId) return null;

  const prices = asRecord(propertyData.prices);
  const price =
    parsePrice(prices?.primaryPrice) ??
    parsePrice(prices?.secondaryPrice) ??
    parsePrice(propertyData.price);

  const addressObj = asRecord(propertyData.address);
  const address = firstString(addressObj?.displayAddress, propertyData.displayAddress);

  // Rightmove ships the postcode split into outcode + incode on the
  // address object (displayAddress usually omits it). Combine when both
  // ship; send the bare outcode otherwise; send nothing when neither is
  // there. Never expanded, never guessed — see below.
  const outcode = firstString(addressObj?.outcode);
  const incode = firstString(addressObj?.incode);
  const postcode =
    (outcode && incode ? `${outcode} ${incode}` : outcode)?.toUpperCase() ??
    undefined;

  const bedrooms = parseBedrooms(propertyData.bedrooms);
  const propertyType =
    firstString(propertyData.propertySubType, propertyData.propertyType) ?? "";

  const listingHistory = asRecord(propertyData.listingHistory);
  const { firstListedDate } = parseListingUpdateReason(
    listingHistory?.listingUpdateReason,
  );

  const customer = asRecord(propertyData.customer);
  const agentName = firstString(
    customer?.companyName,
    customer?.branchDisplayName,
    customer?.branchName,
  );
  const branchName = firstString(customer?.branchName, customer?.branchDisplayName);
  const agent =
    agentName && branchName ? { name: agentName, branchName } : undefined;

  return {
    price,
    address,
    postcode,
    bedrooms,
    propertyType,
    listingDate: firstListedDate,
    agent,
  };
}

/** Locate the inline <script> carrying the PAGE_MODEL assignment, slice
 *  out the JSON value, JSON.parse the envelope, unflatten the data
 *  array, and return propertyData. Mirrors fromPageModel() in the main
 *  app, adapted to read from script-element text rather than a fetched
 *  HTML string. */
function readPropertyData(): Record<string, unknown> | null {
  const text = readPageModelScript();
  if (!text) return null;

  const assignmentEnd = findPageModelAssignment(text);
  if (assignmentEnd === null) return null;
  const after = text.slice(assignmentEnd);
  const end = findJsonValueEnd(after);
  if (end === -1) return null;
  const raw = after.slice(0, end).trim();

  let unflattened: unknown = null;
  try {
    const envelope = JSON.parse(raw) as unknown;
    // Three shapes, and all three must be handled the way the main app
    // handles them (lib/property/rightmove-provider.ts):
    //   {"data":"[<flatted array json>]"}  — data as a JSON STRING
    //   {"data":[<flatted array>]}         — data already parsed as an ARRAY
    //   {...}                              — legacy: the envelope IS the model
    if (envelope && typeof envelope === "object" && !Array.isArray(envelope)) {
      const dataField = (envelope as Record<string, unknown>).data;
      if (typeof dataField === "string") {
        const arr = JSON.parse(dataField);
        if (Array.isArray(arr)) unflattened = unflatten(arr);
      } else if (Array.isArray(dataField)) {
        // ⚠ THIS BRANCH WAS MISSING, and its absence was silent. An
        // already-parsed data array fell into the legacy `else` below, which
        // set unflattened to the ENVELOPE — so propertyData resolved to
        // {data:[…],encoding:"on"}, every field read off it came back null,
        // the price/address guard failed, and the extractor fell through to
        // DOM scraping. The cost of that fallthrough is listingDate, which
        // is the one field this entire PAGE_MODEL path exists to obtain.
        unflattened = unflatten(dataField);
      } else {
        unflattened = envelope; // legacy: envelope is the model
      }
    } else if (Array.isArray(envelope)) {
      unflattened = unflatten(envelope);
    }
  } catch {
    return null;
  }

  if (!unflattened || typeof unflattened !== "object" || Array.isArray(unflattened)) {
    return null;
  }
  const root = unflattened as Record<string, unknown>;
  return asRecord(root.propertyData) ?? root;
}

function readPageModelScript(): string | null {
  const scripts = document.querySelectorAll("script");
  for (const s of scripts) {
    const text = s.textContent ?? "";
    if (containsPageModel(text)) return text;
  }
  return null;
}

// ─── Flatted unflatten (ported verbatim from the main app) ───────────
//
// Rightmove's __PAGE_MODEL.data uses the "flatted" encoding
// (https://github.com/WebReflection/flatted): a JSON array where cell 0
// is the root and every container's values are integer indices back
// into the array. A memoised DFS from cell 0 resolves the graph in
// linear time; integer values inside dicts/arrays are treated as refs.

function unflatten(arr: unknown[]): unknown {
  if (!Array.isArray(arr) || arr.length === 0) return undefined;
  const resolved: unknown[] = new Array(arr.length);
  const seen: boolean[] = new Array(arr.length).fill(false);

  function isRef(v: unknown): v is number {
    return typeof v === "number" && Number.isInteger(v) && v >= 0 && v < arr.length;
  }

  function walk(idx: number): unknown {
    if (seen[idx]) return resolved[idx];
    seen[idx] = true;
    const cell = arr[idx];
    if (Array.isArray(cell)) {
      const out: unknown[] = [];
      resolved[idx] = out;
      for (const v of cell) {
        out.push(isRef(v) ? walk(v) : v);
      }
      return out;
    }
    if (cell !== null && typeof cell === "object") {
      const out: Record<string, unknown> = {};
      resolved[idx] = out;
      for (const [k, v] of Object.entries(cell as Record<string, unknown>)) {
        out[k] = isRef(v) ? walk(v) : v;
      }
      return out;
    }
    resolved[idx] = cell;
    return cell;
  }

  return walk(0);
}

/** Find the end of the JSON value starting at the head of `source`,
 *  respecting string boundaries so a `}` inside a string doesn't close
 *  the scan early. Returns the index one past the close, or -1. The
 *  PAGE_MODEL script ships further statements after the assignment, so
 *  we can't naively slice to the next brace. */
function findJsonValueEnd(source: string): number {
  let i = 0;
  while (i < source.length && /\s/.test(source[i])) i++;
  const open = source[i];
  if (open !== "{" && open !== "[") return -1;
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let inString = false;
  let escape = false;
  for (; i < source.length; i++) {
    const c = source[i];
    if (inString) {
      if (escape) {
        escape = false;
        continue;
      }
      if (c === "\\") {
        escape = true;
        continue;
      }
      if (c === '"') inString = false;
      continue;
    }
    if (c === '"') {
      inString = true;
      continue;
    }
    if (c === open) {
      depth++;
    } else if (c === close) {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

// ─── listingHistory.listingUpdateReason parser (ported) ──────────────
//
// The current model collapses listing history into a single string:
//   "Added on DD/MM/YYYY" | "Added today" | "Added yesterday"
//   "Reduced on DD/MM/YYYY" | "Reduced today" | "Reduced yesterday"
// "Added" gives a real firstListedDate. "Reduced" tells us only that
// the most recent event was a reduction — no first-listed date — so we
// leave firstListedDate undefined there.

const ADDED_ON_RE = /^Added on (\d{1,2})\/(\d{1,2})\/(\d{4})/i;
const REDUCED_ON_RE = /^Reduced on (\d{1,2})\/(\d{1,2})\/(\d{4})/i;

type ListingUpdateParsed = {
  firstListedDate?: string;
  wasReduced?: boolean;
  lastReductionDate?: string;
};

function parseListingUpdateReason(raw: unknown): ListingUpdateParsed {
  if (typeof raw !== "string") return {};
  const reason = raw.trim();
  if (!reason) return {};

  if (/^Added today\b/i.test(reason)) return { firstListedDate: todayIso() };
  if (/^Added yesterday\b/i.test(reason)) return { firstListedDate: yesterdayIso() };
  const addedMatch = reason.match(ADDED_ON_RE);
  if (addedMatch) {
    const iso = isoFromDdMmYyyy(addedMatch[1], addedMatch[2], addedMatch[3]);
    return iso ? { firstListedDate: iso } : {};
  }

  if (/^Reduced today\b/i.test(reason)) {
    return { wasReduced: true, lastReductionDate: todayIso() };
  }
  if (/^Reduced yesterday\b/i.test(reason)) {
    return { wasReduced: true, lastReductionDate: yesterdayIso() };
  }
  const reducedMatch = reason.match(REDUCED_ON_RE);
  if (reducedMatch) {
    const iso = isoFromDdMmYyyy(reducedMatch[1], reducedMatch[2], reducedMatch[3]);
    return iso ? { wasReduced: true, lastReductionDate: iso } : {};
  }

  return {};
}

function isoFromDdMmYyyy(d: string, m: string, y: string): string | null {
  const day = parseInt(d, 10);
  const month = parseInt(m, 10);
  const year = parseInt(y, 10);
  if (!day || !month || !year) return null;
  if (year < 1990 || year > 2100) return null;
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toISOString().slice(0, 10);
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function yesterdayIso(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

// ─── Small value coercions (ported) ──────────────────────────────────

function parsePrice(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.round(value);
  }
  if (typeof value !== "string") return null;
  const digits = value.replace(/[^\d]/g, "");
  if (!digits) return null;
  const parsed = Number(digits);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parseBedrooms(input: unknown): number | null {
  if (typeof input === "number" && Number.isFinite(input) && input > 0) {
    return Math.round(input);
  }
  const text = typeof input === "string" ? input : "";
  const match =
    text.match(/\b(\d+)\s*(?:bed|beds|bedroom|bedrooms)\b/i) ?? text.match(/^\s*(\d+)\s*$/);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;
}

// ─── DOM fallback ─────────────────────────────────────────────────────
//
// Used when PAGE_MODEL is unavailable or stale. Scrapes the rendered page.
// Cannot supply listingDate, so the server's days-on-market falls back.
//
// ⚠ IT SENDS NO POSTCODE, DELIBERATELY. The only postcode available on this
// path is whatever postcode-shaped string appears first in the rendered
// text, and on a Rightmove listing that is frequently the agent's office
// rather than the property. A precise wrong answer is worse than none: the
// server re-parses the listing itself, so the absence costs nothing, while
// the guess would be indistinguishable from a real value to anything that
// later reads the field.

function extractFromDom(listingId: string, url: string): AnalyseRequest | null {
  const price = findAskingPrice();
  const address = (document.querySelector("h1")?.textContent ?? "").trim();
  const bedrooms = findBedrooms();
  const propertyType = findPropertyType();

  if (!price) return null;
  if (!address) return null;

  return {
    source: "rightmove",
    listingId,
    url,
    price,
    address,
    bedrooms: bedrooms ?? 0,
    propertyType,
  };
}

// ─── Price (DOM) ──────────────────────────────────────────────────────
//
// Rightmove renders the asking price in an un-classed <span> matching
// /^£[\d,]+$/. Other £-bearing spans on the page are scoped (monthly
// payment, affordability widget). Filtering on className === "" plus
// the tight regex catches the right one; children.length === 0 skips
// wrapper spans whose textContent recursively concatenates.

const PRICE_RE = /^£[\d,]+$/;

function findAskingPrice(): number | null {
  const spans = document.querySelectorAll<HTMLSpanElement>("span");
  for (const el of spans) {
    if (el.className !== "") continue;
    if (el.children.length > 0) continue;
    const text = el.textContent?.trim() ?? "";
    if (!PRICE_RE.test(text)) continue;
    const n = parseInt(text.replace(/[^0-9]/g, ""), 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

// ─── Bedrooms (DOM) ───────────────────────────────────────────────────

function findBedrooms(): number | null {
  const text = document.body?.innerText ?? "";
  const inline = text.match(/(\d+)\s*(?:x\s*)?(?:bed(?:room)?s?)\b/i);
  if (inline) {
    const n = parseInt(inline[1], 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  const labelled = text.match(/bed(?:room)?s?\s*[:\-]?\s*(\d+)/i);
  if (labelled) {
    const n = parseInt(labelled[1], 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

// ─── Property type (DOM) ──────────────────────────────────────────────

const TYPE_RE =
  /\b(end[-\s]?of[-\s]?terrace|semi[-\s]?detached|detached|terraced|flat|apartment|maisonette|bungalow|cottage|townhouse|studio)\b/i;

function findPropertyType(): string {
  const text = document.body?.innerText ?? "";
  const m = text.match(TYPE_RE);
  return m ? m[1] : "";
}

// ─── Postcode resolution — REMOVED 17 August 2026 ─────────────────────
//
// This block held four functions and one network call, and every one of them
// existed to manufacture a precision we did not have.
//
// `outcodeToFullPostcode` asked api.postcodes.io for "EN6" and took the first
// full postcode it returned. That is a real postcode belonging to a real
// property somewhere in the district — just not this one. It was then sent as
// this listing's `postcode`, typographically indistinguishable from a value
// Rightmove had actually given us.
//
// `resolvePostcode` scanned `document.body.innerText` for anything
// postcode-shaped when that failed. On a Rightmove listing the first match is
// frequently the agent's office.
//
// Both were driven by the server's POSTCODE_RE demanding a FULL postcode for a
// field the route has never read. The regex now accepts a bare outcode and the
// field is optional, so the honest answer fits: outcode + incode when
// Rightmove ships both, the outcode alone when it ships one, nothing when it
// ships neither.
//
// Deleting the fetch also removes an undeclared third-party dependency —
// api.postcodes.io was never in host_permissions — from the critical path of
// every listing view, along with its lack of a timeout.
//
// See docs/extension-audit.md §2.3 and §5.2 in the main repo.
