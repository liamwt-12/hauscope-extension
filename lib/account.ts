import type { CheckedHome, SavedState } from "./types";

/** What 0.5.0+ keeps on this computer, in chrome.storage.local, for the
 *  account features. Nothing here is a browsing trail: only homes the panel
 *  was opened on, kept for compare, and capped (BUILD-SPEC E6, E10 rule 3).
 *  0.4.0 never calls any of this. */

const CHECKED_KEY = "hsc:checked";
const CHECKED_MAX = 20;
const CHECKED_DAYS = 30;
const SAVED_PREFIX = "hsc:saved:";
const PENDING_KEY = "hsc:pending-saves";
const VISITOR_KEY = "hsc:visitor";

export type PendingSave = { listingId: string; listingUrl: string; reportId: string };

export async function checkedHomes(now = Date.now()): Promise<CheckedHome[]> {
  const list = ((await chrome.storage.local.get(CHECKED_KEY))[CHECKED_KEY] ?? []) as CheckedHome[];
  const cutoff = now - CHECKED_DAYS * 86_400_000;
  return list.filter((h) => h && h.checkedAt >= cutoff);
}

/** Newest first, one entry per listing, at most 20, kept 30 days. */
export async function recordChecked(home: Omit<CheckedHome, "checkedAt">, now = Date.now()): Promise<void> {
  const list = (await checkedHomes(now)).filter((h) => h.listingId !== home.listingId);
  list.unshift({ ...home, checkedAt: now });
  await chrome.storage.local.set({ [CHECKED_KEY]: list.slice(0, CHECKED_MAX) });
}

export async function savedState(listingId: string): Promise<SavedState> {
  if ((await chrome.storage.local.get(SAVED_PREFIX + listingId))[SAVED_PREFIX + listingId] === true) return "saved";
  return (await pendingSaves()).some((p) => p.listingId === listingId) ? "queued" : "none";
}

export async function markSaved(listingId: string): Promise<void> {
  await chrome.storage.local.set({ [SAVED_PREFIX + listingId]: true });
  await dropPending(listingId);
}

export async function pendingSaves(): Promise<PendingSave[]> {
  return ((await chrome.storage.local.get(PENDING_KEY))[PENDING_KEY] ?? []) as PendingSave[];
}

export async function queueSave(p: PendingSave): Promise<void> {
  const list = (await pendingSaves()).filter((x) => x.listingId !== p.listingId);
  list.push(p);
  await chrome.storage.local.set({ [PENDING_KEY]: list });
}

export async function dropPending(listingId: string): Promise<void> {
  const list = (await pendingSaves()).filter((x) => x.listingId !== listingId);
  await chrome.storage.local.set({ [PENDING_KEY]: list });
}

/** A random id for Alan's logging (contract §8), made once per install.
 *  Not linked to the person or their account. */
export async function visitorId(): Promise<string> {
  const have = (await chrome.storage.local.get(VISITOR_KEY))[VISITOR_KEY];
  if (typeof have === "string" && have.length >= 22) return have;
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const id = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  await chrome.storage.local.set({ [VISITOR_KEY]: id });
  return id;
}
