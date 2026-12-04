// Chrome Web Store screenshots (1280×800), BUILD-SPEC E9, for one release.
//
//   STORE_RELEASE=0.5.0 node tests/store/screenshots.mjs <outDir>
//
// The real panel of that release, built here against the contract stand-in
// (tests/e2e/standin.mjs) on its own port, beside a neutral listing page that
// is not Rightmove's look. The homes are made up (the default is Hauscope's
// own sample report), and every image says so.

import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { listingPage } from "../e2e/fixtures.mjs";
import { createStandin } from "../e2e/standin.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const RELEASE = process.env.STORE_RELEASE ?? "0.4.0";
const ACCOUNT = RELEASE >= "0.5.0";
const ALAN = RELEASE >= "0.6.0";
const PORT = 47331;
const KEY = "store-shots-key";
const EXT = join(ROOT, ".output", `store-${RELEASE}`, "chrome-mv3");
const OUT = process.argv[2] ?? join(ROOT, "tests", "store", ".shots", RELEASE);
mkdirSync(OUT, { recursive: true });

execSync("npx wxt build", {
  cwd: ROOT,
  stdio: ["ignore", "ignore", "inherit"],
  env: {
    ...process.env,
    HSC_RELEASE: RELEASE,
    WXT_OUT_DIR: join(ROOT, ".output", `store-${RELEASE}`),
    VITE_API_BASE: `http://127.0.0.1:${PORT}`,
    VITE_EXTENSION_API_KEY: KEY,
  },
});

const S = await createStandin({ port: PORT, key: KEY, expectVersion: ACCOUNT ? RELEASE : null }).listen();

const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "hsc-store-")), {
  channel: "chromium",
  headless: true,
  deviceScaleFactor: 2,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
});
await ctx.route(/rightmove\.co\.uk/, (route) => {
  const id = new URL(route.request().url()).pathname.match(/\/properties\/(\d+)/)?.[1] ?? "100000001";
  return route.fulfill({ status: 200, contentType: "text/html", body: listingPage(id) });
});
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent("serviceworker");
const extId = new URL(sw.url()).host;
S.allowedRedirects.add(`https://${extId}.chromiumapp.org/cb`);

// A neutral picture for the thumbnail route (no real home's photo exists).
{
  const p = await ctx.newPage();
  await p.setViewportSize({ width: 320, height: 200 });
  await p.setContent('<body style="margin:0;background:linear-gradient(160deg,#dfe3dc,#c9cfc6)"></body>');
  S.thumbJpeg = await p.screenshot({ type: "jpeg", quality: 85 });
  await p.close();
}

const W = 1280, H = 800, CAP = 112, BAR = 44, PANEL = 400;
const BODY_H = H - CAP - BAR;

const ext = await ctx.newPage();
await ext.goto(`chrome-extension://${extId}/welcome.html`);
const tabOf = (url) => ext.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id, url);

async function open(id) {
  const listing = await ctx.newPage();
  await listing.setViewportSize({ width: W - PANEL - 1, height: BODY_H });
  const url = `https://www.rightmove.co.uk/properties/${id}`;
  await listing.goto(url);
  await listing.waitForTimeout(400);
  const panel = await ctx.newPage();
  await panel.setViewportSize({ width: PANEL, height: BODY_H });
  await panel.goto(`chrome-extension://${extId}/sidepanel.html?tabId=${await tabOf(url)}`);
  await panel.waitForFunction(() => !document.querySelector('header [role="status"]'));
  await panel.waitForTimeout(1500);
  await panel.evaluate(() => document.activeElement?.blur());
  return { listing, panel };
}

const main = await open("100000001");
const pageShot = (await main.listing.screenshot()).toString("base64");
const P = main.panel;

/** Scroll the panel so `selector` sits `offset` px from the top, or, with
 *  fromBottom, so its bottom sits `offset` px above the bottom edge. */
async function panelAt(selector, offset = 24, fromBottom = false) {
  await P.evaluate(([sel, off, bottom]) => {
    if (!sel) return window.scrollTo(0, 0);
    const r = document.querySelector(sel).getBoundingClientRect();
    window.scrollTo(0, bottom ? r.bottom + window.scrollY - window.innerHeight + off : r.top + window.scrollY - off);
  }, [selector, offset, fromBottom]);
  await P.waitForTimeout(300);
  await P.evaluate(() => document.activeElement?.blur());
  return (await P.screenshot()).toString("base64");
}

async function signIn(selector) {
  const win = ctx.waitForEvent("page");
  await P.click(selector);
  const w = await win;
  await w.waitForLoadState();
  if (await w.$("#send")) await w.click("#send");
  await w.waitForSelector("#link");
  await w.click("#link");
}

const frame = await ctx.newPage();
await frame.setViewportSize({ width: W, height: H });
async function compose(file, caption, panelShot, note = "Shown with a sample home") {
  const html = `<!doctype html><html><head><style>
    @font-face{font-family:Newsreader;font-weight:500;src:url("file://${ROOT}/public/fonts/newsreader-500.woff2")}
    @font-face{font-family:"DM Sans";font-weight:400;src:url("file://${ROOT}/public/fonts/dm-sans-400.woff2")}
    body{margin:0;width:${W}px;height:${H}px;overflow:hidden;background:#0f1f1a;font-family:"DM Sans",sans-serif}
    .cap{height:${CAP}px;display:flex;align-items:center;justify-content:space-between;padding:0 40px;color:#f5f4f0}
    .cap h1{margin:0;font:500 38px/1.1 Newsreader,serif;letter-spacing:-.01em}
    .cap p{margin:0;font-size:15px;color:rgba(245,244,240,.78)}
    .win{position:absolute;left:0;top:${CAP}px;width:${W}px;height:${H - CAP}px;background:#fff;border-radius:12px 12px 0 0;overflow:hidden}
    .bar{height:${BAR}px;background:#e9ebee;display:flex;align-items:center;gap:8px;padding:0 16px;border-bottom:1px solid #d6d9dd}
    .dot{width:12px;height:12px;border-radius:50%;background:#c9ccd1}
    .url{margin-left:16px;height:26px;flex:0 0 520px;border-radius:13px;background:#fff}
    .body{display:flex;height:${BODY_H}px}
    .body img{display:block;height:${BODY_H}px}
    .sep{width:1px;background:#d6d9dd}
  </style></head><body>
    <div class="cap"><h1>${caption}</h1><p>${note}</p></div>
    <div class="win"><div class="bar"><span class="dot"></span><span class="dot"></span><span class="dot"></span><span class="url"></span></div>
      <div class="body"><img src="data:image/png;base64,${pageShot}" style="width:${W - PANEL - 1}px"><div class="sep"></div><img src="data:image/png;base64,${panelShot}" style="width:${PANEL}px"></div>
    </div></body></html>`;
  const tmp = join(mkdtempSync(join(tmpdir(), "hsc-frame-")), "frame.html");
  writeFileSync(tmp, html);
  await frame.goto(`file://${tmp}`);
  await frame.evaluate(() => document.fonts.ready);
  await frame.screenshot({ path: join(OUT, file), scale: "css" });
  console.log(join(OUT, file));
}

await compose("1-what-the-sales-say.png", "What the sales say, beside the listing", await panelAt(null));
await compose("2-three-real-sales.png", "Three real sales, from HM Land Registry", await panelAt("#hs-sales"));

if (ALAN) {
  await P.click('[aria-label="Ask Alan"] button:has-text("Is the asking price fair?")');
  await P.waitForFunction(() => document.querySelectorAll('[role="log"] > div').length >= 1);
  await P.waitForTimeout(400);
  await compose("3-alan-answers-here.png", "Alan has already read it, and answers here", await panelAt('section[aria-label="Alan"]', 16));
} else {
  await compose("3-alan-has-read-it.png", "Alan has already read it", await panelAt('section[aria-label="Alan"]'));
}

if (ACCOUNT) {
  await signIn("button:has-text('Save to My Hauscope')");
  await P.waitForFunction(() => document.body.innerText.includes("Saved to My Hauscope ✓"));
  await P.waitForTimeout(400);
  // Mark the confirmation so the shot can frame it with what's above.
  await P.evaluate(() => {
    const el = [...document.querySelectorAll('[role="status"]')].find((e) => e.textContent.includes("Saved to My Hauscope"));
    if (el) el.id = "hs-saved-shot";
  });
  await compose("4-save-in-one-tap.png", "Save it to My Hauscope in one tap", await panelAt("#hs-saved-shot", 170, true));

  // Three more made-up homes looked at, then compare four.
  for (const id of ["100000011", "100000014", "100000007"]) {
    const o = await open(id);
    await o.panel.close();
    await o.listing.close();
  }
  await P.reload();
  await P.waitForSelector("button:has-text('Compare these homes')");
  await P.click("button:has-text('Compare these homes')");
  await P.waitForSelector("button:has-text('Compare 4 homes')");
  await P.click("button:has-text('Compare 4 homes')");
  await P.waitForSelector("main ul li img");
  await P.waitForTimeout(800);
  await compose("5-compare-the-homes.png", "Compare the homes you've looked at", await panelAt("#hs-compare", 56), "Shown with sample homes");
}

await ctx.close();
await S.close();
