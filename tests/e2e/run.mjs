// End-to-end run of the real extension in Chromium (BUILD-SPEC E12).
//
//   npm run test:e2e                            every release, in turn
//   E2E_RELEASE=0.5.0 node tests/e2e/run.mjs    one release
//
// Builds a test copy of the release pointed at the local stand-in
// (tests/e2e/standin.mjs, which follows docs/SERVER-CONTRACT.md and fails the
// run on any request that breaks it), loads it unpacked, and serves neutral
// stand-in pages at Rightmove URLs: the browser never contacts Rightmove or
// hauscope.com. Screenshots of every state land in $E2E_SHOTS/<release>.

import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { listingPage, searchPage } from "./fixtures.mjs";
import { createStandin } from "./standin.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const RELEASE = process.env.E2E_RELEASE ?? "0.6.0";
const ACCOUNT = RELEASE >= "0.5.0";
const ALAN = RELEASE >= "0.6.0";
const PORT = 47321;
const KEY = "e2e-test-key";
const OUT = join(ROOT, ".output", `e2e-${RELEASE}`);
const EXT = join(OUT, "chrome-mv3");
const SHOTS = join(process.env.E2E_SHOTS ?? join(ROOT, "tests", "e2e", ".shots"), RELEASE);
mkdirSync(SHOTS, { recursive: true });
console.log(`\n── Release ${RELEASE} ──`);

if (!process.env.E2E_SKIP_BUILD) {
  execSync("npx wxt build", {
    cwd: ROOT,
    stdio: ["ignore", "ignore", "inherit"],
    env: {
      ...process.env,
      HSC_RELEASE: RELEASE,
      WXT_OUT_DIR: OUT,
      VITE_API_BASE: `http://127.0.0.1:${PORT}`,
      VITE_EXTENSION_API_KEY: KEY,
    },
  });
}

const S = await createStandin({ port: PORT, key: KEY, expectVersion: ACCOUNT ? RELEASE : null }).listen();
process.on("uncaughtException", (e) => {
  console.log("CRASH:", e.message.split("\n")[0], "at", (e.stack ?? "").split("\n").find((l) => l.includes("run.mjs")) ?? "?", "\nStand-in's last requests:", JSON.stringify(S.log.slice(-12)), "\nViolations:", JSON.stringify(S.violations));
  process.exit(1);
});

// ─── Checks ───────────────────────────────────────────────────────────
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? `  — ${detail}` : ""}`);
}
/** Wait for a condition in the panel; a timeout is a failed check, not a crash. */
async function waitText(P, s, name, timeout = 10000) {
  const ok = await P.waitForFunction((x) => document.body.innerText.includes(x), s, { timeout }).then(() => true, () => false);
  if (name) check(name, ok, ok ? "" : (await P.evaluate(() => document.body.innerText)).slice(0, 300));
  return ok;
}

// ─── Browser ──────────────────────────────────────────────────────────
const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "hsc-e2e-")), {
  channel: "chromium",
  headless: !process.env.E2E_HEADED,
  viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
});

async function routeRightmove(ctx) {
  await ctx.route(/^https?:\/\/([a-z0-9-]+\.)*rightmove\.co\.uk\//, (route) => {
    const url = new URL(route.request().url());
    const m = url.pathname.match(/^\/properties\/(\d+)/);
    const html = m ? listingPage(m[1], m[1] === "100000013" ? { nextId: "100000011" } : {}) : searchPage();
    return route.fulfill({ status: 200, contentType: "text/html", body: html });
  });
}
await routeRightmove(context);

let [sw] = context.serviceWorkers();
if (!sw) sw = await context.waitForEvent("serviceworker");
const extId = new URL(sw.url()).host;
S.allowedRedirects.add(`https://${extId}.chromiumapp.org/cb`);

// Ask Chrome itself whether the install opened the welcome tab: Playwright
// can miss a tab that opened before it attached.
let welcomeTabs = 0;
for (let i = 0; i < 40 && !welcomeTabs; i++) {
  // clients.matchAll sees the extension's own pages (tabs.query hides their
  // URLs without the `tabs` permission, which we don't ask for).
  welcomeTabs = await sw.evaluate(async () =>
    (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).filter((c) => c.url.endsWith("/welcome.html")).length,
  ).catch(() => 0);
  if (!welcomeTabs) await new Promise((r) => setTimeout(r, 250));
}
check("Welcome page opens on install (bundled, no server page needed)", welcomeTabs === 1, String(welcomeTabs));
const ext = context.pages().find((p) => p.url().includes(`${extId}/welcome.html`)) ?? (await context.newPage());
if (!ext.url().includes("welcome.html")) await ext.goto(`chrome-extension://${extId}/welcome.html`);
await ext.screenshot({ path: join(SHOTS, "welcome.png"), fullPage: true });

// A real thumbnail for the stand-in: a soft neutral JPEG made here.
{
  const p = await context.newPage();
  await p.setViewportSize({ width: 320, height: 200 });
  await p.setContent('<body style="margin:0;background:linear-gradient(160deg,#dfe3dc,#c9cfc6)"></body>');
  S.thumbJpeg = await p.screenshot({ type: "jpeg", quality: 80 });
  await p.close();
}

const tabIdFor = async (url) =>
  ext.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id ?? null, url);
const storage = (keys) => ext.evaluate((k) => chrome.storage.local.get(k), keys);

async function openListing(id) {
  const page = await context.newPage();
  const url = `https://www.rightmove.co.uk/properties/${id}`;
  await page.goto(url);
  await page.waitForTimeout(400);
  return { page, url, tabId: await tabIdFor(url) };
}

async function openPanel(tabId, { reducedMotion = "no-preference", wait = true } = {}) {
  const p = await context.newPage();
  await p.setViewportSize({ width: 400, height: 900 });
  await p.emulateMedia({ reducedMotion });
  await p.goto(`chrome-extension://${extId}/sidepanel.html?tabId=${tabId}`);
  if (wait) await p.waitForFunction(() => !document.querySelector('header [role="status"]'), null, { timeout: 20000 });
  return p;
}

const text = (p) => p.evaluate(() => document.body.innerText);
const settle = (p) => p.waitForTimeout(1200);
const shot = async (p, file) => {
  await settle(p);
  await p.screenshot({ path: join(SHOTS, file), fullPage: true });
};
const SMALL_TEXT_CHECK = () => {
  const bad = [];
  for (const el of document.querySelectorAll("body *")) {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    if (el.closest(".hsc-sr-only")) continue;
    const fs = parseFloat(getComputedStyle(el).fontSize);
    const source =
      el.closest("footer > p:first-child") || el.textContent.startsWith("From ") || el.classList.contains("hs-wordmark");
    if (fs < 15 && !(fs === 13 && source)) bad.push(`${fs}px ${el.textContent.slice(0, 40)}`);
  }
  return bad;
};

// ─── 16. Manifest ─────────────────────────────────────────────────────
const manifest = JSON.parse(readFileSync(join(EXT, "manifest.json"), "utf8"));
const wantPerms = ACCOUNT ? ["storage", "sidePanel", "identity"] : ["storage", "sidePanel"];
check(`Manifest version is ${RELEASE}`, manifest.version === RELEASE, manifest.version);
check(`Manifest permissions are exactly ${wantPerms.join(" + ")}`, JSON.stringify(manifest.permissions) === JSON.stringify(wantPerms), JSON.stringify(manifest.permissions));
check(
  "Host permissions are exactly Rightmove + hauscope.com",
  JSON.stringify(manifest.host_permissions) === JSON.stringify(["*://*.rightmove.co.uk/*", "https://hauscope.com/*"]),
  JSON.stringify(manifest.host_permissions),
);
check(
  "No popup; side panel declared; no web_accessible_resources",
  !manifest.action?.default_popup && manifest.side_panel?.default_path === "sidepanel.html" && !manifest.web_accessible_resources,
);

// ─── 1. A valued listing ──────────────────────────────────────────────
const L1 = await openListing(100000001);
const opts = await ext.evaluate(async (tabId) => ({
  options: await chrome.sidePanel.getOptions({ tabId }),
  badge: await chrome.action.getBadgeText({ tabId }),
}), L1.tabId);
check("Panel enabled on a listing tab, path carries the tab id", opts.options.enabled === true && opts.options.path?.includes(`tabId=${L1.tabId}`), JSON.stringify(opts));
check("Toolbar dot on a listing tab", opts.badge === " ", JSON.stringify(opts.badge));
check("Opening a listing alone makes no analyse call (only the panel asks)", !S.hits["100000001"]);

const P1 = await openPanel(L1.tabId);
const t1 = await text(P1);
await settle(P1);
check("Fail-visible: nothing left invisible once motion settles",
  await P1.evaluate(() => [...document.querySelectorAll(".hs-rise")].every((e) => getComputedStyle(e).opacity === "1")));
await P1.screenshot({ path: join(SHOTS, "01-valued.png"), fullPage: true });
check("Valued: verdict in words", t1.includes("A little below the sales"), t1.slice(0, 200));
check("Valued: the one figure", t1.includes("£335,000"));
check("Valued: asking price and gap in words", t1.includes("£315,000") && t1.includes("£20,000 below the figure"));
check("Valued: no offer row when the server sends none", !t1.includes("Suggested opening offer"));
check("Valued: days listed, only because known", t1.includes("Listed 21 days ago"));
check("Valued: three sales, as formatted by the server",
  ["14 Example Close, Anytown", "£318,000", "£352,500", "£289,000", "Sold Mar 2026 · 0.2 miles"].every((s) => t1.includes(s)));
check("Valued: source line", t1.includes("From 6 sales recorded by HM Land Registry · High confidence"));
check("Valued: range hidden without S1", !t1.includes("Likely range"));
check("Valued: Alan's fallback opening line", t1.includes("I've read this listing and the sales nearby. Ask me anything about it."));
if (ALAN) {
  const chipButtons = await P1.$$eval('[aria-label="Ask Alan"] button', (bs) => bs.map((b) => b.textContent));
  check("Valued (0.6.0): three chips that ask Alan here", chipButtons.length === 3, JSON.stringify(chipButtons));
  check("Valued (0.6.0): a box to ask Alan anything", (await P1.$('textarea[placeholder="Ask Alan about this home"]')) !== null);
} else {
  const chipHrefs = await P1.$$eval('[aria-label="Ask Alan on Hauscope"] a', (as) => as.map((a) => a.href));
  check("Valued: three chips that open the report's Alan",
    chipHrefs.length === 3 && chipHrefs.every((h) => h.includes("/result?") && h.includes("#alan?q=")), JSON.stringify(chipHrefs));
}
const reportHref = await P1.$eval("a[href*='src=ext']:not([href*='#'])", (a) => a.href).catch(() => null);
check("Valued: 'See the full report' links to reportUrl", reportHref?.includes("src=ext"));
check("Valued: header carries the address", t1.startsWith("HAUSCOPE") && t1.includes("Example Road, Anytown"));
check("Valued: verdict focused first for screen readers", await P1.evaluate(() => document.activeElement?.tagName === "H1"));
check("Asking price drawn in the asking colour (#8a5a12)",
  await P1.evaluate(() => [...document.querySelectorAll("dd span")].some((e) => getComputedStyle(e).color === "rgb(138, 90, 18)")));
check("Verdict is not colour-coded (ink)", await P1.evaluate(() => getComputedStyle(document.querySelector("h1")).color === "rgb(23, 32, 27)"));
check("Fonts: Newsreader for the figure, DM Sans for words",
  await P1.evaluate(() => {
    const fig = [...document.querySelectorAll(".hs-num")][0];
    return getComputedStyle(fig).fontFamily.includes("Newsreader") && getComputedStyle(document.body).fontFamily.includes("DM Sans");
  }));
check("Fonts actually load from the extension",
  await P1.evaluate(async () => {
    await document.fonts.ready;
    return document.fonts.check('44px "Newsreader"') && document.fonts.check('italic 20px "Newsreader"') && document.fonts.check('700 13px "DM Sans"');
  }));
{
  const bad = await P1.evaluate(SMALL_TEXT_CHECK);
  check("No text a person reads below 15px except 13px source lines", bad.length === 0, JSON.stringify(bad));
}
check("No uppercase text-transform anywhere",
  await P1.evaluate(() => ![...document.querySelectorAll("*")].some((e) => getComputedStyle(e).textTransform === "uppercase")));
check("Exactly one analyse call for listing 1", S.hits["100000001"] === 1, JSON.stringify(S.hits));
if (ACCOUNT) {
  check("0.5.0: Save to My Hauscope offered", t1.includes("Save to My Hauscope"));
  check("0.5.0: no compare link with one home checked", !t1.includes("Compare these homes"));
}

// ─── 8. The cache ─────────────────────────────────────────────────────
await P1.reload();
await P1.waitForFunction(() => document.querySelector("h1")?.textContent.includes("below"));
check("Cache: reopening makes no second call", S.hits["100000001"] === 1, JSON.stringify(S.hits));

// ─── 13. Reduce Motion ────────────────────────────────────────────────
check("Motion on by default (rise animation)",
  await P1.evaluate(() => getComputedStyle(document.querySelector("h1")).animationName === "hs-rise"));
const PRM = await openPanel(L1.tabId, { reducedMotion: "reduce" });
check("Reduce Motion: no animation",
  await PRM.evaluate(() => [...document.querySelectorAll("*")].every((e) => getComputedStyle(e).animationName === "none")));
await PRM.close();

// ─── 7. Search page: disabled, no calls, no DOM change ────────────────
const before = JSON.stringify(S.hits);
const SP = await context.newPage();
await SP.goto("https://www.rightmove.co.uk/property-for-sale/find.html?locationIdentifier=X");
await SP.waitForTimeout(800);
const sTab = await tabIdFor(SP.url());
const sOpts = await ext.evaluate(async (tabId) => ({
  options: await chrome.sidePanel.getOptions({ tabId }),
  badge: await chrome.action.getBadgeText({ tabId }),
}), sTab);
check("Search page: panel disabled", sOpts.options.enabled === false, JSON.stringify(sOpts));
check("Search page: no toolbar dot", sOpts.badge === "");
check("Search page: no network calls", JSON.stringify(S.hits) === before);
check("Global default: panel disabled off listings", (await ext.evaluate(() => chrome.sidePanel.getOptions({}))).enabled === false);

const plain = await chromium.launch({ channel: "chromium", headless: true });
const plainCtx = await plain.newContext({ viewport: { width: 1280, height: 800 } });
await routeRightmove(plainCtx);
const domOf = (page) => page.evaluate(() => ({ html: document.documentElement.outerHTML, bodyStyle: document.body.getAttribute("style") }));
for (const [label, url, extPage] of [["listing", L1.url, L1.page], ["search", SP.url(), SP]]) {
  const pp = await plainCtx.newPage();
  await pp.goto(url);
  await pp.waitForTimeout(400);
  const a = await domOf(pp);
  const b = await domOf(extPage);
  check(`DOM untouched on the ${label} page (after the panel read it)`, a.html === b.html && a.bodyStyle === b.bodyStyle, `lengths ${a.html.length} vs ${b.html.length}`);
}
await plain.close();

// ─── States ───────────────────────────────────────────────────────────
async function state(id, file) {
  const L = await openListing(id);
  const P = await openPanel(L.tabId);
  await shot(P, file);
  const t = await text(P);
  const retry = await P.$("main button:has-text('Try again')");
  return { L, P, t, retry };
}

{
  const { t, retry } = await state(100000002, "02-no-number.png");
  check("No-number: the server's headline and sentence", t.includes("No estimate: the sales don't match this home") && t.includes("don't describe this home well enough"));
  check("No-number: no figure, no offer, no Retry", !t.includes("What the sales support") && !t.includes("Suggested opening offer") && !retry);
  check("No-number: link to the full report", t.includes("See the full report"));
  if (ACCOUNT) check("No-number: no Save (no report to save)", !t.includes("Save to My Hauscope"));
}
{
  const { t, retry } = await state(100000003, "03-letting.png");
  check("Letting: the server's sentence, no Retry", t.includes("This looks like a home to rent") && !retry);
}
{
  const { t, retry } = await state(100000004, "05-rate-limited.png");
  check("Rate limited: says so, no immediate Retry", t.includes("Too many checks just now") && !retry);
}
{
  const { P, t, retry } = await state(100000005, "05b-server.png");
  check("Server error: honest copy with Retry", t.includes("Something went wrong at our end") && !!retry);
  await retry?.click();
  await P.waitForFunction(() => !document.querySelector('header [role="status"]'));
  check("Retry really asks again", S.hits["100000005"] === 2, JSON.stringify(S.hits["100000005"]));
}
{
  const { t, retry } = await state(100000010, "04-offline.png");
  check("Offline: says so, with Retry", t.includes("Couldn't reach Hauscope") && !!retry);
}
{
  const { t, retry } = await state(100000009, "09-temporary.png");
  check("Temporary decline: server headline, with Retry", t.includes("Couldn't load the sales just now") && !!retry);
}
{
  const { t } = await state(100000008, "08-facts-200.png");
  check("Facts level (S1): no figure, no offer, no offer chip",
    !t.includes("£335,000") && !t.includes("Suggested opening offer") && !t.includes("What should I offer?") && t.includes("We don't put a figure on this home"));
}
{
  const { t } = await state(100000012, "12-well-above.png");
  check("Well above evidence: the server's headline, no gap amount, offer below asking",
    t.includes("The asking price is well above what the nearby sales support.") && !t.includes("above the figure") && t.includes("£340,000"));
  if (ACCOUNT) check("0.5.0: compare link appears from the third home", /Compare these homes \(3\)/.test(t), t.match(/Compare these homes.*/)?.[0] ?? "none");
}
if (ACCOUNT) {
  const { t } = await state(100000014, "14-range-level.png");
  check("Range level: the range is the answer, no single figure",
    t.includes("£270,000 to £310,000") && !t.includes("£290,000") && t.includes("Within the range"));
  check("Range level: offer still shown under asking", t.includes("£285,000"));
}

// Still reading after 6 seconds.
{
  const L = await openListing(100000006);
  const P = await openPanel(L.tabId, { wait: false });
  await P.waitForTimeout(1000);
  const early = await text(P);
  await P.screenshot({ path: join(SHOTS, "00-loading.png") });
  await P.waitForTimeout(5800);
  const later = await text(P);
  await P.screenshot({ path: join(SHOTS, "00b-still-reading.png") });
  check("Loading: 'Reading this listing…'", early.includes("Reading this listing…"));
  check("Still reading after 6s, no Retry", later.includes("Still reading: the sales take a moment") && !later.includes("Try again"));
  await P.waitForFunction(() => !document.querySelector('header [role="status"]'), null, { timeout: 15000 });
  check("Slow answer still lands", (await text(P)).includes("A little below the sales"));
}

// S1 fields, the range and the broker line, and its single impression.
{
  const { P, t } = await state(100000007, "07-s1-fields.png");
  check("S1: server headline preferred", t.includes("A little above what the sales nearby support"));
  check("S1: range shown", t.includes("£305,000 to £365,000") && (await P.$('[role="img"][aria-label^="Likely range £305,000 to £365,000"]')) !== null);
  check("S1: offer under asking shown", t.includes("£330,000"));
  check("S1: server's Alan line", t.includes("I've read this listing and 6 sales nearby."));
  check("Broker line in the panel", t.includes("Sam Example, Example Mortgages") && t.includes("Their page"));
  await P.waitForTimeout(1500);
  const inViewAtTop = await P.$eval('[aria-label="Your local expert"]', (el) => el.getBoundingClientRect().top < innerHeight);
  if (!inViewAtTop) check("Impression not counted while out of view", S.shown.length === 0, JSON.stringify(S.shown));
  await P.locator('[aria-label="Your local expert"]').scrollIntoViewIfNeeded();
  await P.waitForTimeout(1800);
  check("Impression counted once, after a second in view", S.shown.length === 1 && S.shown[0] === "test-token-1", JSON.stringify(S.shown));

  // 14. Keyboard only.
  await P.evaluate(() => window.scrollTo(0, 0));
  await P.evaluate(() => document.activeElement?.blur());
  const visited = [];
  for (let i = 0; i < 30; i++) {
    await P.keyboard.press("Tab");
    visited.push(await P.evaluate(() => {
      const e = document.activeElement;
      e.dataset.e2eTabbed = "1";
      const cs = getComputedStyle(e);
      return { tag: e.tagName, outline: `${cs.outlineStyle} ${cs.outlineWidth} ${cs.outlineColor}` };
    }));
  }
  const missed = await P.$$eval("a, button:not([disabled]), textarea, input:not([disabled])", (els) =>
    els.filter((e) => e.dataset.e2eTabbed !== "1").map((e) => e.textContent.trim().slice(0, 30)));
  check("Keyboard: every control reachable by Tab", missed.length === 0, JSON.stringify(missed));
  check("Keyboard: focus ring is 2px forest-700",
    visited.filter((v) => v.tag === "A").every((v) => v.outline === "solid 2px rgb(44, 74, 62)"), JSON.stringify(visited.slice(0, 3)));
}

// 6. In-page navigation between two listings.
{
  const L = await openListing(100000013);
  const P = await openPanel(L.tabId);
  await L.page.click("#next");
  await P.waitForFunction(() => document.body.innerText.includes("12 Specimen Street, Anytown") && !document.querySelector('header [role="status"]'), null, { timeout: 15000 });
  await P.waitForTimeout(800);
  check("SPA navigation: the panel refreshes to the new listing", (await text(P)).includes("12 Specimen Street, Anytown"));
  check("SPA navigation: one analyse call per listing", S.hits["100000013"] === 1 && S.hits["100000011"] === 1, JSON.stringify(S.hits));
}

// A tab with no content script (open before install): reload advice.
{
  const blankId = await ext.evaluate(async () => (await chrome.tabs.create({ url: "about:blank", active: false })).id);
  const P = await openPanel(blankId);
  await P.screenshot({ path: join(SHOTS, "10-no-receiver.png"), fullPage: true });
  check("No content script on the tab: 'Reload the listing page…'", (await text(P)).includes("Reload the listing page, then open Hauscope again"));
}

// The real side panel opens from a user gesture on a listing tab.
{
  await ext.evaluate((tabId) => {
    const b = document.createElement("button");
    b.id = "e2e-open";
    b.textContent = "open";
    b.style.cssText = "position:fixed;top:0;left:0;z-index:9";
    b.onclick = () => chrome.sidePanel.open({ tabId }).then(() => (b.dataset.ok = "1"), (e) => (b.dataset.err = String(e)));
    document.body.append(b);
  }, L1.tabId);
  await ext.bringToFront();
  await ext.click("#e2e-open");
  await ext.waitForTimeout(1500);
  const res = await ext.$eval("#e2e-open", (b) => ({ ok: b.dataset.ok, err: b.dataset.err }));
  check("chrome.sidePanel.open() succeeds on a listing tab", res.ok === "1", JSON.stringify(res));
}

// ═══ 0.5.0: sign-in, save, compare (E4–E6; contract §2–§7) ═══════════
/** Click a control in the panel that opens the sign-in window, then drive
 *  the stand-in's sign-in page as a person would. `how`: "code", "apple",
 *  "google" (sign in that way, then Link), "link" (already signed in on the
 *  site), "cancel" or "close". */
async function viaSignIn(P, selector, how) {
  const authWin = context.waitForEvent("page", { timeout: 10000 });
  await P.click(selector);
  const w = await authWin;
  await w.waitForLoadState();
  const authUrl = w.url();
  if (how === "close") {
    await w.close();
    return authUrl;
  }
  if (how === "cancel") {
    if (await w.$("#send")) {
      await w.click("#send");
      await w.waitForSelector("#cancel");
    }
    await w.click("#cancel");
    return authUrl;
  }
  if (how === "code") await w.click("#send");
  if (how === "apple") await w.click("#apple");
  if (how === "google") await w.click("#google");
  await w.waitForSelector("#link");
  await w.click("#link");
  return authUrl;
}

const authState = () => ext.evaluate(() => chrome.runtime.sendMessage({ type: "AUTH_STATE" }));
const savedCount = () => [...S.saved.values()].reduce((n, m) => n + m.size, 0);

if (ACCOUNT) {
  const LS = await openListing(100000001);
  let P = await openPanel(LS.tabId);

  // E5: tap Save signed out → sign in (6-digit code) → the save completes.
  const authUrl = await viaSignIn(P, "button:has-text('Save to My Hauscope')", "code");
  await waitText(P, "Saved to My Hauscope ✓", "Save signed out: sign-in (code), then the save completes", 15000);
  const u = new URL(authUrl);
  check("Sign-in opens /my/extension-link with challenge, state and the chromiumapp redirect",
    u.pathname === "/my/extension-link" && u.searchParams.get("challenge")?.length === 43 && u.searchParams.get("redirect") === `https://${extId}.chromiumapp.org/cb`, authUrl);
  check("Saved: 'Open My Hauscope ›' link", (await P.$("a:has-text('Open My Hauscope')")) !== null);
  check("Server holds exactly one save", savedCount() === 1, String(savedCount()));
  check("Signed-in line shows the email", (await text(P)).includes("Signed in as person@example.com"));
  await shot(P, "20-saved.png");

  // The token stays in the service worker (E4.6, E11).
  const st = await authState();
  check("AUTH_STATE gives the panel no token", JSON.stringify(Object.keys(st).sort()) === JSON.stringify(["email", "ended", "signedIn"]), JSON.stringify(st));
  check("No token in the panel's DOM", !(await P.evaluate(() => document.documentElement.outerHTML.includes("ext:v1."))));
  const stored = (await storage("hsc:auth"))["hsc:auth"];
  check("Token kept in storage.local, 30 days", stored?.token?.startsWith("ext:v1.") && Math.abs(Date.parse(stored.expiresAt) - Date.now() - 30 * 86400000) < 120000);

  // Save again: "In your homes".
  await P.reload();
  await waitText(P, "In your homes ✓", "Save again: 'In your homes ✓'");
  await ext.evaluate(() => chrome.storage.local.remove("hsc:saved:100000001"));
  await P.reload();
  await P.waitForSelector("button:has-text('Save to My Hauscope')");
  await P.click("button:has-text('Save to My Hauscope')");
  await waitText(P, "In your homes ✓", "Server says alreadySaved: 'In your homes ✓'");

  // 429, 5xx with Retry, offline queue, switched off.
  const L11 = await openListing(100000011);
  P = await openPanel(L11.tabId);
  S.forceNext.set("/api/extension/save", [{ status: 429, body: { error: "slow down", code: "rate_limited" } }]);
  await P.click("button:has-text('Save to My Hauscope')");
  await waitText(P, "That's a lot at once. Try again in a minute.");
  check("Save 429: 'That's a lot at once', no Retry", !(await P.$("main button:has-text('Try again')")));
  await P.reload();
  await P.waitForSelector("button:has-text('Save to My Hauscope')");
  S.forceNext.set("/api/extension/save", [{ status: 500, body: { error: "boom", code: "server" } }]);
  await P.click("button:has-text('Save to My Hauscope')");
  await waitText(P, "Couldn't save just now");
  check("Save 5xx: 'Couldn't save just now' with Retry", !!(await P.$("main button:has-text('Try again')")));
  await P.click("main button:has-text('Try again')");
  await waitText(P, "Saved to My Hauscope ✓", "Save Retry completes it");

  const L14 = await openListing(100000014);
  P = await openPanel(L14.tabId);
  S.offline.add("/api/extension/save");
  await P.click("button:has-text('Save to My Hauscope')");
  await waitText(P, "You're offline. We'll save it when you're back.", "Save offline: 'You're offline. We'll save it when you're back.'");
  check("Save offline: queued locally", ((await storage("hsc:pending-saves"))["hsc:pending-saves"] ?? []).length === 1);
  await shot(P, "21-offline-queued.png");
  S.offline.delete("/api/extension/save");
  await P.reload(); // the panel opening again flushes the queue (no timers)
  let flushed = false;
  for (let i = 0; i < 40 && !flushed; i++) {
    flushed = ((await storage("hsc:pending-saves"))["hsc:pending-saves"] ?? []).length === 0 && savedCount() === 3;
    if (!flushed) await P.waitForTimeout(250);
  }
  check("Queued save goes when the panel next opens", flushed, String(savedCount()));
  await P.reload();
  await waitText(P, "In your homes ✓", "…and the panel then says 'In your homes ✓'");

  S.switches.save = false;
  await ext.evaluate(() => chrome.storage.local.remove("hsc:saved:100000014"));
  await P.reload();
  await P.waitForSelector("button:has-text('Save to My Hauscope')");
  await P.click("button:has-text('Save to My Hauscope')");
  await waitText(P, "Saving isn't available yet.", "Save switched off on the server: 'Saving isn't available yet.'");
  S.switches.save = true;

  // E11: "sign out everywhere" on the site ends the token (next call 401).
  // (a) The panel is already open when it happens: Save gets the 401.
  const L7 = await openListing(100000007);
  P = await openPanel(L7.tabId);
  await settle(P);
  S.bumpEpoch([...S.users.keys()][0]);
  await P.click("button:has-text('Save to My Hauscope')");
  await waitText(P, "Your sign-in has ended", "Signed out everywhere, panel open: Save gets 401, says the sign-in has ended");
  check("…the token is dropped", !(await storage("hsc:auth"))["hsc:auth"]);
  check("…and the panel offers 'Sign in again to save'", (await text(P)).includes("Sign in again to save"));
  await shot(P, "22-sign-in-again.png");
  await viaSignIn(P, "main button:has-text('Sign in again to save')", "link");
  await waitText(P, "Saved to My Hauscope ✓", "Sign in again, then the save completes", 15000);
  // (b) A panel opened afterwards notices at once, before any tap.
  S.bumpEpoch([...S.users.keys()][0]);
  const L8 = await openListing(100000008);
  P = await openPanel(L8.tabId);
  await waitText(P, "Your sign-in has ended", "Signed out everywhere, new panel: says so before any tap");
  check("…with 'Sign in again to save' on the button", (await text(P)).includes("Sign in again to save"));
  await viaSignIn(P, "main button:has-text('Sign in again to save')", "link");
  await waitText(P, "Saved to My Hauscope ✓", undefined, 15000);

  // A token past its expiry is not used.
  await ext.evaluate(async () => {
    const a = (await chrome.storage.local.get("hsc:auth"))["hsc:auth"];
    await chrome.storage.local.set({ "hsc:auth": { ...a, expiresAt: new Date(Date.now() - 1000).toISOString() } });
  });
  const exp = await authState();
  check("Expired token: signed out, 'ended'", exp.signedIn === false && exp.ended === true, JSON.stringify(exp));

  // Close, cancel and a forged state are all refused cleanly.
  const L12 = await openListing(100000012);
  P = await openPanel(L12.tabId);
  S.signedInAs = null;
  await viaSignIn(P, "main button:has-text('Sign in again to save')", "close");
  await P.waitForFunction(() => !document.body.innerText.includes("Waiting for sign-in"), null, { timeout: 10000 });
  check("Sign-in window closed: back to the button, no error", !(await text(P)).includes("Couldn't") && (await text(P)).includes("Sign in again to save"));
  await viaSignIn(P, "main button:has-text('Sign in again to save')", "cancel");
  await P.waitForFunction(() => !document.body.innerText.includes("Waiting for sign-in"), null, { timeout: 10000 });
  check("Sign-in cancelled: back to the button, no error", !(await text(P)).includes("Couldn't") && !(await storage("hsc:auth"))["hsc:auth"]);
  S.tamperState = true;
  const exchangesBefore = S.exchangeAttempts.length;
  await viaSignIn(P, "main button:has-text('Sign in again to save')", "link");
  await waitText(P, "Couldn't save just now");
  check("State mismatch: rejected before any exchange", S.exchangeAttempts.length === exchangesBefore && !(await storage("hsc:auth"))["hsc:auth"]);
  S.tamperState = false;

  // Apple and Google come back the same way.
  S.signedInAs = null;
  await P.reload();
  await P.waitForSelector("main button:has-text('Sign in again to save')");
  await viaSignIn(P, "main button:has-text('Sign in again to save')", "apple");
  await waitText(P, "Signed in as apple-person@example.com", "Sign-in with Apple", 15000);
  await P.click("footer button:has-text('Sign out')");
  await P.waitForFunction(() => !document.body.innerText.includes("Signed in as"));
  check("Sign out: token deleted, server told", !(await storage("hsc:auth"))["hsc:auth"] && S.count("POST", "/api/extension/auth/sign-out") >= 1);
  S.signedInAs = null;
  await ext.evaluate(() => chrome.storage.local.remove("hsc:saved:100000012"));
  await P.reload();
  await P.waitForSelector("main button:has-text('Save to My Hauscope')");
  await viaSignIn(P, "main button:has-text('Save to My Hauscope')", "google");
  await waitText(P, "Signed in as google-person@example.com", "Sign-in with Google", 15000);

  // E6: compare.
  await P.reload();
  await P.waitForSelector("button:has-text('Compare these homes')");
  const n = Number((await text(P)).match(/Compare these homes \((\d+)\)/)?.[1]);
  const ids = new Set(((await storage("hsc:checked"))["hsc:checked"] ?? []).map((h) => h.listingId));
  check("Compare count = distinct homes checked or saved", n >= 3 && n === ids.size, `${n} vs ${ids.size}`);
  await P.click("button:has-text('Compare these homes')");
  await P.waitForSelector("fieldset input[type=checkbox]");
  const boxes = await P.$$eval("fieldset input[type=checkbox]", (bs) => bs.map((b) => ({ on: b.checked, off: b.disabled })));
  check("Compare: newest 4 ticked, the rest locked at 4", boxes.filter((b) => b.on).length === 4 && boxes.filter((b) => !b.on).every((b) => b.off));
  await shot(P, "23-compare-pick.png");
  await P.click("button:has-text('Compare 4 homes')");
  await P.waitForSelector("main ul li");
  await P.waitForTimeout(800);
  const cards = await P.$$eval("main ul li", (ls) => ls.map((l) => l.innerText));
  const thumbs = await P.$$eval("main ul li img", (is) => is.filter((i) => i.complete && i.naturalWidth > 0).length);
  check("Compare: four cards from our reports", cards.length === 4, String(cards.length));
  check("Compare: gaps in words", cards.every((c) => /(above|below) the (sales|range)|In line|Within the range|No figure/.test(c)), JSON.stringify(cards.map((c) => c.slice(0, 60))));
  check("Compare: Street View thumbnails via our server", thumbs === 4, String(thumbs));
  check("Compare: no offer at or above asking", await P.evaluate(() => {
    const num = (s) => Number(s.replace(/[^0-9]/g, ""));
    return [...document.querySelectorAll("main ul li")].every((li) => {
      const t = li.innerText;
      const ask = t.match(/Asking price\s+(£[\d,]+)/)?.[1];
      const off = t.match(/Suggested opening offer\s+(£[\d,]+)/)?.[1];
      return !off || num(off) < num(ask);
    });
  }));
  check("Compare: no verdict colours (gap words in ink-2)", await P.evaluate(() =>
    [...document.querySelectorAll("main ul li p")].every((p) => ["rgb(61, 67, 62)", "rgb(23, 32, 27)"].includes(getComputedStyle(p).color))));
  await shot(P, "24-compare-result.png");

  // Compare refusals.
  await P.click("button:has-text('Back to this home')");
  await P.waitForSelector("button:has-text('Compare these homes')");
  S.offline.add("/api/extension/compare");
  await P.click("button:has-text('Compare these homes')");
  await P.waitForSelector("button:has-text('Compare 4 homes')");
  await P.click("button:has-text('Compare 4 homes')");
  await waitText(P, "Couldn't reach Hauscope");
  check("Compare offline: says so, with Try again", !!(await P.$("main button:has-text('Try again')")));
  S.offline.delete("/api/extension/compare");
  await P.click("main button:has-text('Try again')");
  check("Compare Try again works", await P.waitForSelector("main ul li").then(() => true, () => false));
  await P.click("button:has-text('Back to this home')");
  await P.waitForSelector("button:has-text('Compare these homes')");
  S.forceNext.set("/api/extension/compare", [{ status: 401, body: { error: "x", code: "unauthorised" } }]);
  await P.click("button:has-text('Compare these homes')");
  await P.waitForSelector("button:has-text('Compare 4 homes')");
  await P.click("button:has-text('Compare 4 homes')");
  await waitText(P, "Sign in again to compare these homes");
  check("Compare 401: token dropped, 'Sign in again'", !(await storage("hsc:auth"))["hsc:auth"]);

  // Signed out: compare asks for sign-in first.
  await P.click("button:has-text('Back to this home')");
  await P.waitForSelector("button:has-text('Compare these homes')");
  await P.click("button:has-text('Compare these homes')");
  await P.waitForSelector("button:has-text('Sign in to compare')");
  await shot(P, "25-compare-sign-in.png");
  await viaSignIn(P, "button:has-text('Sign in to compare')", "link");
  check("Compare signed out: sign in first, then the homes",
    await P.waitForSelector("fieldset input[type=checkbox]", { timeout: 15000 }).then(() => true, () => false));

  // reportId null: no Save, no compare, chips open the report (0.4.0's panel).
  S.nullReportFor.add("100000016");
  S.alias["100000016"] = 100000001;
  const L16 = await openListing(100000016);
  P = await openPanel(L16.tabId);
  const t16 = await text(P);
  check("reportId null: no Save, no compare", !t16.includes("Save to My Hauscope") && !t16.includes("Compare these homes"));
  check("reportId null: chips open the report", (await P.$$eval('[aria-label="Ask Alan on Hauscope"] a', (as) => as.length)) === 3);
  check("reportId null: not recorded for compare", !((await storage("hsc:checked"))["hsc:checked"] ?? []).some((h) => h.listingId === "100000016"));
}

// ═══ 0.6.0: Alan in the panel (contract §8) ═════════════════════════
if (ALAN) {
  const LA = await openListing(100000001);
  const P = await openPanel(LA.tabId);
  await P.click('[aria-label="Ask Alan"] button:has-text("What should I offer?")');
  await P.waitForFunction(() => document.querySelectorAll('[role="log"] > div').length >= 1, null, { timeout: 10000 });
  const log = await P.$eval('[role="log"]', (l) => l.innerText);
  check("Alan: a chip asks here, and the answer arrives in the panel", log.includes("What should I offer?") && log.includes("already below what similar homes fetched"));
  check("Alan: paragraphs kept", (await P.$$eval('[role="log"] > div > p', (ps) => ps.length)) === 2);
  const links = await P.$$eval('[role="log"] a', (as) => as.map((a) => a.href));
  check("Alan: links only to our own site (other origins dropped)", links.length === 1 && links[0].startsWith(S.base), JSON.stringify(links));
  check("Alan: chips give way once a question is asked", !(await P.$('[aria-label="Ask Alan"]')));
  check("Alan: the conversation is a live region", (await P.$('[role="log"][aria-live="polite"]')) !== null);
  check("Alan: signed-in requests carry the token", S.alanAsked.at(-1)?.signedIn === true);
  await P.fill("textarea", "How many sales are behind it?");
  await P.keyboard.press("Enter");
  await waitText(P, "question 2");
  check("Alan: a typed question, Enter sends it, history goes with it", S.alanAsked.at(-1).history.length === 2 && S.alanAsked.at(-1).history[1].role === "alan");
  check("Alan: one conversation id per listing", new Set(S.alanAsked.slice(-2).map((a) => a.conversationId)).size === 1);
  check("Alan: question box capped at 500", (await P.$eval("textarea", (t) => t.maxLength)) === 500);
  await shot(P, "30-alan-answers.png");

  await P.fill("textarea", "Are you busy?");
  await P.click("form button[type=submit]");
  await waitText(P, "You've asked a lot in a short time.");
  check("Alan 429: Alan's own words, no Try again", !(await P.$('[role="log"] button:has-text("Try again")')));

  S.offline.add("/api/extension/alan");
  await P.fill("textarea", "What about the survey?");
  await P.click("form button[type=submit]");
  await waitText(P, "Couldn't reach Hauscope. Check your connection.");
  S.offline.delete("/api/extension/alan");
  const askedBefore = S.alanAsked.length;
  await P.click('[role="log"] button:has-text("Try again")');
  await waitText(P, "question 3");
  const lastAsk = S.alanAsked.at(-1);
  check("Alan offline: Try again sends the question once, history without the failed turn",
    S.alanAsked.length === askedBefore + 1 && lastAsk.question === "What about the survey?" && !lastAsk.history.some((t) => t.text === "What about the survey?"),
    JSON.stringify(lastAsk?.history?.map((t) => t.text.slice(0, 20))));

  await P.fill("textarea", "Glitch please");
  await P.click("form button[type=submit]");
  await waitText(P, "That didn't work. Try again in a moment.");
  check("Alan 502: Alan's own words, with Try again", !!(await P.$('[role="log"] button:has-text("Try again")')));

  await P.fill("textarea", "Have a rest");
  await P.click("form button[type=submit]");
  await waitText(P, "Alan is having a rest.");
  check("Alan 503: Alan's own words, the box closes, the report offered",
    !(await P.$("textarea")) && (await P.$('[role="log"] a:has-text("Open the full report")')) !== null);
  await shot(P, "31-alan-resting.png");

  // Signed out, Alan still answers (the token is optional).
  await ext.evaluate(() => chrome.runtime.sendMessage({ type: "SIGN_OUT" }));
  const LB = await openListing(100000011);
  const PB = await openPanel(LB.tabId);
  await PB.click('[aria-label="Ask Alan"] button:has-text("Is the asking price fair?")');
  await PB.waitForFunction(() => document.querySelectorAll('[role="log"] > div').length >= 1, null, { timeout: 10000 });
  check("Alan answers signed out, without a token", S.alanAsked.at(-1).signedIn === false);
  const bad = await PB.evaluate(SMALL_TEXT_CHECK);
  check("0.6.0 surfaces: no text below 15px except sources", bad.length === 0, JSON.stringify(bad));
}

// ─── 17. Bundle: no remote code, fonts self-hosted, no retired palette ──
function walk(d) {
  return readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
}
const files = walk(EXT).filter((f) => /\.(js|css|html)$/.test(f));
const all = files.map((f) => readFileSync(f, "utf8")).join("\n");
check("Bundle: no remote scripts or stylesheets", !/<script[^>]+src=["']https?:|<link[^>]+href=["']https?:|@import\s+url\(["']?https?:/i.test(all));
check("Bundle: no Google Fonts or font CDN", !/fonts\.(googleapis|gstatic)\.com/.test(all));
check("Bundle: no eval / new Function", !/\beval\(|new Function\(/.test(all));
check("Bundle: no Cormorant, gold #c8963e, muted #9a9a8e or retired mint #6ee7b7", !/cormorant|#c8963e|#9a9a8e|#6ee7b7/i.test(all));
check("Bundle: no uppercase utility", !/text-transform:\s*uppercase/.test(all));
check("Content script carries no bar, React or stylesheet",
  !/createRoot|hauscope-root|attachShadow/.test(readFileSync(join(EXT, "content-scripts", "content.js"), "utf8")));
check(`Bundle carries ${ACCOUNT ? "" : "no "}sign-in code`, /extension-link/.test(all) === ACCOUNT);
check(`Bundle carries ${ALAN ? "" : "no "}in-panel Alan`, /\/api\/extension\/alan/.test(all) === ALAN);
check("No request broke the server contract", S.violations.length === 0, JSON.stringify(S.violations.slice(0, 5)));

await context.close();
await S.close();

const failed = results.filter((r) => !r.ok);
if (failed.length) console.log("Stand-in's last requests:", JSON.stringify(S.log.slice(-12)));
console.log(`\n${RELEASE}: ${results.length - failed.length}/${results.length} passed. Screenshots: ${SHOTS}`);
process.exit(failed.length ? 1 : 0);
