// End-to-end run of the real extension in Chromium (BUILD-SPEC E12).
//
//   npm run test:e2e
//
// Builds a test copy pointed at a local mock API (same response shapes as the
// server), loads it unpacked, and serves neutral stand-in pages at Rightmove
// URLs, so the browser never contacts Rightmove or hauscope.com.
// Screenshots of every state land in $E2E_SHOTS (default: tests/e2e/.shots).

import { chromium } from "playwright";
import http from "node:http";
import { execSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { listingPage, searchPage, SCENARIOS } from "./fixtures.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PORT = 47321;
const KEY = "e2e-test-key";
const OUT = join(ROOT, ".output", "e2e");
const EXT = join(OUT, "chrome-mv3");
const SHOTS = process.env.E2E_SHOTS ?? join(ROOT, "tests", "e2e", ".shots");
mkdirSync(SHOTS, { recursive: true });

// ─── Build the test copy ──────────────────────────────────────────────
if (!process.env.E2E_SKIP_BUILD) {
  execSync("npx wxt build", {
    cwd: ROOT,
    stdio: "inherit",
    env: {
      ...process.env,
      WXT_OUT_DIR: OUT,
      VITE_API_BASE: `http://127.0.0.1:${PORT}`,
      VITE_EXTENSION_API_KEY: KEY,
    },
  });
}

// ─── Mock API ─────────────────────────────────────────────────────────
const hits = {}; // listingId → analyse calls
const shown = []; // tokens posted to /shown
const badKeys = [];
const server = http.createServer((req, res) => {
  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "content-type, x-hauscope-extension-key",
    "Access-Control-Allow-Methods": "POST",
  };
  if (req.method === "OPTIONS") {
    res.writeHead(204, cors).end();
    return;
  }
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    if (req.headers["x-hauscope-extension-key"] !== KEY) badKeys.push(req.url);
    const body = raw ? JSON.parse(raw) : {};
    if (req.url === "/api/extension/shown") {
      shown.push(body.token);
      res.writeHead(200, { ...cors, "Content-Type": "application/json" }).end('{"recorded":true}');
      return;
    }
    if (req.url !== "/api/extension/analyse") {
      res.writeHead(404, cors).end();
      return;
    }
    hits[body.listingId] = (hits[body.listingId] ?? 0) + 1;
    const sc = SCENARIOS[body.listingId] ?? (body.listingId === "100000013" ? SCENARIOS[100000001] : null);
    if (!sc) {
      res.writeHead(422, { ...cors, "Content-Type": "application/json" }).end('{"error":"unknown"}');
      return;
    }
    if (sc.drop) {
      req.socket.destroy();
      return;
    }
    setTimeout(() => {
      res
        .writeHead(sc.status, { ...cors, "Content-Type": "application/json" })
        .end(JSON.stringify(sc.body(body.url)));
    }, sc.delayMs ?? 150);
  });
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

// ─── Checks ───────────────────────────────────────────────────────────
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? `  — ${detail}` : ""}`);
}

// ─── Browser ──────────────────────────────────────────────────────────
const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "hsc-e2e-")), {
  channel: "chromium",
  headless: process.env.E2E_HEADED ? false : true,
  viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
});

async function routeRightmove(ctx) {
  await ctx.route(/^https?:\/\/([a-z0-9-]+\.)*rightmove\.co\.uk\//, (route) => {
    const url = new URL(route.request().url());
    const m = url.pathname.match(/^\/properties\/(\d+)/);
    const html = m
      ? listingPage(m[1], m[1] === "100000013" ? { nextId: "100000011" } : {})
      : searchPage();
    return route.fulfill({ status: 200, contentType: "text/html", body: html });
  });
}
await routeRightmove(context);

let [sw] = context.serviceWorkers();
if (!sw) sw = await context.waitForEvent("serviceworker");
const extId = new URL(sw.url()).host;

// The welcome page opens itself on install.
let welcome;
for (let i = 0; i < 40 && !welcome; i++) {
  welcome = context.pages().find((p) => p.url().includes(`${extId}/welcome.html`));
  if (!welcome) await new Promise((r) => setTimeout(r, 250));
}
check("Welcome page opens on install (bundled, no server page needed)", !!welcome);
const ext = welcome ?? (await context.newPage());
if (!welcome) await ext.goto(`chrome-extension://${extId}/welcome.html`);
await ext.screenshot({ path: join(SHOTS, "welcome.png"), fullPage: true });

const tabIdFor = async (url) =>
  ext.evaluate(async (u) => {
    const tabs = await chrome.tabs.query({});
    return tabs.find((t) => t.url === u)?.id ?? null;
  }, url);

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
  if (wait) await p.waitForFunction(() => !document.querySelector('[role="status"]'), null, { timeout: 20000 });
  return p;
}

const text = (p) => p.evaluate(() => document.body.innerText);
/** Wait for the rise-in animations to finish, so screenshots show the panel
 *  as a person sees it a moment after it opens. */
const settle = (p) => p.waitForTimeout(1200);

// ─── 16. Manifest ─────────────────────────────────────────────────────
const manifest = JSON.parse(readFileSync(join(EXT, "manifest.json"), "utf8"));
check(
  "Manifest permissions are exactly storage + sidePanel",
  JSON.stringify(manifest.permissions) === JSON.stringify(["storage", "sidePanel"]),
  JSON.stringify(manifest.permissions),
);
check(
  "Host permissions are exactly Rightmove + hauscope.com",
  JSON.stringify(manifest.host_permissions) === JSON.stringify(["*://*.rightmove.co.uk/*", "https://hauscope.com/*"]),
  JSON.stringify(manifest.host_permissions),
);
check("No popup; side panel declared; no web_accessible_resources",
  !manifest.action?.default_popup && manifest.side_panel?.default_path === "sidepanel.html" && !manifest.web_accessible_resources);

// ─── 1. A valued listing ──────────────────────────────────────────────
const L1 = await openListing(100000001);
const opts = await ext.evaluate(async (tabId) => ({
  options: await chrome.sidePanel.getOptions({ tabId }),
  badge: await chrome.action.getBadgeText({ tabId }),
}), L1.tabId);
check("Panel enabled on a listing tab, path carries the tab id",
  opts.options.enabled === true && opts.options.path?.includes(`tabId=${L1.tabId}`), JSON.stringify(opts));
check("Toolbar dot on a listing tab", opts.badge === " ", JSON.stringify(opts.badge));
check("Opening a listing alone makes no analyse call (only the panel asks)", !hits["100000001"]);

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
const chipHrefs = await P1.$$eval('[aria-label="Ask Alan on Hauscope"] a', (as) => as.map((a) => a.href));
check("Valued: three chips that open the report's Alan",
  chipHrefs.length === 3 && chipHrefs.every((h) => h.startsWith("https://hauscope.com/result?") && h.includes("#alan?q=")), JSON.stringify(chipHrefs));
const reportHref = await P1.$eval("a[href*='src=ext']:not([href*='#'])", (a) => a.href).catch(() => null);
check("Valued: 'See the full report' links to reportUrl", reportHref?.includes("src=ext"));
check("Valued: header carries the address", t1.startsWith("HAUSCOPE") && t1.includes("Example Road, Anytown"));
check("Valued: verdict focused first for screen readers",
  await P1.evaluate(() => document.activeElement?.tagName === "H1"));
check("Asking price drawn in the asking colour (#8a5a12)",
  await P1.evaluate(() => [...document.querySelectorAll("dd span")].some((e) => getComputedStyle(e).color === "rgb(138, 90, 18)")));
check("Verdict is not colour-coded (ink)",
  await P1.evaluate(() => getComputedStyle(document.querySelector("h1")).color === "rgb(23, 32, 27)"));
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
check("No text a person reads below 15px except 13px source lines",
  await P1.evaluate(() => {
    const bad = [];
    for (const el of document.querySelectorAll("body *")) {
      if (!el.childNodes.length || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs < 15 && !(fs === 13 && (el.closest("footer") || el.textContent.startsWith("From ") || el.classList.contains("hs-wordmark")))) bad.push(`${fs}px ${el.textContent.slice(0, 30)}`);
    }
    return bad.length === 0 || bad;
  }) === true);
check("No uppercase text-transform anywhere",
  await P1.evaluate(() => ![...document.querySelectorAll("*")].some((e) => getComputedStyle(e).textTransform === "uppercase")));
check("Exactly one analyse call for listing 1", hits["100000001"] === 1, JSON.stringify(hits));

// ─── 8. The cache ─────────────────────────────────────────────────────
await P1.reload();
await P1.waitForFunction(() => document.querySelector("h1")?.textContent.includes("below"));
check("Cache: reopening makes no second call", hits["100000001"] === 1, JSON.stringify(hits));

// ─── 13. Reduce Motion ────────────────────────────────────────────────
check("Motion on by default (rise animation)",
  await P1.evaluate(() => getComputedStyle(document.querySelector("h1")).animationName === "hs-rise"));
const PRM = await openPanel(L1.tabId, { reducedMotion: "reduce" });
check("Reduce Motion: no animation",
  await PRM.evaluate(() => [...document.querySelectorAll("*")].every((e) => getComputedStyle(e).animationName === "none")));
await PRM.close();

// ─── 7. Search page: disabled, no calls, no DOM change ────────────────
const before = JSON.stringify(hits);
const S = await context.newPage();
await S.goto("https://www.rightmove.co.uk/property-for-sale/find.html?locationIdentifier=X");
await S.waitForTimeout(800);
const sTab = await tabIdFor(S.url());
const sOpts = await ext.evaluate(async (tabId) => ({
  options: await chrome.sidePanel.getOptions({ tabId }),
  badge: await chrome.action.getBadgeText({ tabId }),
}), sTab);
check("Search page: panel disabled", sOpts.options.enabled === false, JSON.stringify(sOpts));
check("Search page: no toolbar dot", sOpts.badge === "");
check("Search page: no network calls", JSON.stringify(hits) === before);
check("Global default: panel disabled off listings",
  (await ext.evaluate(() => chrome.sidePanel.getOptions({}))).enabled === false);

// DOM untouched (listing and search), against the same pages with no extension.
const plain = await chromium.launch({ channel: "chromium", headless: true });
const plainCtx = await plain.newContext({ viewport: { width: 1280, height: 800 } });
await routeRightmove(plainCtx);
async function domOf(page) {
  return page.evaluate(() => ({ html: document.documentElement.outerHTML, bodyStyle: document.body.getAttribute("style") }));
}
for (const [label, url, extPage] of [["listing", L1.url, L1.page], ["search", S.url(), S]]) {
  const pp = await plainCtx.newPage();
  await pp.goto(url);
  await pp.waitForTimeout(400);
  const a = await domOf(pp);
  const b = await domOf(extPage);
  check(`DOM untouched on the ${label} page (after the panel read it)`, a.html === b.html && a.bodyStyle === b.bodyStyle,
    `lengths ${a.html.length} vs ${b.html.length}`);
}
await plain.close();

// ─── States ───────────────────────────────────────────────────────────
async function state(id, file) {
  const L = await openListing(id);
  const P = await openPanel(L.tabId);
  const t = await text(P);
  await settle(P);
  await P.screenshot({ path: join(SHOTS, file), fullPage: true });
  const retry = await P.$("button:has-text('Try again')");
  return { L, P, t, retry };
}

{
  const { t, retry } = await state(100000002, "02-no-number.png");
  check("No-number: the server's headline and sentence", t.includes("No estimate: the sales don't match this home") && t.includes("don't describe this home well enough"));
  check("No-number: no figure, no offer, no Retry", !t.includes("What the sales support") && !t.includes("Suggested opening offer") && !retry);
  check("No-number: link to the full report", t.includes("See the full report"));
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
  await P.waitForFunction(() => !document.querySelector('[role="status"]'));
  check("Retry really asks again", hits["100000005"] === 2, JSON.stringify(hits["100000005"]));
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
  await P.waitForFunction(() => !document.querySelector('[role="status"]'), null, { timeout: 15000 });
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
  if (!inViewAtTop) check("Impression not counted while out of view", shown.length === 0, JSON.stringify(shown));
  await P.locator('[aria-label="Your local expert"]').scrollIntoViewIfNeeded();
  await P.waitForTimeout(1800);
  check("Impression counted once, after a second in view", shown.length === 1 && shown[0] === "test-token-1", JSON.stringify(shown));

  // 14. Keyboard only.
  await P.evaluate(() => window.scrollTo(0, 0));
  await P.evaluate(() => document.activeElement?.blur());
  const visited = [];
  for (let i = 0; i < 12; i++) {
    await P.keyboard.press("Tab");
    visited.push(await P.evaluate(() => {
      const e = document.activeElement;
      const cs = getComputedStyle(e);
      return { tag: e.tagName, text: e.textContent.trim().slice(0, 30), outline: `${cs.outlineStyle} ${cs.outlineWidth} ${cs.outlineColor}` };
    }));
  }
  const focusables = await P.$$eval("a, button", (els) => els.length);
  const reached = new Set(visited.filter((v) => v.tag === "A" || v.tag === "BUTTON").map((v) => v.text)).size;
  check("Keyboard: every control reachable by Tab", reached === focusables, `${reached}/${focusables}`);
  check("Keyboard: focus ring is 2px forest-700",
    visited.filter((v) => v.tag === "A").every((v) => v.outline === "solid 2px rgb(44, 74, 62)"), JSON.stringify(visited.slice(0, 3)));
}

// 6. In-page navigation between two listings.
{
  const L = await openListing(100000013);
  const P = await openPanel(L.tabId);
  await L.page.click("#next");
  await P.waitForFunction(() => document.body.innerText.includes("7 Sample Way, Anytown") && !document.querySelector('[role="status"]'), null, { timeout: 15000 });
  await P.waitForTimeout(800);
  check("SPA navigation: the panel refreshes to the new listing", (await text(P)).includes("7 Sample Way, Anytown"));
  check("SPA navigation: one analyse call per listing", hits["100000013"] === 1 && hits["100000011"] === 1, JSON.stringify(hits));
}

// A tab with no content script (open before install): reload advice.
{
  // A blank tab has no content script, exactly like a Rightmove tab opened
  // before Hauscope was installed: sendMessage finds no receiver.
  const blankId = await ext.evaluate(async () => (await chrome.tabs.create({ url: "about:blank", active: false })).id);
  const P = await openPanel(blankId);
  await P.screenshot({ path: join(SHOTS, "10-no-receiver.png"), fullPage: true });
  check("No content script on the tab: 'Reload the listing page…'", (await text(P)).includes("Reload the listing page, then open Hauscope again"));
}

// The real side panel opens from a user gesture on a listing tab.
{
  await L1.page.bringToFront();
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

// ─── 17. Bundle: no remote code, fonts self-hosted, no retired palette ──
function walk(d) {
  return readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
}
const files = walk(EXT).filter((f) => /\.(js|css|html)$/.test(f));
const all = files.map((f) => readFileSync(f, "utf8")).join("\n");
check("Bundle: no remote scripts or stylesheets", !/<script[^>]+src=["']https?:|<link[^>]+href=["']https?:|@import\s+url\(["']?https?:/i.test(all));
check("Bundle: no Google Fonts or font CDN", !/fonts\.(googleapis|gstatic)\.com/.test(all));
check("Bundle: no eval / new Function", !/\beval\(|new Function\(/.test(all.replace(/react-dom[\s\S]{0,0}/, "")));
check("Bundle: no Cormorant, gold #c8963e, muted #9a9a8e or retired mint #6ee7b7",
  !/cormorant|#c8963e|#9a9a8e|#6ee7b7/i.test(all));
check("Bundle: no uppercase utility", !/text-transform:\s*uppercase/.test(all));
check("Content script carries no bar, React or stylesheet",
  !/createRoot|hauscope-root|attachShadow/.test(readFileSync(join(EXT, "content-scripts", "content.js"), "utf8")));
check("Every API call carried the build key", badKeys.length === 0, JSON.stringify(badKeys));

await context.close();
server.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed. Screenshots: ${SHOTS}`);
process.exit(failed.length ? 1 : 0);
