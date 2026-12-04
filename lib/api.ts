import { ACCOUNT, RELEASE } from "./release";
import type {
  AlanTurn,
  AnalyseRequest,
  CompareRow,
  Declined,
  ExtensionSummary,
} from "./types";

export const API_BASE = (import.meta.env.VITE_API_BASE ?? "https://hauscope.com").replace(/\/$/, "");
const API_KEY = import.meta.env.VITE_EXTENSION_API_KEY ?? "";

/** The headers every call carries (contract §1). The version header starts
 *  with 0.5.0, so the server can tell 0.4.0 apart and keep answering it
 *  exactly as before. */
function baseHeaders(token?: string | null): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "x-hauscope-extension-key": API_KEY,
    ...(ACCOUNT ? { "x-hauscope-extension-version": RELEASE } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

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
    headers: baseHeaders(),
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
    headers: baseHeaders(),
    body: JSON.stringify({ token }),
  }).catch(() => {});
}

// ─── 0.5.0 / 0.6.0 routes (docs/SERVER-CONTRACT.md) ──────────────────

/** A completed HTTP exchange. `offline` is thrown instead when fetch itself
 *  rejects, so callers can tell "the server said no" from "no answer". */
export type ApiAnswer<T> = { status: number; body: T | null; code: string | null; error: string | null };

export class OfflineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OfflineError";
  }
}

async function call<T>(
  method: "GET" | "POST",
  path: string,
  opts: { body?: unknown; token?: string | null } = {},
): Promise<ApiAnswer<T>> {
  let resp: Response;
  try {
    resp = await fetch(`${API_BASE}${path}`, {
      method,
      headers: baseHeaders(opts.token),
      ...(method === "POST" ? { body: JSON.stringify(opts.body ?? {}) } : {}),
    });
  } catch (err) {
    throw new OfflineError(err instanceof Error ? err.message : "fetch failed");
  }
  const raw = await resp.text().catch(() => "");
  let json: unknown = null;
  try {
    json = raw ? JSON.parse(raw) : null;
  } catch {
    json = null;
  }
  const rec = json && typeof json === "object" ? (json as Record<string, unknown>) : {};
  return {
    status: resp.status,
    body: resp.ok ? (json as T) : null,
    code: typeof rec.code === "string" ? rec.code : null,
    error: typeof rec.error === "string" ? rec.error : null,
  };
}

/** §3.3 */
export const exchangeCode = (code: string, verifier: string) =>
  call<{ token: string; email: string; expiresAt: string }>("POST", "/api/extension/auth/exchange", {
    body: { code, verifier },
  });

/** §3.6 */
export const serverSignOut = (token: string | null) =>
  call<null>("POST", "/api/extension/auth/sign-out", { body: {}, token });

/** §4 */
export const saveReport = (token: string, listingUrl: string, reportId: string) =>
  call<{ ok: true; alreadySaved: boolean; myUrl: string }>("POST", "/api/extension/save", {
    body: { listingUrl, reportId },
    token,
  });

/** §5 */
export const savedHomes = (token: string) =>
  call<{ homes: Array<{ reportId: string; listingUrl: string; address: string; savedAt: string }> }>(
    "GET",
    "/api/extension/homes",
    { token },
  );

/** §6 */
export const compareReports = (token: string, reportIds: string[]) =>
  call<{ rows: CompareRow[]; missing: string[]; summary: string | null; fullUrl: string | null }>(
    "POST",
    "/api/extension/compare",
    { body: { reportIds }, token },
  );

/** §8 */
export const askAlan = (
  token: string | null,
  body: { reportId: string; question: string; history: AlanTurn[]; conversationId: string; visitorId: string },
) =>
  call<{ messageId: string; kind: string; text: string; links?: Array<{ label: string; url: string }> }>(
    "POST",
    "/api/extension/alan",
    { body, token },
  );
