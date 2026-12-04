# Hauscope for Chrome: handover (4 December 2026)

Read this first in a new session.

## Rules

1. **Every build also produces a LOAD-THIS folder** (Liam, 4 Dec 2026): the extension unzipped, with `manifest.json` directly inside, ready for Chrome's "Load unpacked".
   - `npm run zip:<version>` does it: it writes `dist/<version>-LOAD-THIS`, via `scripts/load-this.mjs`, which fails if `manifest.json` isn't at the top.
   - When delivering to Liam:
     - put the zip in `~/Downloads/hauscope-extension/<version>/`;
     - unzip it to `~/Downloads/hauscope-extension/<version>-LOAD-THIS` with `node scripts/load-this.mjs <zip> <folder>`;
     - list the exact folder in `~/Downloads/hauscope-extension/README.md`.
2. **Never change the main Hauscope repo** (`~/dev/hauscope`). List what the server needs for Liam to pass to the build terminal. The contract is `docs/SERVER-CONTRACT.md`; copy any change to `~/Downloads/hauscope-extension/SERVER-CONTRACT.md`.
3. **Don't release 0.5.0 or 0.6.0** until their server parts are live and switched on (Liam's go).
4. **Testing standard:** every check passes three runs in a row (`npm run test:e2e`), with no requests to Rightmove.

## Where things are

**Versions:** one codebase builds every release, with `HSC_RELEASE=0.4.0|0.5.0|0.6.0` (see `lib/release.ts`). A release's switched-off features are compile-time constants, so they're left out of its bundle.

| Version | State |
|---|---|
| **0.4.0** | The side panel. Ships from git tag **`v0.4.0`** (its zip is byte-identical to that tag's build). Ready to upload once hauscope.com/privacy mentions the extension |
| **0.5.0** | Sign-in, save, compare. Built and tested against the stand-in. Waits on contract §2–§7 |
| **0.6.0** | Alan answering in the panel. Waits on §8 as well |

**The spec:** `~/dev/hauscope/docs/research/extension/BUILD-SPEC.md` (final, 4 Dec 2026).

**Tests:**
- `tests/e2e/run.mjs` (per release; `E2E_RELEASE=…`);
- `tests/e2e/standin.mjs`: a strict stand-in for the server contract. Any request outside the contract fails the run;
- `tests/store/screenshots.mjs`: the store images (`STORE_RELEASE=…`).

**Deliverables:** `~/Downloads/hauscope-extension/`, with `README.md` at the top.

## Things that bit before

- `node_modules` once held iCloud placeholder files (`.*.icloud`) after the repo moved out of `~/Documents`, which broke the build. Fix: `npm ci`.
- Don't run two WXT builds at once: they share `.wxt/`.
- Chrome silently retries a dropped request once, so the stand-in simulates "offline" per route (`S.offline`), not as a single drop.
