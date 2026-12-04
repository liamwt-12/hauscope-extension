// A local stand-in for hauscope.com that follows docs/SERVER-CONTRACT.md
// exactly. The extension's 0.5.0 and 0.6.0 are built and tested against it
// until the real routes are live.
//
// STRICT: any request that breaks the contract (a missing header, an
// unexpected or missing field, a value of the wrong shape or length) is
// recorded in `violations` and answered 400 bad_request. The e2e run fails
// if there are any.
//
// Run alone for manual checks:  node tests/e2e/standin.mjs [port]

import http from "node:http";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { SCENARIOS, homeFor } from "./fixtures.mjs";

const B64URL = /^[A-Za-z0-9_-]+$/;
const SECRET = randomBytes(32);
const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const sha256b64url = (s) => b64url(createHash("sha256").update(s).digest());
const listingIdOf = (u) => (typeof u === "string" ? u.match(/^https:\/\/(www\.)?rightmove\.co\.uk\/properties\/(\d+)/)?.[2] ?? null : null);
const money = (n) => `£${Math.round(n).toLocaleString("en-GB")}`;

export function createStandin({ port = 47321, key = "e2e-test-key", expectVersion = null } = {}) {
  const S = {
    port,
    base: `http://127.0.0.1:${port}`,
    key,
    /** The version header the build must send (null: must send none). */
    expectVersion,
    /** Contract switches. All on by default in tests; flip to test "off". */
    switches: { report_ids: true, auth: true, save: true, compare: true, thumb: true, alan: true },
    allowedRedirects: new Set(),
    violations: [],
    log: [], // { method, path, status }
    hits: {}, // analyse calls per listing id
    shown: [],
    // accounts
    users: new Map(), // userId -> { email, epoch }
    codes: new Map(), // hash -> { userId, challenge, state, createdAt, usedAt }
    saved: new Map(), // userId -> Map(reportId -> savedAt)
    analyses: new Map(), // reportId -> { listingId, listingUrl }
    byListing: new Map(), // listingId -> reportId
    // test controls
    signedInAs: null, // the "browser session" at the link page: userId or null
    tokenDays: 30,
    /** Paths that drop every connection until removed: no connection. (A
     *  one-off drop isn't enough: Chrome silently retries a reset request.) */
    offline: new Set(),
    forceNext: new Map(), // path -> [{ status, body }]
    alanAsked: [],
    exchangeAttempts: [],
    /** Listing ids answered with reportId: null (storage failed, §2.1). */
    nullReportFor: new Set(),
    /** Listing ids answered as another listing's scenario. */
    alias: {},
    /** Redirect back with a state that isn't the one sent (a forged reply). */
    tamperState: false,
    /** JPEG bytes for the thumbnail route; null answers 204 (no imagery). */
    thumbJpeg: null,
  };

  const userFor = (email) => {
    for (const [id, u] of S.users) if (u.email === email) return id;
    const id = randomUUID();
    S.users.set(id, { email, epoch: 0 });
    return id;
  };
  S.userFor = userFor;

  const seal = (obj) => {
    const body = b64url(JSON.stringify(obj));
    return `ext:v1.${body}.${b64url(createHmac("sha256", SECRET).update(`ext:v1.${body}`).digest())}`;
  };
  const open = (token) => {
    const m = /^ext:v1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(token ?? "");
    if (!m) return null;
    if (b64url(createHmac("sha256", SECRET).update(`ext:v1.${m[1]}`).digest()) !== m[2]) return null;
    try {
      return JSON.parse(Buffer.from(m[1], "base64").toString("utf8"));
    } catch {
      return null;
    }
  };
  /** §3.5 */
  const bearerUser = (req) => {
    const h = req.headers.authorization ?? "";
    if (!h.startsWith("Bearer ")) return null;
    const v = open(h.slice(7));
    if (!v || !(v.x > Date.now())) return null;
    const u = S.users.get(v.u);
    if (!u || u.epoch !== v.ep) return null;
    return v.u;
  };
  S.bumpEpoch = (userId) => S.users.get(userId).epoch++;

  /** §2: a stored analysis per listing; a real, stable UUID. */
  const reportFor = (listingId, listingUrl) => {
    let id = S.byListing.get(listingId);
    if (!id) {
      id = randomUUID();
      S.byListing.set(listingId, id);
      S.analyses.set(id, { listingId, listingUrl: `https://www.rightmove.co.uk/properties/${listingId}` });
    }
    void listingUrl;
    return id;
  };

  function violation(req, what) {
    S.violations.push(`${req.method} ${req.url}: ${what}`);
  }

  function json(res, status, body, extra = {}) {
    res.writeHead(status, { "Content-Type": "application/json", ...extra }).end(body == null ? "" : JSON.stringify(body));
  }
  const err = (res, status, code, error = code, extra) => json(res, status, { error, code }, extra);

  /** Exact key set, with per-key checks. Returns true when the body is fine. */
  function shape(req, body, spec) {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      violation(req, "body is not an object");
      return false;
    }
    const keys = Object.keys(body);
    for (const k of keys) if (!(k in spec)) violation(req, `unexpected field ${k}`);
    for (const [k, check] of Object.entries(spec)) {
      if (!(k in body)) violation(req, `missing field ${k}`);
      else if (!check(body[k])) violation(req, `bad ${k}: ${JSON.stringify(body[k]).slice(0, 80)}`);
    }
    return keys.every((k) => k in spec) && Object.entries(spec).every(([k, c]) => k in body && c(body[k]));
  }

  function headers(req, { keyed = true } = {}) {
    const ok = [];
    if (keyed) {
      if (req.headers["x-hauscope-extension-key"] !== S.key) {
        violation(req, "missing or wrong x-hauscope-extension-key");
        ok.push(false);
      }
    }
    const v = req.headers["x-hauscope-extension-version"];
    if (S.expectVersion === null ? v !== undefined : v !== S.expectVersion) {
      violation(req, `x-hauscope-extension-version ${v ?? "absent"}, expected ${S.expectVersion ?? "absent"}`);
      ok.push(false);
    }
    if (req.method === "POST" && !(req.headers["content-type"] ?? "").startsWith("application/json")) {
      violation(req, "POST without Content-Type: application/json");
    }
    return ok.length === 0;
  }

  function compareRow(reportId) {
    const a = S.analyses.get(reportId);
    if (!a) return null;
    const [address, price] = homeFor(a.listingId);
    const sc = SCENARIOS[S.alias[a.listingId] ?? a.listingId] ?? SCENARIOS[100000001];
    const sum = sc.body?.(a.listingUrl);
    const level = sum?.claimLevel ?? "full";
    const fair = sum?.verdict?.fairValue ?? 0;
    const range = sum?.range ?? null;
    const gap = price - fair;
    const figure = level === "full" ? money(fair) : level === "range" && range ? `${range.lowFormatted} to ${range.highFormatted}` : null;
    const gapWords =
      level === "full"
        ? Math.abs(gap) / fair < 0.02
          ? "In line with the sales"
          : `${money(Math.abs(gap))} ${gap > 0 ? "above" : "below"} the sales`
        : level === "range" && range
          ? price > range.high ? "Above the range" : price < range.low ? "Below the range" : "Within the range"
          : "No figure for this home";
    const offerN = sum?.suggestedOffer ?? 0;
    return {
      reportId,
      reportUrl: `https://hauscope.com/analysis/${address.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      listingUrl: a.listingUrl,
      address,
      asking: money(price),
      figure,
      claimLevel: level,
      gapWords,
      offer: figure && offerN > 0 && offerN < price ? money(offerN) : null,
      perM2: `£${Math.round(price / 91).toLocaleString("en-GB")}`,
      epcBand: "C",
      daysListed: 21,
      sales: 6,
      thumbUrl: S.switches.thumb ? `https://hauscope.com/api/extension/thumb?reportId=${reportId}`.replace("https://hauscope.com", S.base) : null,
    };
  }

  const routes = {
    // ── existing ──
    "POST /api/extension/analyse": (req, res, body) => {
      if (!headers(req)) return err(res, 403, "server", "key");
      const id = body?.listingId;
      S.hits[id] = (S.hits[id] ?? 0) + 1;
      const sc = SCENARIOS[S.alias[id] ?? id] ?? (id === "100000013" ? SCENARIOS[100000001] : null);
      if (!sc) return json(res, 422, { error: "unknown" });
      if (sc.drop) return req.socket.destroy();
      setTimeout(() => {
        const out = sc.body(body.url);
        if (sc.status === 200) {
          // §2: the real stored id when the switch is on; else today's random one.
          out.reportId = S.nullReportFor.has(id) ? null : S.switches.report_ids ? reportFor(id, body.url) : randomUUID();
        }
        json(res, sc.status, out);
      }, sc.delayMs ?? 120);
    },
    "POST /api/extension/shown": (req, res, body) => {
      headers(req);
      S.shown.push(body?.token);
      json(res, 200, { recorded: true });
    },

    // ── §3 sign-in ──
    "GET /my/extension-link": (req, res, _b, url) => {
      if (!S.switches.auth) return res.writeHead(404).end("Not found");
      const q = url.searchParams;
      const challenge = q.get("challenge") ?? "";
      const state = q.get("state") ?? "";
      const redirect = q.get("redirect") ?? "";
      const okChallenge = challenge.length === 43 && B64URL.test(challenge);
      const okState = state.length >= 22 && state.length <= 64 && B64URL.test(state);
      const okRedirect = S.allowedRedirects.has(redirect);
      if (!okChallenge) violation(req, "challenge must be 43 base64url characters");
      if (!okState) violation(req, "state must be 22–64 base64url characters");
      if (!okRedirect) violation(req, `redirect not allowed: ${redirect}`);
      if (!okChallenge || !okState || !okRedirect) {
        return res.writeHead(400, { "Content-Type": "text/html" }).end("<p>This sign-in link isn't valid.</p>");
      }
      const action = q.get("do");
      if (action === "signin") {
        S.signedInAs = userFor(q.get("email") || "person@example.com");
      }
      if (action === "link" && S.signedInAs) {
        const code = b64url(randomBytes(32));
        S.codes.set(sha256b64url(code), { userId: S.signedInAs, challenge, state, createdAt: Date.now(), usedAt: null });
        res.writeHead(302, { Location: `${redirect}?code=${code}&state=${S.tamperState ? "forged" + state : state}` }).end();
        return;
      }
      if (action === "cancel") {
        res.writeHead(302, { Location: `${redirect}?error=access_denied&state=${state}` }).end();
        return;
      }
      const self = (extra) => {
        const u = new URL(url);
        for (const [k, v] of Object.entries(extra)) u.searchParams.set(k, v);
        return u.pathname + u.search;
      };
      const page = S.signedInAs
        ? `<h1>Link Hauscope for Chrome to ${S.users.get(S.signedInAs).email}?</h1>
           <a id="link" href="${self({ do: "link" })}">Link</a> <a id="cancel" href="${self({ do: "cancel" })}">Cancel</a>`
        : `<h1>Sign in to My Hauscope</h1>
           <form id="code" action="/my/extension-link" method="get">
             ${[...q].map(([k, v]) => `<input type="hidden" name="${k}" value="${v}">`).join("")}
             <input type="hidden" name="do" value="signin"><input name="email" value="person@example.com">
             <input name="sixdigit" value="123456"><button id="send">Continue</button></form>
           <a id="apple" href="${self({ do: "signin", email: "apple-person@example.com" })}">Continue with Apple</a>
           <a id="google" href="${self({ do: "signin", email: "google-person@example.com" })}">Continue with Google</a>`;
      res.writeHead(200, { "Content-Type": "text/html" }).end(`<!doctype html><meta charset="utf-8"><title>My Hauscope</title>${page}`);
    },
    "POST /api/extension/auth/exchange": (req, res, body) => {
      headers(req);
      if (!S.switches.auth) return err(res, 404, "off", "Not found");
      const fine = shape(req, body, {
        code: (v) => typeof v === "string" && v.length === 43 && B64URL.test(v),
        verifier: (v) => typeof v === "string" && v.length >= 43 && v.length <= 128 && /^[A-Za-z0-9._~-]+$/.test(v),
      });
      if (!fine) return err(res, 400, "bad_request");
      const rec = S.codes.get(sha256b64url(body.code));
      S.exchangeAttempts.push(body.code);
      const good = rec && rec.usedAt === null && Date.now() - rec.createdAt < 60_000 && sha256b64url(body.verifier) === rec.challenge;
      if (rec) rec.usedAt = Date.now(); // burned either way
      if (!good) return err(res, 400, "invalid_grant");
      const u = S.users.get(rec.userId);
      const x = Date.now() + S.tokenDays * 86_400_000;
      json(res, 200, { token: seal({ u: rec.userId, ep: u.epoch, x }), email: u.email, expiresAt: new Date(x).toISOString() });
    },
    "POST /api/extension/auth/sign-out": (req, res, body) => {
      headers(req);
      shape(req, body, {});
      res.writeHead(204).end();
    },

    // ── §4 save ──
    "POST /api/extension/save": (req, res, body) => {
      headers(req);
      if (!S.switches.save) return err(res, 404, "off", "Not found");
      const userId = bearerUser(req);
      if (!userId) return err(res, 401, "unauthorised");
      const fine = shape(req, body, {
        listingUrl: (v) => listingIdOf(v) !== null,
        reportId: (v) => typeof v === "string" && /^[0-9a-f-]{36}$/.test(v),
      });
      if (!fine) return err(res, 400, "bad_request");
      const a = S.analyses.get(body.reportId);
      if (!a) return err(res, 404, "not_found");
      if (a.listingId !== listingIdOf(body.listingUrl)) {
        violation(req, "reportId belongs to another listing");
        return err(res, 400, "bad_request");
      }
      const mine = S.saved.get(userId) ?? new Map();
      const alreadySaved = mine.has(body.reportId);
      mine.set(body.reportId, mine.get(body.reportId) ?? Date.now());
      S.saved.set(userId, mine);
      json(res, 200, { ok: true, alreadySaved, myUrl: "https://hauscope.com/my" });
    },

    // ── §5 saved homes ──
    "GET /api/extension/homes": (req, res) => {
      headers(req);
      if (!S.switches.save) return err(res, 404, "off", "Not found");
      const userId = bearerUser(req);
      if (!userId) return err(res, 401, "unauthorised");
      const homes = [...(S.saved.get(userId) ?? new Map())]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 50)
        .map(([reportId, at]) => {
          const a = S.analyses.get(reportId);
          return { reportId, listingUrl: a.listingUrl, address: homeFor(a.listingId)[0], savedAt: new Date(at).toISOString() };
        });
      json(res, 200, { homes });
    },

    // ── §6 compare ──
    "POST /api/extension/compare": (req, res, body) => {
      headers(req);
      if (!S.switches.compare) return err(res, 404, "off", "Not found");
      const userId = bearerUser(req);
      if (!userId) return err(res, 401, "unauthorised");
      const fine = shape(req, body, {
        reportIds: (v) =>
          Array.isArray(v) && v.length >= 2 && v.length <= 4 && new Set(v).size === v.length && v.every((x) => typeof x === "string"),
      });
      if (!fine) return err(res, 400, "bad_request");
      const rows = [];
      const missing = [];
      for (const id of body.reportIds) {
        const r = compareRow(id);
        if (r) rows.push(r);
        else missing.push(id);
      }
      const below = rows.filter((r) => r.gapWords.includes("below"));
      json(res, 200, {
        rows,
        missing,
        summary: below.length === 1 ? `${below[0].address.split(",")[0]} is the only one priced below its sales.` : null,
        fullUrl: null,
      });
    },

    // ── §7 thumbnail ──
    "GET /api/extension/thumb": (req, res, _b, url) => {
      // An <img> sends no extension headers at all (contract §1, §7).
      if (req.headers["x-hauscope-extension-key"] || req.headers["x-hauscope-extension-version"]) violation(req, "thumb request carried extension headers");
      if (!S.switches.thumb) return err(res, 404, "off", "Not found");
      if (!S.analyses.get(url.searchParams.get("reportId") ?? "")) return err(res, 404, "not_found");
      if (!S.thumbJpeg) return res.writeHead(204).end(); // no imagery
      res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=86400" }).end(S.thumbJpeg);
    },

    // ── §8 Alan ──
    "POST /api/extension/alan": (req, res, body) => {
      headers(req);
      if (!S.switches.alan) return err(res, 404, "off", "Not found");
      const id22 = (v) => typeof v === "string" && v.length >= 22 && v.length <= 64 && B64URL.test(v);
      const fine = shape(req, body, {
        reportId: (v) => typeof v === "string",
        question: (v) => typeof v === "string" && v.trim().length >= 1 && v.trim().length <= 500,
        history: (v) =>
          Array.isArray(v) &&
          v.length <= 20 &&
          v.every((t) => t && (t.role === "user" || t.role === "alan") && typeof t.text === "string" && t.text.length <= 4000 && Object.keys(t).length === 2),
        conversationId: id22,
        visitorId: id22,
      });
      if (!fine) return err(res, 400, "bad_request");
      if (!S.analyses.get(body.reportId)) return err(res, 404, "not_found");
      S.alanAsked.push({ question: body.question, history: body.history, signedIn: !!bearerUser(req), conversationId: body.conversationId });
      const q = body.question.toLowerCase();
      if (q.includes("busy")) return json(res, 429, { error: "You've asked a lot in a short time. Try again a little later.", code: "rate_limited" });
      if (q.includes("rest")) return json(res, 503, { error: "Alan is having a rest. The report works as normal.", code: "alan_off" });
      if (q.includes("glitch")) return json(res, 502, { error: "That didn't work. Try again in a moment.", code: "server" });
      const n = body.history.filter((t) => t.role === "user").length + 1;
      const text = q.includes("fair")
        ? "The asking price is £315,000. Similar homes nearby support about £335,000, so it's below what the sales suggest.\n\nThe six sales behind that figure sold between £289,000 and £361,000. The full report shows each one, with its size and date."
        : q.includes("offer")
        ? "The sales nearby support about £335,000, and the asking price is £315,000, so you're already below what similar homes fetched.\n\nAn opening offer a little under asking is reasonable. Ask the agent how long it's been on and whether there's a chain."
        : `That's question ${n} in this conversation. The six sales behind the figure sold between £289,000 and £361,000.\n\nThe full report shows each one, with its size and date.`;
      setTimeout(() => {
        json(res, 200, {
          messageId: randomUUID(),
          kind: "answer",
          text,
          links: [
            { label: "See the sales on the full report", url: `${S.base}/result?url=x#sales` },
            { label: "Somewhere else", url: "https://example.com/elsewhere" },
          ],
        });
      }, 300);
    },
  };

  const server = http.createServer((req, res) => {
    // TEST ONLY. In tests the API sits on 127.0.0.1, which is not in the
    // extension's host_permissions, so Chrome applies CORS. In production
    // hauscope.com IS declared and the real server must send no CORS headers
    // (contract §1). The preflight is answered here and never logged.
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "content-type, authorization, x-hauscope-extension-key, x-hauscope-extension-version");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST");
    if (req.method === "OPTIONS") return res.writeHead(204).end();
    const url = new URL(req.url, S.base);
    const keyName = `${req.method} ${url.pathname}`;
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      if (S.offline.has(url.pathname)) {
        S.log.push({ method: req.method, path: url.pathname, status: "dropped" });
        return req.socket.destroy();
      }
      const forced = S.forceNext.get(url.pathname);
      if (forced?.length) {
        const f = forced.shift();
        S.log.push({ method: req.method, path: url.pathname, status: f.status });
        return json(res, f.status, f.body);
      }
      const handler = routes[keyName];
      if (!handler) {
        S.log.push({ method: req.method, path: url.pathname, status: 404 });
        return res.writeHead(404).end();
      }
      let body = null;
      if (raw) {
        try {
          body = JSON.parse(raw);
        } catch {
          violation(req, "body is not JSON");
          return err(res, 400, "bad_request");
        }
      } else if (req.method === "POST") {
        violation(req, "POST with no body");
      }
      const end = res.end.bind(res);
      res.end = (...a) => {
        S.log.push({ method: req.method, path: url.pathname, status: res.statusCode });
        return end(...a);
      };
      handler(req, res, body, url);
    });
  });

  S.listen = () => new Promise((r) => server.listen(port, "127.0.0.1", () => r(S)));
  S.close = () => new Promise((r) => server.close(() => r()));
  S.count = (method, path) => S.log.filter((l) => l.method === method && l.path === path).length;
  return S;
}

// Standalone: node tests/e2e/standin.mjs [port] [extensionId]
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const S = createStandin({ port: Number(process.argv[2] ?? 47321), expectVersion: process.env.EXPECT_VERSION ?? null });
  if (process.argv[3]) S.allowedRedirects.add(`https://${process.argv[3]}.chromiumapp.org/cb`);
  await S.listen();
  console.log(`Stand-in for hauscope.com on ${S.base}`);
  setInterval(() => {
    if (S.violations.length) console.log("CONTRACT VIOLATIONS:", S.violations.splice(0));
  }, 1000);
}
