// Fixtures for the end-to-end run: neutral stand-in listing pages served at
// Rightmove URLs (the browser never reaches Rightmove), and the mock API's
// answers, shaped exactly as lib/extension/analyse-summary.ts on the server
// builds them.
//
// The home and its sales are Hauscope's own sample report
// (lib/report/sample-report.ts in the main repo): made up, so no real home is
// shown with invented figures.

/** Rightmove's page model is a flat array where every value is a cell and
 *  containers hold indices into it (what the extractor's unflatten reads). */
function flatten(root) {
  const cells = [];
  const put = (v) => {
    const i = cells.length;
    cells.push(null);
    if (Array.isArray(v)) cells[i] = v.map(put);
    else if (v && typeof v === "object") {
      const o = {};
      for (const [k, x] of Object.entries(v)) o[k] = put(x);
      cells[i] = o;
    } else cells[i] = v;
    return i;
  };
  put(root);
  return cells;
}

/** Made-up homes (none is a real address). The default is the sample
 *  report's own home. id → [address, price, outcode, incode, beds, type,
 *  listingUpdateReason] */
export const HOMES = {
  default: ["Example Road, Anytown", 315000, "AN1", "2EX", 3, "Semi-Detached", "Added on 13/11/2026"],
  100000007: ["9 Demo Gardens, Anytown", 349950, "AN1", "4DG", 3, "Semi-Detached", "Added on 02/11/2026"],
  100000011: ["12 Specimen Street, Anytown", 349950, "AN2", "1SS", 3, "Terraced", "Added on 20/11/2026"],
  100000014: ["5 Placeholder Lane, Anytown", 299000, "AN3", "5PL", 2, "Terraced", "Added on 28/10/2026"],
};

export function homeFor(id) {
  return HOMES[id] ?? HOMES.default;
}

export function listingPage(id, opts = {}) {
  const [address, price, outcode, incode, beds, type, reason] = opts.home ?? homeFor(id);
  const model = flatten({
    propertyData: {
      id: String(id),
      prices: { primaryPrice: `£${price.toLocaleString("en-GB")}` },
      address: { displayAddress: address, outcode, incode },
      bedrooms: beds,
      propertySubType: type,
      listingHistory: { listingUpdateReason: reason },
      customer: { companyName: "Example Estates", branchName: "Anytown" },
    },
  });
  const nextId = opts.nextId;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${address}</title>
<style>
  body{margin:0;font:16px/1.5 -apple-system,system-ui,sans-serif;color:#2b2b2b;background:#fafafa}
  .top{height:56px;border-bottom:1px solid #e6e6e6;background:#fff;display:flex;align-items:center;padding:0 32px;gap:24px;color:#777;font-size:14px}
  .logo{width:120px;height:18px;border-radius:4px;background:#d9d9d9}
  .wrap{max-width:860px;margin:28px auto;padding:0 32px}
  .gallery{display:grid;grid-template-columns:2fr 1fr;gap:8px;height:300px}
  .gallery div{background:linear-gradient(135deg,#e9e9e6,#dcdcd7);border-radius:8px}
  .side{display:grid;grid-template-rows:1fr 1fr;gap:8px}
  h1{font-size:24px;margin:24px 0 4px;font-weight:600}
  .meta{color:#666}
  .price{font-size:30px;font-weight:700;margin-top:12px}
  .facts{display:flex;gap:28px;margin:20px 0;padding:16px 0;border-top:1px solid #e6e6e6;border-bottom:1px solid #e6e6e6;color:#444}
  .line{height:12px;background:#ececec;border-radius:6px;margin:12px 0}
  button{font:inherit}
</style>
<script>window.__PAGE_MODEL = ${JSON.stringify({ data: model })};</script>
</head><body>
<div class="top"><span class="logo"></span><span>Buy</span><span>Rent</span><span>Sold prices</span></div>
<div class="wrap">
  <div class="gallery"><div></div><div class="side"><div></div><div></div></div></div>
  <h1 id="addr">${address}</h1>
  <div class="meta">${beds} bedroom semi-detached house for sale</div>
  <div class="price"><span>£${price.toLocaleString("en-GB")}</span></div>
  <div class="facts"><span>${beds} bedrooms</span><span>1 bathroom</span><span>Freehold</span><span>Semi-detached</span></div>
  <div class="line" style="width:92%"></div><div class="line" style="width:88%"></div><div class="line" style="width:95%"></div><div class="line" style="width:60%"></div>
  ${nextId ? `<p><a id="next" href="/properties/${nextId}">Next home</a></p>
  <script>
    document.getElementById('next').addEventListener('click', function (e) {
      e.preventDefault();
      history.pushState({}, '', '/properties/${nextId}');
      document.getElementById('addr').textContent = '12 Specimen Street, Anytown';
      document.querySelector('.price span').textContent = '£349,950';
    });
  </script>` : ""}
</div></body></html>`;
}

export function searchPage() {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Search</title></head>
<body><h1>Homes for sale in Anytown</h1><ul><li><a href="/properties/100000001">Example Road</a></li></ul></body></html>`;
}

const SALES = [
  { address: "14 Example Close, Anytown", soldPrice: "£318,000", soldDate: "Mar 2026", distance: "0.2 miles" },
  { address: "7 Sample Way, Anytown", soldPrice: "£352,500", soldDate: "May 2026", distance: "0.3 miles" },
  { address: "22 Ash Grove, Anytown", soldPrice: "£289,000", soldDate: "Jan 2026", distance: "0.4 miles" },
];

function summary(url, over = {}) {
  const asking = over.asking ?? 315000;
  const fair = over.fair ?? 335000;
  const gap = asking - fair;
  const pct = (gap / fair) * 100;
  const label = pct >= 7 ? "significant-above" : pct >= 2 ? "marginal-above" : pct <= -7 ? "significant-below" : pct <= -2 ? "marginal-below" : "in-range";
  const reportUrl = `https://hauscope.com/result?url=${encodeURIComponent(url)}&src=ext`;
  return {
    reportId: "00000000-0000-4000-8000-000000000001",
    reportUrl,
    verdict: {
      gap,
      gapFormatted: `${gap >= 0 ? "+" : "-"}£${Math.abs(gap).toLocaleString("en-GB")}`,
      label,
      askingPrice: asking,
      fairValue: fair,
      confidence: "High",
      wellAboveEvidence: false,
      headline: null,
    },
    suggestedOffer: over.offer ?? 0,
    suggestedOfferFormatted: over.offer ? `£${over.offer.toLocaleString("en-GB")}` : "",
    comparablesCount: 6,
    comparables: SALES,
    daysOnMarket: 21,
    daysOnMarketKnown: true,
    source: "rightmove",
    ...over.extra,
  };
}

/** listing id → how the mock API answers. */
export const SCENARIOS = {
  100000001: { label: "valued", status: 200, body: (u) => summary(u) },
  100000002: {
    label: "no-number",
    status: 422,
    body: (u) => ({
      error: "We found recent sales nearby, but they don't describe this home well enough for us to put a figure, a verdict or an offer on it. The full report lists the sales we looked at.",
      category: "evidence_unavailable",
      categoryDetail: "no_number",
      headline: "No estimate: the sales don't match this home",
      reportUrl: `https://hauscope.com/result?url=${encodeURIComponent(u)}&src=ext`,
    }),
  },
  100000003: {
    label: "letting",
    status: 422,
    body: () => ({ error: "This looks like a home to rent. Hauscope checks homes for sale.", category: "rental_listing" }),
  },
  100000004: { label: "rate-limited", status: 429, body: () => ({ error: "Rate limit exceeded" }) },
  100000005: { label: "server", status: 500, body: () => ({ error: "boom" }) },
  100000006: { label: "slow", status: 200, delayMs: 7500, body: (u) => summary(u) },
  100000007: {
    label: "s1-fields",
    status: 200,
    body: (u) =>
      summary(u, {
        asking: 349950,
        fair: 335000,
        offer: 330000,
        extra: {
          claimLevel: "full",
          headline: "A little above what the sales nearby support",
          range: { low: 305000, high: 365000, lowFormatted: "£305,000", highFormatted: "£365,000" },
          alanOpening: "I've read this listing and 6 sales nearby. Ask me anything about it.",
          chips: ["Is the asking price fair?", "What should I offer?", "What would a survey cost?"],
          localExpert: {
            name: "Sam Example",
            firm: "Example Mortgages",
            fcaLine: "Example Mortgages is authorised and regulated by the Financial Conduct Authority (FRN 000000).",
            pageUrl: "https://hauscope.com/b/sam-example",
            token: "test-token-1",
          },
        },
      }),
  },
  100000008: {
    label: "facts-200",
    status: 200,
    body: (u) => summary(u, { offer: 300000, extra: { claimLevel: "facts", range: null } }),
  },
  100000009: {
    label: "temporary",
    status: 422,
    body: (u) => ({
      error: "Unable to load comparable data right now. Please try again in a moment.",
      category: "evidence_unavailable",
      categoryDetail: "temporary_failure",
      headline: "Couldn't load the sales just now",
      reportUrl: `https://hauscope.com/result?url=${encodeURIComponent(u)}&src=ext`,
    }),
  },
  100000010: { label: "offline", drop: true },
  100000011: { label: "spa-second", status: 200, body: (u) => summary(u, { asking: 349950 }) },
  100000014: {
    label: "range-level",
    status: 200,
    body: (u) =>
      summary(u, {
        asking: 299000,
        fair: 290000,
        offer: 285000,
        extra: {
          claimLevel: "range",
          headline: "In line with what the sales nearby support",
          range: { low: 270000, high: 310000, lowFormatted: "£270,000", highFormatted: "£310,000" },
          alanOpening: "I've read this listing and 4 sales nearby. Ask me anything about it.",
          chips: ["Is the asking price fair?", "What should I offer?", "What would a survey cost?"],
        },
      }),
  },
  100000012: {
    label: "well-above",
    status: 200,
    body: (u) => {
      const s = summary(u, { asking: 450000, fair: 335000, offer: 340000 });
      s.verdict.wellAboveEvidence = true;
      s.verdict.headline = "The asking price is well above what the nearby sales support.";
      return s;
    },
  },
};
