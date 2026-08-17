import type { AnalyseRequest, ExtensionSummary } from "./types";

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

  constructor(message: string, status: number, category: string | null) {
    super(message);
    this.name = "AnalyseApiError";
    this.status = status;
    this.category = category;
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
    const raw = await resp.text().catch(() => "");
    try {
      const body = JSON.parse(raw) as { error?: unknown; category?: unknown };
      if (typeof body.error === "string") message = body.error;
      if (typeof body.category === "string") category = body.category;
    } catch {
      message = raw.slice(0, 200);
    }
    throw new AnalyseApiError(
      message || `API ${resp.status}`,
      resp.status,
      category,
    );
  }
  return (await resp.json()) as ExtensionSummary;
}
