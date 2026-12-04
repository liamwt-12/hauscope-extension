import type { AnalyseRequest, Declined, ExtensionSummary } from "./types";

const API_BASE = (import.meta.env.VITE_API_BASE ?? "https://hauscope.com").replace(/\/$/, "");
const API_KEY = import.meta.env.VITE_EXTENSION_API_KEY ?? "";

/** A non-2xx from the analyse endpoint, carrying enough for the panel to say
 *  something true about what happened.
 *
 *  `category` is the main app's own ListingExtractionCategory when it sent
 *  one. The only value the panel treats as buyer-facing is "rental_listing",
 *  where `message` is a sentence the main app wrote for buyers; every other
 *  category's message is a diagnostic built for us. */
export class AnalyseApiError extends Error {
  readonly status: number;
  readonly category: string | null;
  /** Set when the body was an "evidence_unavailable" decline: the server's
   *  own buyer-facing headline, sentence and report link. */
  readonly declined: Declined | null;

  constructor(
    message: string,
    status: number,
    category: string | null,
    declined: Declined | null = null,
  ) {
    super(message);
    this.name = "AnalyseApiError";
    this.status = status;
    this.category = category;
    this.declined = declined;
  }
}

/** Thrown when the build carries no API key — a packaging fault, not a
 *  listing fault, and the panel must not invite a retry for it. */
export class AnalyseConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AnalyseConfigError";
  }
}

/** POST a listing payload to the Hauscope main app and return the
 *  summarised extension response. Throws on non-2xx; the caller wraps
 *  this in the messaging boundary so failures surface as a panel state
 *  rather than a runtime exception. */
export async function analyseListing(req: AnalyseRequest): Promise<ExtensionSummary> {
  if (!API_KEY) {
    throw new AnalyseConfigError("VITE_EXTENSION_API_KEY not set at build time");
  }
  const resp = await fetch(`${API_BASE}/api/extension/analyse`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-hauscope-extension-key": API_KEY,
    },
    body: JSON.stringify(req),
  });
  if (!resp.ok) {
    // Read the structured body when there is one. The route sends
    // { error, category }; anything else (a proxy error page, an HTML 502)
    // falls back to the raw text so the log still says something.
    let message = "";
    let category: string | null = null;
    let declined: Declined | null = null;
    const raw = await resp.text().catch(() => "");
    try {
      const body = JSON.parse(raw) as Record<string, unknown>;
      if (typeof body.error === "string") message = body.error;
      if (typeof body.category === "string") category = body.category;
      // A decline is the server reading the listing and choosing, in words it
      // wrote for buyers, not to put a figure on it (no-number, too few
      // sales, the sales unreadable just now). 0.3.0 flattened all of these
      // into "Couldn't analyse this listing yet"; the panel prints them.
      if (category === "evidence_unavailable" && message) {
        declined = {
          detail: str(body.categoryDetail),
          headline: str(body.headline),
          message,
          reportUrl: str(body.reportUrl),
        };
      }
    } catch {
      message = raw.slice(0, 200);
    }
    throw new AnalyseApiError(
      message || `API ${resp.status}`,
      resp.status,
      category,
      declined,
    );
  }
  return (await resp.json()) as ExtensionSummary;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v : null;
}

/** Tell the server the broker line was really seen (POST /api/extension/shown).
 *  Fire and forget: a failure counts nothing, which is the honest default. */
export async function postShown(token: string): Promise<void> {
  if (!API_KEY) return;
  await fetch(`${API_BASE}/api/extension/shown`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-hauscope-extension-key": API_KEY,
    },
    body: JSON.stringify({ token }),
  }).catch(() => {});
}
