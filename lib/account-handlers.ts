import {
  API_BASE,
  askAlan,
  compareReports,
  OfflineError,
  saveReport,
  savedHomes,
} from "./api";
import {
  checkedHomes,
  dropPending,
  markSaved,
  pendingSaves,
  queueSave,
  savedState,
  visitorId,
  type PendingSave,
} from "./account";
import { authState, endAuth, getToken, signIn, signOut } from "./auth";
import { getRightmoveListingId } from "./extractors/rightmove";
import { ALAN_IN_PANEL } from "./release";
import type {
  AccountMessage,
  AuthState,
  AlanReply,
  AlanTurn,
  CompareCandidate,
  CompareResult,
  SaveResult,
} from "./types";

/** The service worker's account messages (0.5.0+). Every authenticated call
 *  is made here, with the token read here; the panel only ever sees the
 *  outcome. Contract: docs/SERVER-CONTRACT.md. */
export async function handleAccountMessage(msg: AccountMessage): Promise<unknown> {
  switch (msg.type) {
    case "AUTH_STATE":
      return authState();
    case "SIGN_IN": {
      const r = await signIn();
      if (r.ok) void flushPendingSaves();
      return r;
    }
    case "SIGN_OUT":
      return signOut();
    case "SAVE":
      return save(msg, true);
    case "SAVED_STATE":
      return savedState(msg.listingId);
    case "COMPARE_CANDIDATES":
      return compareCandidates();
    case "COMPARE":
      return compare(msg.reportIds);
    case "ALAN_ASK":
      return ALAN_IN_PANEL ? ask(msg) : null;
  }
}

// ─── Save (contract §4; BUILD-SPEC E5) ───────────────────────────────

const myUrl = (u: unknown) =>
  typeof u === "string" && u.startsWith(`${API_BASE}/`) ? u : `${API_BASE}/my`;

async function save(p: PendingSave, interactive: boolean): Promise<SaveResult> {
  let token = await getToken();
  if (!token) {
    if (!interactive) return { status: "sign_in_again", auth: await authState() };
    // Not signed in: sign in first, then the save completes (E5).
    const r = await signIn();
    if (!r.ok) {
      const status = r.reason === "cancelled" ? "cancelled" : r.reason === "off" ? "off" : "failed";
      return { status, auth: await authState() };
    }
    token = await getToken();
    if (!token) return { status: "failed", auth: await authState() };
  }

  let a;
  try {
    a = await saveReport(token, p.listingUrl, p.reportId);
  } catch (err) {
    if (err instanceof OfflineError) {
      await queueSave(p);
      return { status: "queued", auth: await authState() };
    }
    return { status: "failed", auth: await authState() };
  }

  if (a.status === 200 && a.body?.ok) {
    await markSaved(p.listingId);
    return { status: a.body.alreadySaved ? "already" : "saved", myUrl: myUrl(a.body.myUrl), auth: await authState() };
  }
  if (a.status === 401) {
    await endAuth();
    return { status: "sign_in_again", auth: await authState() };
  }
  if (a.status === 429) return { status: "rate_limited", auth: await authState() };
  if (a.status === 404 && a.code === "off") return { status: "off", auth: await authState() };
  return { status: "failed", auth: await authState() };
}

/** Saves made while offline, tried again when a panel next opens: no
 *  background timers (E5). Stops at the first one that's still offline. */
export async function flushPendingSaves(): Promise<void> {
  if (!(await getToken())) return;
  for (const p of await pendingSaves()) {
    const r = await save(p, false);
    // Still offline, or the sign-in has ended: keep it for next time.
    if (r.status === "queued" || r.status === "sign_in_again") return;
    // Every other answer is final (saved, already, refused) and leaves the queue.
    await dropPending(p.listingId);
  }
}

// ─── Compare (contract §5, §6; BUILD-SPEC E6) ────────────────────────

async function compareCandidates(): Promise<{ candidates: CompareCandidate[]; auth: AuthState }> {
  const byListing = new Map<string, CompareCandidate>();
  const add = (c: CompareCandidate) => {
    const have = byListing.get(c.listingId);
    if (!have || c.at > have.at) byListing.set(c.listingId, c);
  };
  for (const h of await checkedHomes()) {
    add({ listingId: h.listingId, reportId: h.reportId, address: h.address, at: h.checkedAt });
  }
  // Signed in: the homes they saved count too (E6). A failure here only
  // means fewer candidates, never an error in the panel.
  const token = await getToken();
  if (token) {
    try {
      const a = await savedHomes(token);
      if (a.status === 401) await endAuth();
      for (const h of a.body?.homes ?? []) {
        const listingId = getRightmoveListingId(h.listingUrl);
        if (!listingId || typeof h.reportId !== "string") continue;
        add({ listingId, reportId: h.reportId, address: h.address, at: Date.parse(h.savedAt) || 0 });
      }
    } catch {
      /* offline: local homes only */
    }
  }
  // The sign-in state rides along: the homes call may have just found the
  // token refused (signed out everywhere), and the panel should say so now,
  // not when Save is next tapped.
  return { candidates: [...byListing.values()].sort((a, b) => b.at - a.at), auth: await authState() };
}

const THUMB_PREFIX = `${API_BASE}/api/extension/thumb?`;

async function compare(reportIds: string[]): Promise<CompareResult> {
  const ids = [...new Set(reportIds)].slice(0, 4);
  if (ids.length < 2) return { ok: false, reason: "failed" };
  const token = await getToken();
  if (!token) return { ok: false, reason: "sign_in" };
  let a;
  try {
    a = await compareReports(token, ids);
  } catch (err) {
    return { ok: false, reason: err instanceof OfflineError ? "offline" : "failed" };
  }
  if (a.status === 401) {
    await endAuth();
    return { ok: false, reason: "sign_in" };
  }
  if (a.status === 429) return { ok: false, reason: "rate_limited" };
  if (a.status === 404 && a.code === "off") return { ok: false, reason: "off" };
  const rows = a.status === 200 && Array.isArray(a.body?.rows) ? a.body!.rows : [];
  if (rows.length === 0) return { ok: false, reason: "failed" };
  return {
    ok: true,
    // Images only from our own thumbnail route; anything else is dropped.
    rows: rows.map((r) => ({ ...r, thumbUrl: r.thumbUrl?.startsWith(THUMB_PREFIX) ? r.thumbUrl : null })),
    missing: Array.isArray(a.body?.missing) ? a.body!.missing : [],
    summary: typeof a.body?.summary === "string" ? a.body.summary : null,
    fullUrl: typeof a.body?.fullUrl === "string" && a.body.fullUrl.startsWith(`${API_BASE}/`) ? a.body.fullUrl : null,
  };
}

// ─── Alan in the panel (contract §8; 0.6.0) ──────────────────────────

const ALAN_OFFLINE = "Couldn't reach Hauscope. Check your connection.";
const ALAN_FAILED = "That didn't work. Try again in a moment.";
const ALAN_UNAVAILABLE = "Alan can't answer here just now. You can ask on the full report.";

async function ask(msg: Extract<AccountMessage, { type: "ALAN_ASK" }>): Promise<AlanReply> {
  const question = msg.question.trim().slice(0, 500);
  if (!question) return { ok: false, text: ALAN_FAILED, closed: false, retry: false };
  const history: AlanTurn[] = msg.history
    .filter((t) => (t.role === "user" || t.role === "alan") && typeof t.text === "string" && t.text.trim())
    .slice(-20)
    .map((t) => ({ role: t.role, text: t.text.slice(0, 4000) }));
  const token = await getToken();
  let a;
  try {
    a = await askAlan(token, {
      reportId: msg.reportId,
      question,
      history,
      conversationId: msg.conversationId,
      visitorId: await visitorId(),
    });
  } catch {
    return { ok: false, text: ALAN_OFFLINE, closed: false, retry: true };
  }
  if (a.status === 200 && a.body && typeof a.body.text === "string") {
    const origin = new URL(API_BASE).origin;
    const links = (a.body.links ?? [])
      .filter((l) => typeof l?.label === "string" && typeof l?.url === "string" && safeOrigin(l.url) === origin)
      .slice(0, 3);
    return { ok: true, messageId: String(a.body.messageId ?? ""), kind: String(a.body.kind ?? "answer"), text: a.body.text, links };
  }
  // 429, 502 and 503 carry Alan's own buyer copy (contract §8).
  if (a.status === 429) return { ok: false, text: a.error ?? ALAN_FAILED, closed: false, retry: false };
  if (a.status === 503) return { ok: false, text: a.error ?? ALAN_UNAVAILABLE, closed: true, retry: false };
  if (a.status === 502) return { ok: false, text: a.error ?? ALAN_FAILED, closed: false, retry: true };
  if (a.status === 404) return { ok: false, text: ALAN_UNAVAILABLE, closed: true, retry: false };
  return { ok: false, text: ALAN_FAILED, closed: false, retry: true };
}

function safeOrigin(u: string): string | null {
  try {
    return new URL(u).origin;
  } catch {
    return null;
  }
}
