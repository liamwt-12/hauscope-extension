# Hauscope for Chrome

Start with `docs/HANDOVER.md`: the state of each release, and the rules.

**Every build also produces a LOAD-THIS folder:** the unzipped extension, with `manifest.json` directly inside, for Chrome's "Load unpacked".
- `npm run zip:<version>` makes it in `dist/`.
- Deliveries go to `~/Downloads/hauscope-extension/<version>-LOAD-THIS`, listed in that folder's `README.md`.
