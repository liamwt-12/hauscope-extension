import { API_BASE, exchangeCode, OfflineError, serverSignOut } from "./api";
import type { AuthState, SignInResult } from "./types";

/** Sign-in for the service worker ONLY (BUILD-SPEC E4; contract §3).
 *
 *  chrome.identity.launchWebAuthFlow with a one-time code and PKCE: no
 *  password, no cookies read, no externally_connectable. The token lives in
 *  chrome.storage.local under hsc:auth (not session storage, which empties
 *  when Chrome restarts and would sign people out daily) and is read only
 *  here: the panel is told { signedIn, email }, never the token. */

const AUTH_KEY = "hsc:auth";

type StoredAuth = { token: string; email: string; expiresAt: string };

/** Remembered after a 401 or an expiry, so the panel can say "Sign in again"
 *  rather than behave as if the person had never signed in. */
const ENDED_KEY = "hsc:auth-ended";

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomB64url(n: number): string {
  return b64url(crypto.getRandomValues(new Uint8Array(n)));
}

async function s256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return b64url(new Uint8Array(digest));
}

async function readAuth(): Promise<StoredAuth | null> {
  const obj = await chrome.storage.local.get(AUTH_KEY);
  const a = obj[AUTH_KEY] as StoredAuth | undefined;
  return a && typeof a.token === "string" ? a : null;
}

/** The token, or null when there is none or it has run out (an expired one
 *  is cleared and remembered as ended). */
export async function getToken(): Promise<string | null> {
  const a = await readAuth();
  if (!a) return null;
  if (!(Date.parse(a.expiresAt) > Date.now())) {
    await endAuth();
    return null;
  }
  return a.token;
}

export async function authState(): Promise<AuthState> {
  const token = await getToken();
  const a = token ? await readAuth() : null;
  const ended = !a && (await chrome.storage.local.get(ENDED_KEY))[ENDED_KEY] === true;
  return { signedIn: !!a, email: a?.email ?? null, ended };
}

/** The server refused the token (401), or it expired: forget it. */
export async function endAuth(): Promise<void> {
  await chrome.storage.local.remove(AUTH_KEY);
  await chrome.storage.local.set({ [ENDED_KEY]: true });
}

let inFlight: Promise<SignInResult> | null = null;

/** One sign-in at a time: a second tap while the window is open joins it. */
export function signIn(): Promise<SignInResult> {
  inFlight ??= runSignIn().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function runSignIn(): Promise<SignInResult> {
  const verifier = randomB64url(32); // 43 characters
  const state = randomB64url(16); // 22 characters
  const challenge = await s256(verifier);
  const redirect = chrome.identity.getRedirectURL("cb");
  const url =
    `${API_BASE}/my/extension-link?challenge=${challenge}` +
    `&state=${state}&redirect=${encodeURIComponent(redirect)}`;

  let result: string | undefined;
  try {
    result = await chrome.identity.launchWebAuthFlow({ url, interactive: true });
  } catch {
    // The person closed the window, or the page never redirected back.
    return { ok: false, reason: "cancelled" };
  }
  if (!result || !result.startsWith(redirect)) return { ok: false, reason: "failed" };

  const back = new URL(result);
  // Checked before anything else: a response for another sign-in attempt
  // (or a forged one) is refused outright.
  if (back.searchParams.get("state") !== state) return { ok: false, reason: "failed" };
  if (back.searchParams.get("error") === "access_denied") return { ok: false, reason: "cancelled" };
  const code = back.searchParams.get("code");
  if (!code) return { ok: false, reason: "failed" };

  let answer;
  try {
    answer = await exchangeCode(code, verifier);
  } catch (err) {
    if (err instanceof OfflineError) return { ok: false, reason: "offline" };
    return { ok: false, reason: "failed" };
  }
  if (answer.status === 404 && answer.code === "off") return { ok: false, reason: "off" };
  const b = answer.body;
  if (answer.status !== 200 || !b || typeof b.token !== "string" || typeof b.email !== "string") {
    return { ok: false, reason: "failed" };
  }
  const stored: StoredAuth = { token: b.token, email: b.email, expiresAt: b.expiresAt };
  await chrome.storage.local.set({ [AUTH_KEY]: stored });
  await chrome.storage.local.remove(ENDED_KEY);
  return { ok: true, auth: await authState() };
}

/** Deletes the token whatever the server says (contract §3.6). */
export async function signOut(): Promise<AuthState> {
  const a = await readAuth();
  await chrome.storage.local.remove([AUTH_KEY, ENDED_KEY]);
  if (a) await serverSignOut(a.token).catch(() => {});
  return authState();
}
