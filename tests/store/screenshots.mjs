// Chrome Web Store screenshots (1280×800), BUILD-SPEC E9.
//
//   npm run test:e2e && node tests/store/screenshots.mjs <outDir>
//
// The real panel, from the e2e test build, rendering Hauscope's own sample
// home (lib/report/sample-report.ts in the main repo: made up, and labelled
// as a sample in every image), beside a neutral listing page that is not
// Rightmove's look. The two are composed into one frame.

import { chromium } from "playwright";
import http from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { listingPage, SCENARIOS } from "../e2e/fixtures.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const EXT = join(ROOT, ".output", "e2e", "chrome-mv3");
const OUT = process.argv[2] ?? join(ROOT, "tests", "store", ".shots");
mkdirSync(OUT, { recursive: true });
const PORT = 47321;

const server = http.createServer((req, res) => {
  const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type, x-hauscope-extension-key" };
  if (req.method === "OPTIONS") return res.writeHead(204, cors).end();
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const body = JSON.parse(raw || "{}");
    const sc = SCENARIOS[100000001];
    res.writeHead(200, { ...cors, "Content-Type": "application/json" }).end(JSON.stringify(sc.body(body.url)));
  });
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "hsc-store-")), {
  channel: "chromium",
  headless: true,
  deviceScaleFactor: 2,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
});
await ctx.route(/rightmove\.co\.uk/, (route) =>
  route.fulfill({ status: 200, contentType: "text/html", body: listingPage("100000001") }),
);
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent("serviceworker");
const extId = new URL(sw.url()).host;

// Frame geometry.
const W = 1280, H = 800, CAP = 112, BAR = 44, PANEL = 400;
const BODY_H = H - CAP - BAR;

const listing = await ctx.newPage();
await listing.setViewportSize({ width: W - PANEL - 1, height: BODY_H });
await listing.goto("https://www.rightmove.co.uk/properties/100000001");
await listing.waitForTimeout(500);
const ext = await ctx.newPage();
await ext.goto(`chrome-extension://${extId}/welcome.html`);
const listingTab = await ext.evaluate(async () => (await chrome.tabs.query({ url: "*://*.rightmove.co.uk/*" }))[0].id);

const panel = await ctx.newPage();
await panel.setViewportSize({ width: PANEL, height: BODY_H });
await panel.goto(`chrome-extension://${extId}/sidepanel.html?tabId=${listingTab}`);
await panel.waitForFunction(() => !document.querySelector('[role="status"]'));
await panel.evaluate(() => document.activeElement?.blur());
await panel.waitForTimeout(1500);

const pageShot = (await listing.screenshot()).toString("base64");

async function panelAt(selector) {
  await panel.evaluate((sel) => {
    if (!sel) return window.scrollTo(0, 0);
    const el = document.querySelector(sel);
    window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 24);
  }, selector);
  await panel.waitForTimeout(200);
  return (await panel.screenshot()).toString("base64");
}

const shots = [
  { file: "1-what-the-sales-say.png", caption: "What the sales say, beside the listing", at: null },
  { file: "2-three-real-sales.png", caption: "Three real sales, from HM Land Registry", at: "#hs-sales" },
  { file: "3-alan-has-read-it.png", caption: "Alan has already read it", at: 'section[aria-label="Alan"]' },
];

const frame = await ctx.newPage();
await frame.setViewportSize({ width: W, height: H });
for (const s of shots) {
  const panelShot = await panelAt(s.at);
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
    <div class="cap"><h1>${s.caption}</h1><p>Shown with a sample home</p></div>
    <div class="win"><div class="bar"><span class="dot"></span><span class="dot"></span><span class="dot"></span><span class="url"></span></div>
      <div class="body"><img src="data:image/png;base64,${pageShot}" style="width:${W - PANEL - 1}px"><div class="sep"></div><img src="data:image/png;base64,${panelShot}" style="width:${PANEL}px"></div>
    </div></body></html>`;
  const tmp = join(mkdtempSync(join(tmpdir(), "hsc-frame-")), "frame.html");
  writeFileSync(tmp, html);
  await frame.goto(`file://${tmp}`);
  await frame.evaluate(() => document.fonts.ready);
  await frame.screenshot({ path: join(OUT, s.file), scale: "css" });
  console.log(join(OUT, s.file));
}

await ctx.close();
server.close();
