# Hauscope for Chrome: the server contract for 0.5.0 and 0.6.0

**Version 1, 4 December 2026.**

**Who this is for:** the main Hauscope build terminal. The extension's 0.5.0 and 0.6.0 builds are written and tested against exactly this, through a local stand-in (`tests/e2e/standin.mjs` in the extension repo). Build the server to match it.
- **If you need to change anything here,** change this file first, and tell the extension terminal.
- **The source:** `docs/research/extension/BUILD-SPEC.md` in the main repo (final, 4 Dec 2026), Part 2, S1–S10.
- **Where this differs from the spec,** it says so and why (§0).

**Switches:** every switch below stays **off** until Liam's go. While a route's switch is off, the route answers `404 {"error":"Not found","code":"off"}`, and does nothing else.

| Release | Needs | Switches |
|---|---|---|
| 0.4.0 | Nothing new | none |
| 0.5.0 | §2 (the real `reportId`), §3 (sign-in), §4 (save), §5 (saved homes), §6 (compare), §7 (thumbnail) | `extension.report_ids_enabled`, `extension.auth_enabled`, `extension.save_enabled`, `extension.compare_enabled`, `extension.thumb_enabled` |
| 0.6.0 | Everything for 0.5.0, plus §8 (Alan) | `extension.alan_enabled` |
| either | §9 (S1 panel fields): optional, rendered when present | `extension.panel_fields_enabled` |

---

## 0. Where this differs from BUILD-SPEC, and why

1. **`reportId` must become a real stored id (§2).**
   - Today `reportId` is `crypto.randomUUID()` (`lib/extension/analyse-summary.ts`, `buildValuedSummary`). It's kept only inside `recent_checks.extension_summary`, and nothing can find an analysis by it.
   - Save, compare, the thumbnail and Alan all look a report up by this id, so it must be the `analyses.id` of a stored analysis.
2. **Alan's reply is one JSON response, not a stream (§8).**
   - BUILD-SPEC S6 says "stream the reply as the report route does". The report route (`app/api/alan/route.ts`) doesn't stream: it returns one JSON body.
   - This mirrors what the report route really does.
3. **A new route for saved homes, `GET /api/extension/homes` (§5).**
   - E6 says saved homes count towards "Compare these homes", and the extension can only know them by asking.
4. **Claim level "range" is handled explicitly (§2.4, §9).**
   - S1 named only `"facts"` as figure-free. But `lib/claim/claim-level.ts` also has `"range"`, where the report shows a range and no single figure (FR-94), as `/pro/compare` does.
5. **A version header, `x-hauscope-extension-version`, on every call from 0.5.0 (§1).** It lets the server keep answering 0.4.0 exactly as today while newer builds get the new fields.
6. **Compare requires sign-in** (Liam, 4 Dec: compare is free for signed-in users), so §6 requires the Bearer token. It isn't optional.
7. **The token lasts 30 days** (Liam, 4 Dec).

---

## 1. Rules for every route

**Base URL:** `https://hauscope.com`.
- Only this origin is in the extension's `host_permissions`. A subdomain won't work without an extension release.

**Headers the extension sends:**

| Header | On | Value |
|---|---|---|
| `x-hauscope-extension-key` | every route except `GET /api/extension/thumb` (an `<img>` can't send headers) | the build-time key, checked against `EXTENSION_API_KEY` as `/api/extension/analyse` does today: missing → 401, wrong → 403 |
| `x-hauscope-extension-version` | every call from 0.5.0, except `GET /api/extension/thumb` and the `/my/extension-link` page (an `<img>` and a sign-in window can't send headers) | the build's version, e.g. `0.5.0`. 0.4.0 and older send nothing |
| `Authorization: Bearer <token>` | where marked | the token from §3, sent only by the service worker |
| `Content-Type: application/json` | every POST | |

**Error bodies:** every non-2xx JSON body is `{"error": string, "code": string}`, with `code` from this list:

| code | Status | Meaning |
|---|---|---|
| `off` | 404 | the route's switch is off |
| `bad_request` | 400 | the body or query doesn't match this contract |
| `unauthorised` | 401 | the Bearer token is missing, can't be opened, has expired, or its epoch is behind the account's `session_epoch` |
| `not_found` | 404 | no stored analysis has that `reportId` |
| `invalid_grant` | 400 | sign-in exchange only (§3.3) |
| `not_ready` | 409 | save only (§4) |
| `rate_limited` | 429 | over the route's limit. Also send `Retry-After: <seconds>` |
| `server` | 500 | anything else |

**Error wording:** `error` is a diagnostic. The extension **never shows it**, except on `POST /api/extension/alan` (§8), whose texts are Alan's buyer copy, and the existing analyse refusals.

**No CORS:** the extension calls from its service worker and side panel, under `host_permissions`. Don't add `Access-Control-Allow-Origin` for the extension's origin or `*`.

**Ids:**
- `reportId` is a string: the `analyses.id` of a stored analysis (§2).
- `listingUrl` is the Rightmove listing URL the extension saw: `https://www.rightmove.co.uk/properties/<digits>` plus an optional `#…` or `?…`. **Match on the listing id (the digits), never the whole string.** The fragment varies (the Batch 5 lesson in `bridgeReportUrl`).

---

## 2. `POST /api/extension/analyse`: the real `reportId` (P1, switch `extension.report_ids_enabled`)

The request is unchanged from today. Only the 200 changes.

### 2.1 What changes

**On a live parse that returns 200:**
- call `createOrGetShareableAnalysis(parsed)` (`lib/analysis-storage.ts`), which creates the `analyses` row for this listing or reuses it;
- set `reportId` to that row's `id`;
- write the same `reportId` into `recent_checks.extension_summary`, so the 24-hour cache (`findCachedSummary`) replays the same real id.

**On a cache hit:** return the cached summary's `reportId` only if an `analyses` row with that id exists.
- Otherwise, for summaries cached before this change (random UUIDs), look up `getShareableAnalysisByListingUrl(parsed listing URL)` and use its id.
- If there's still none, treat it as a cache miss and parse live.

**If storing the analysis fails:** still return the 200, with `"reportId": null`.
- The extension then hides Save, compare and Alan for that home; the figures still show.
- **Never send a `reportId` that can't be looked up.**

**On 422 refusals** (`evidence_unavailable`, `rental_listing`): unchanged, no `reportId`.

### 2.2 Shape of the 200 (from 0.5.0, with the switch on)

The existing fields stay exactly as today (`ExtensionSummary` in `lib/extension/analyse-summary.ts`). `reportId` changes meaning and becomes nullable:

```ts
{
  reportId: string | null,   // analyses.id, or null if it couldn't be stored (§2.1)
  reportUrl: string,         // unchanged: https://hauscope.com/result?url=…&src=ext
  verdict: { gap, gapFormatted, label, askingPrice, fairValue, confidence, wellAboveEvidence, headline },
  suggestedOffer: number, suggestedOfferFormatted: string,
  comparablesCount: number, comparables: ExtensionComparable[],
  daysOnMarket: number | null, daysOnMarketKnown: boolean,
  source: "rightmove",
  localExpert?: LocalExpert,   // unchanged, behind extension.local_expert_enabled
  // …plus the optional S1 fields of §9
}
```

### 2.3 How the server finds a report from a `reportId`

Every route below that takes `reportId` resolves it the same way: **`select * from analyses where id = <reportId>`**, one row, then `hydrateStoredResult(row.result)`, exactly as `mapAnalysisRow` does.
- No row: 404 `not_found`.
- No route re-parses a listing, fetches a portal page, or runs the valuation engine on the strength of a `reportId`. They read the stored analysis only.

**Ids are unguessable already.** `analyses.id` is a `uuid` made by `crypto.randomUUID()` (`createAnalysisId`, `lib/analysis-storage.ts`; `supabase/schema.sql`). That matters because `GET /api/extension/thumb` and `POST /api/extension/alan` don't require sign-in. Keep it a random UUID.

### 2.4 Claim levels, and builds before 0.5.0

- 0.5.0 and newer (`x-hauscope-extension-version` ≥ `0.5.0`) understand `claimLevel` (§9), including `"range"`.
- **0.4.0 and older send no version header, and don't understand `"range"`:**
  - they print `verdict.fairValue` as the one figure;
  - today every build already does that at range level, so it isn't new;
  - **send them the S1 fields only if you accept that.**
- A way to stop it for old builds without an extension release (for Liam to decide):
  - for requests with **no** version header whose claim level is `"range"`, answer 422 `{"category":"evidence_unavailable","categoryDetail":"range_only","headline":"Likely £305,000 to £365,000","error":"<one approved sentence>","reportUrl":…}`;
  - 0.4.0 prints any `evidence_unavailable` headline and sentence as they are, with the report link and no Retry.

---

## 3. Sign-in (P1, switch `extension.auth_enabled`)

The flow is OAuth-style, with a one-time code and PKCE. The extension runs `chrome.identity.launchWebAuthFlow({ interactive: true, url })`.

### 3.1 The extension's redirect URL

`https://<extension-id>.chromiumapp.org/cb`, from `chrome.identity.getRedirectURL("cb")`.
- The store build's id is believed to be `iigbncjalcbipdcfgbpinnbgfjplnkin`. **Confirm it on the Web Store dashboard before switching on.**
- Hold the allowed id in a server constant or env var (`EXTENSION_IDS`, comma-separated), so a second id (an unlisted test build) can be added without code.

### 3.2 `GET /my/extension-link` (a page)

**Query:**

| Param | Rule |
|---|---|
| `challenge` | base64url (no padding) of SHA-256(verifier); exactly 43 characters `[A-Za-z0-9_-]` |
| `state` | 22–64 characters `[A-Za-z0-9_-]` |
| `redirect` | must equal `https://<id>.chromiumapp.org/cb` for an id in `EXTENSION_IDS`, character for character |

**Behaviour:**
1. Switch off: 404.
2. Any parameter invalid, or `redirect` not allowed: a 400 page reading "This sign-in link isn't valid." **Never redirect to an unchecked `redirect`.**
3. Not signed in: the normal My Hauscope sign-in (6-digit code, Apple, Google; passkeys stay off), returning to this same URL with the query intact.
4. Signed in: a new-look page reading **"Link Hauscope for Chrome to {email}?"**, with **Link** (primary), **Cancel**, and "Not you? Use another account" (signs out, then step 3).
5. **Link:**
   - store a one-time code (§3.4);
   - write an `extension_linked` event (user id and time, never the code or token);
   - `302` to `{redirect}?code=<code>&state=<state>`.
6. **Cancel:** `302` to `{redirect}?error=access_denied&state=<state>`.

**The code:** 32 random bytes, base64url (43 characters).

### 3.3 `POST /api/extension/auth/exchange`

**Headers:** the key.

**Request:**
```json
{ "code": "<43 chars>", "verifier": "<43–128 chars, [A-Za-z0-9._~-]>" }
```

**Checks, in order:**
- the code's hash exists;
- `used_at` is null;
- `created_at` is under 60 seconds ago;
- base64url(SHA-256(verifier)) equals the stored `challenge`.

Then set `used_at` (atomically: `update … where used_at is null returning`) and mint the token. **A code that fails any check is still burned.**

**200:**
```json
{ "token": "<opaque>", "email": "person@example.com", "expiresAt": "2027-01-03T12:00:00.000Z" }
```
- `token`: `seal("ext:v1", { u: userId, ep: sessionEpoch, x: expiresAtMs })`, using the existing machinery in `lib/my/session.ts`.
- `expiresAt`: issue time + **30 days**, ISO 8601 UTC.

**Errors:**
- 400 `bad_request` (malformed body);
- 400 `invalid_grant` (any failed check: one code, so the reason isn't leaked);
- 429 `rate_limited` (10 a minute per IP);
- 404 `off`.

### 3.4 Table `extension_link_codes`

Migration `scripts/migrate-extension-link-codes-UNAPPLIED.sql`, applied with or after the schema-snapshot commit:

| Column | Type |
|---|---|
| `code_hash` | text primary key: SHA-256 hex of the code; never the code itself |
| `user_id` | uuid, not null |
| `challenge` | text, not null |
| `state` | text, not null |
| `created_at` | timestamptz, not null, default now() |
| `used_at` | timestamptz, null |

Delete rows older than a day on any convenient schedule.

### 3.5 The Bearer token on later calls

`mySessionFromBearer(authorizationHeader)` is new, in `lib/my/session.ts`. It:
- takes `Bearer <token>`;
- opens the `ext:v1` seal;
- requires `x > now`;
- requires `ep === sessionEpoch(u)`, exactly as `mySessionFromToken` does.

So "Sign out everywhere" and Forget me end extension tokens too.
- Missing or invalid token on a route that requires it: 401 `unauthorised`.
- On a route where it's optional (§8): treat the request as signed out. **Never a 401 there.**

### 3.6 `POST /api/extension/auth/sign-out`

**Headers:** the key, Bearer optional. **Body:** `{}`.
- **204, always**, even with no token or an invalid one. No server state changes.
- The extension deletes its own token whatever the answer.

---

## 4. `POST /api/extension/save` (P1, switch `extension.save_enabled`)

**Headers:** the key, **Bearer required**.

**Request:**
```json
{ "listingUrl": "https://www.rightmove.co.uk/properties/123456789#/?channel=RES_BUY", "reportId": "<analyses.id>" }
```

**Steps:**
1. Bearer → user (§3.5), else 401.
2. Validate `listingUrl`: it must match `^https://(www\.)?rightmove\.co\.uk/properties/(\d+)`. Otherwise 400 `bad_request`.
3. Load the analysis by `reportId` (§2.3). None: 404 `not_found`.
4. **The analysis's listing id must equal the listing id in `listingUrl`.** If not, 400 `bad_request`. This stops one listing's id being saved against another's URL.
5. Save it as `applySave(userId, { kind: "report", listingUrl: <the analysis row's listing_url>, areaUpdates: false })`. Use the stored row's URL, so `getShareableAnalysisByListingUrl` inside `applySave` finds it.
   - If `applySave` still finds nothing (the known silent no-op): 409 `not_ready`. **Never return 200 for a save that didn't happen.**
6. `alreadySaved` is true when the user already had this report saved before this call.

**200:**
```json
{ "ok": true, "alreadySaved": false, "myUrl": "https://hauscope.com/my" }
```

**Errors:** 400, 401, 404 `not_found`, 409 `not_ready`, 429 (30 a minute per user), 404 `off`, 500.

---

## 5. `GET /api/extension/homes` (P1, under `extension.save_enabled`)

The person's saved homes, so they count towards compare.

**Headers:** the key, **Bearer required**.

**200:**
```json
{
  "homes": [
    { "reportId": "<analyses.id>", "listingUrl": "https://www.rightmove.co.uk/properties/123456789", "address": "Example Road, Anytown", "savedAt": "2026-12-04T12:00:00.000Z" }
  ]
}
```
- The list is newest first, at most 50.
- Only saved reports with a stored analysis are included. Saved homes from Value My Home (`kind: "home"`) are **not** included.

**Errors:** 401, 429 (30 a minute per user), 404 `off`.

---

## 6. `POST /api/extension/compare` (P1, switch `extension.compare_enabled`)

**Headers:** the key, **Bearer required** (compare is free for signed-in users).

**Request:**
```json
{ "reportIds": ["<id>", "<id>", "<id>"] }
```
- 2 to 4 distinct ids, otherwise 400 `bad_request`.

**Build:**
- Extract the row builder from `app/pro/compare/page.tsx` into `lib/pro/compare-rows.ts`; the page and this route both call it.
- Read the stored analyses only (§2.3): no re-analysis.

**200:**
```json
{
  "rows": [
    {
      "reportId": "<id>",
      "reportUrl": "https://hauscope.com/analysis/<slug>",
      "listingUrl": "https://www.rightmove.co.uk/properties/123456789",
      "address": "Example Road, Anytown",
      "asking": "£315,000",
      "figure": "£335,000",
      "claimLevel": "full",
      "gapWords": "£20,000 below the sales",
      "offer": null,
      "perM2": "£3,462",
      "epcBand": "C",
      "daysListed": 21,
      "sales": 6,
      "thumbUrl": "https://hauscope.com/api/extension/thumb?reportId=<id>"
    }
  ],
  "missing": [],
  "summary": "Example Road is the only one priced below its sales; 7 Sample Way is furthest above.",
  "fullUrl": null
}
```

**Field rules:**
- `rows`: in the order requested. An unknown id goes into `missing` (an array of the ids) instead.
- `figure`, by claim level:
  - `"full"`: the figure, e.g. `"£335,000"`;
  - `"range"`: the range, `"£305,000 to £365,000"`;
  - `"facts"` or `"none"`: `null`.
- `claimLevel`: `"full" | "range" | "facts" | "none"`.
- `gapWords`, in words only:
  - full: `"£20,000 below the sales"`, `"£18,000 above the sales"` or `"In line with the sales"`;
  - range: `"Above the range"`, `"Below the range"` or `"Within the range"`;
  - facts or none: `"No figure for this home"`.
- `offer`: the formatted offer, or `null`. **Never at or above asking**, and null at facts or none.
- `perM2`: asking ÷ floor area, only when the floor area is known; otherwise `null`.
- `epcBand`: one letter `A`–`G`, or `null`.
- `daysListed`: only when `daysOnMarketKnown`; otherwise `null`.
- `sales`: the number of sales behind the figure.
- `thumbUrl`: `null` when `extension.thumb_enabled` is off, or the analysis has no location.
- `summary`: one sentence, in words, **never a ranking or a colour**. `null` if you'd rather not say anything.
- `fullUrl`: where "Open side by side on Hauscope ›" goes, or `null` to hide the link.
  - Today `/pro/compare` is Pro-gated, takes no ids and shows the person's own saved homes, so it can't show the homes chosen here. **Send `null` until a page exists that shows these ids to a signed-in person.**

**Errors:** 400, 401, 429 (20 a minute per user), 404 `off`.

---

## 7. `GET /api/extension/thumb?reportId=<id>` (P1, switch `extension.thumb_enabled`)

**No headers at all** (no key, no version): it's loaded by an `<img>`.

**Steps:**
1. Load the analysis (§2.3) and take its latitude and longitude.
2. Call Street View **metadata** first, with the server key (`GOOGLE_STREET_VIEW_API_KEY`, never `NEXT_PUBLIC_`).
3. If there's imagery, fetch Street View Static at 320×200.

**Responses:**
- **200** `image/jpeg`, with `Cache-Control: public, max-age=86400`;
- **204** when there's no imagery or no location;
- **404** unknown id or switch off;
- **429** at 60 a minute per IP.

**Rules:**
- Don't store the image beyond HTTP caching (Google's terms).
- Log a daily count. The 10,000 a month are free.

---

## 8. `POST /api/extension/alan` (P2, switch `extension.alan_enabled`)

Alan answers inside the panel, with the report Alan's engine, refusals, rate limits and logging.

**Headers:** the key, Bearer **optional** (§3.5).

**Request:**
```json
{
  "reportId": "<analyses.id>",
  "question": "What should I offer?",
  "history": [
    { "role": "user", "text": "Is the asking price fair?" },
    { "role": "alan", "text": "…Alan's earlier reply…" }
  ],
  "conversationId": "<22–64 chars [A-Za-z0-9_-], random per listing per panel>",
  "visitorId": "<22–64 chars, random, kept in the extension's storage>"
}
```
- `question`: 1–500 characters after trimming.
- `history`: at most 20 turns, oldest first, each `text` at most 4,000 characters.

**Build:**
- Load the analysis (§2.3) and build the same context the report page signs for its Alan (the `file` the report route verifies), server-side from the stored result. **Never accept context from the extension.**
- Run `runAlanTurn` exactly as `app/api/alan/route.ts` does: refusals, "never AI unless asked" (`check:alan-words`), broker rules, the alan switch and stopped conversations, rate limit.
- Log with `logTurn` and surface `"extension"` (add it to `isAlanSurface`). Hash the visitor and IP with `hashVisitor` / `hashIp`.

**200:**
```json
{
  "messageId": "<id>",
  "kind": "answer",
  "text": "Alan's reply. Paragraphs separated by a blank line.",
  "links": [ { "label": "See the sales on the full report", "url": "https://hauscope.com/…" } ]
}
```
- `kind` is one of `answer`, `handoff`, `template`, `safe` (`AlanTurnResult.kind`; `error` never reaches a 200).
- `text` is plain text, with paragraphs separated by `\n\n`. **No Markdown or HTML:** the extension prints it as text.
- `links` is optional, at most 3, each `url` on `https://hauscope.com/`. The extension drops any link to another origin.

**Errors:**
- these `error` texts **are shown to the buyer as they are**:
  - 429 `{"error": ALAN_RATE_LIMITED, "code": "rate_limited"}`;
  - 503 `{"error": ALAN_OFF, "code": "alan_off"}`, when Alan is off or the conversation was stopped;
  - 502 `{"error": ALAN_ERROR, "code": "server"}`;
- 400 `bad_request`, 404 `not_found`, 404 `off`.

---

## 9. S1: the panel fields on `POST /api/extension/analyse` (P0, switch `extension.panel_fields_enabled`)

Optional fields on the 200. The extension renders each one when present and ignores it when absent:

```ts
{
  claimLevel?: "full" | "range" | "facts",
  headline?: string,                   // the report's own verdict sentence, in words
  range?: { low: number, high: number, lowFormatted: string, highFormatted: string } | null,
  alanOpening?: string,                // a template, no model call; never "AI", never a broker's name
  chips?: string[]                     // at most 3, each at most 60 characters
}
```

**What the panel does with them:**

| `claimLevel` | The panel shows | Server rules |
|---|---|---|
| `"full"` | the figure (`verdict.fairValue`), the range band if `range` is present, the offer if under asking | as today |
| `"range"` | the **range** as the answer ("£305,000 to £365,000"), **no single figure**, the asking price against the range, the offer if under asking | `range` **must** be present; `verdict.fairValue` may stay (it's only used for the band's scale) |
| `"facts"` | no figure, no range, no offer | `range: null`; omit `suggestedOffer` or send 0 |

- "No number" stays a 422, as today.
- Builds before 0.5.0 see `"range"` as a full figure (§2.4).

**Gate:** `check:extension-panel`, or extend `check:claim-surfaces`. It must check:
- no figure at facts;
- `range` present at range;
- `alanOpening` passes `check:alan-words`.

---

## 10. What the extension does with each answer (for reference)

- **Save:**
  - 401 → deletes its token, then "Sign in again to save";
  - 409 or 5xx → "Couldn't save just now", with Retry;
  - 429 → "That's a lot at once. Try again in a minute.", no Retry;
  - no connection → keeps the save in a local queue and retries when the panel next opens. No background timers.
- **Compare:**
  - 401 → the sign-in again;
  - an empty `rows` → "Couldn't load these homes just now".
- **Thumbnail:** any non-200 → no image.
- **Alan:**
  - 429, 502 and 503 → prints `error` as it is (503 also closes the input);
  - no connection → "Couldn't reach Hauscope. Check your connection.", with Try again.
- **`reportId: null`:** no Save, no compare entry, no Alan questions in the panel. The chips open the report instead.

## 11. The test stand-in

The extension repo's `tests/e2e/standin.mjs` implements §1–§9 as written:
- it returns these exact shapes;
- it **fails the run** if the extension sends a request that breaks this contract (a missing header, an extra or missing field, a bad length);
- it runs on its own for manual checks: `node tests/e2e/standin.mjs`.
