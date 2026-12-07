# Brief for the main build terminal: the "range only" decline for old extension builds

**From:** the extension terminal, 7 December 2026.

**The decision (Liam):** 0.4.0 ships now, with the problem below; this fix follows on the server, with no extension release.

**The contract:** `docs/SERVER-CONTRACT.md` §2.4 in the extension repo (copy at `~/Downloads/hauscope-extension/SERVER-CONTRACT.md`).

## The problem

Today, for a home at claim level **"range"** (FR-94: the report shows a range, not one figure), `POST /api/extension/analyse` answers 200 with `verdict.fairValue`. The extensions print that as one figure:
- the store's **0.3.0** does;
- **0.4.0** does, whether `extension.panel_fields_enabled` is on or off (it treats `claimLevel: "range"` as a full figure).

**0.5.0 and later** handle "range" properly, and they send `x-hauscope-extension-version`. 0.3.0 and 0.4.0 send no version header.

## The change

**Switch:** new `extension.range_decline_enabled` (absent = off). Add it to `EXT_SWITCH` in `lib/extension/server.ts`, and leave it off until Liam's go.

**The rule:** when the switch is on, **the request has no `x-hauscope-extension-version` header**, and the home's claim level is `"range"`, answer **422** in place of the 200. Every other case is unchanged.

### The 422 body (exact)

```json
{
  "error": "The nearby sales put this home in a range, not at one figure. The full report shows the sales behind it.",
  "category": "evidence_unavailable",
  "categoryDetail": "range_only",
  "headline": "Likely £305,000 to £365,000",
  "reportUrl": "<bridgeReportUrl(body.url)>"
}
```

- **`headline`:** `` `Likely ${lowFormatted} to ${highFormatted}` ``.
  - The two figures are the report's own range, split exactly as `panelFields` does in `lib/extension/panel-fields.ts`: `parsed.fairValueRange` split on `–`, trimmed, printed as they are (`£305,000`).
  - Use "to", not a dash.
  - If the range won't parse (low or high is 0, or high < low), don't decline: send the 200 as today.
- **`error`:**
  - The first sentence is `RANGE_VERDICT` (`lib/free/free-copy.ts`), copy that's already approved.
  - The second sentence, "The full report shows the sales behind it.", is a **⚠ draft for the Copy Checkpoint**. Give it an ID beside `EXTENSION_NO_NUMBER_*` in `lib/extension/analyse-summary.ts`.
- **`category`:** stays `"evidence_unavailable"`, the one refusal category old builds handle; `categoryDetail` is additive.
- **No `localExpert`** (only beside a 200), and no `range`, `claimLevel` or offer fields.

## Files

1. **`lib/extension/analyse-summary.ts`:**
   - add `EXTENSION_RANGE_ONLY_MESSAGE` and `rangeOnlyDecline(range, reportUrl)`, which returns the body above;
   - add `"range_only"` to the `categoryDetail` union.
2. **`lib/extension/panel-fields.ts`:** export a small `claimRange(parsed)` → `{ level, range }`, reusing `panelFields`'s level and range logic, so both paths agree.
3. **`lib/extension/server.ts`:** `EXT_SWITCH.rangeDecline = "extension.range_decline_enabled"`.
4. **`app/api/extension/analyse/route.ts`:**
   - read the switch alongside `reportIdsOn` / `panelOn` / `timingOn`;
   - `const oldBuild = !request.headers.get("x-hauscope-extension-version")`.
   - **Live path** (after `buildExtensionResponse`, about line 591):
     - when `summary` is a 200, the switch is on, `oldBuild` is true and `claimRange(parsed).level === "range"` with a parseable range, return `done(NextResponse.json(rangeOnlyDecline(…), { status: 422 }), "range_only")`.
     - **Still call `recordExtensionCheck` first, with the full summary.** The check happened, the cache must hold the 200 for newer builds, and the decline is decided per request, never stored.
     - **Always store `claimLevel` and `range` in the stored summary,** whatever `panelOn` is, so the cache path can decide too.
     - **When `panelOn` is off, send the 200 through `withoutPanelFields`,** as the cache path already does. Today's live path returns `summary` as it is, so without this the fields would leak into responses.
   - **Cache path** (about line 424): apply the same rule to the cached summary, using its stored `claimLevel` and `range`.
     - A summary cached before this change has no `claimLevel`: answer it as today (at most 24 hours).
   - **Don't parse a second time to decide,** on either path.
5. **A gate, `check:extension-range-decline`,** in `package.json` / `scripts/`. It must fail before the change and pass after (Liam's standing rule). It checks that:
   - range level, no header, switch on → 422, body exactly as above;
   - range level, `x-hauscope-extension-version: 0.5.0` → 200, unchanged;
   - full and facts levels, no header → 200, unchanged;
   - switch off → 200, unchanged, byte for byte;
   - the cache path follows the same rule;
   - an unparseable range → 200.

## How to test with the real extensions (switch on, on a staging deploy or with Liam's go)

**Pick a listing whose report is at claim level "range"** (any `analyses` row where `claimLevel(result).level === "range"`). Open each of these on it in turn, with no other Hauscope extension enabled:

| Build | How to load | What it sends | What should show |
|---|---|---|---|
| **0.3.0** (the store, today) | install from the store | no version header | The top bar reads "Couldn't analyse this listing yet", no figure, no Retry. 0.3.0 doesn't print the server's words for declines, so the headline isn't shown; the wrong figure is gone |
| **0.4.0** | `~/Downloads/hauscope-extension/0.4.0-LOAD-THIS` (Load unpacked) | no version header | Panel heading "Likely £X to £Y", the sentence below it, the asking price, "See the full report", **no figure, no Retry** |
| **0.5.0** | `~/Downloads/hauscope-extension/0.5.0-LOAD-THIS` | `x-hauscope-extension-version: 0.5.0` | **The 200 as today:** no decline. With `panel_fields_enabled` on it shows the range as the answer; with it off, a figure (0.5.0's own behaviour, a separate decision) |

**Also check:**
- a **full**-level listing in 0.3.0 and 0.4.0 still shows its figure;
- opening the same range listing a second time within 24 hours (the cache path) behaves the same;
- the S7 timing events record outcome `range_only`.

**From a shell** (the key is the build-time `EXTENSION_API_KEY`), POST the same body twice: once without the version header (expect 422 `range_only`), once with `-H 'x-hauscope-extension-version: 0.5.0'` (expect 200).

**Nothing changes in the extension repo.** The extension terminal can add a `range_only` case to its test stand-in after this ships.
