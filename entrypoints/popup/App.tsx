export function App() {
  // READ FROM THE MANIFEST, NEVER HARD-CODED. This line said "v0.1" while the
  // manifest said 0.2.0 — a hand-maintained copy of a number that already
  // exists, which drifted the first time the real one moved and would have
  // drifted again on the next release.
  const { version } = chrome.runtime.getManifest();
  return (
    <div className="hsc-min-w-[320px] hsc-bg-cream hsc-p-5 hsc-font-sans hsc-text-ink">
      <h1 className="hsc-font-serif hsc-font-medium hsc-text-[28px] hsc-leading-none hsc-text-forest">
        Hauscope
      </h1>
      <p className="hsc-mt-3 hsc-text-[13px] hsc-leading-snug hsc-text-muted">
        Open any Rightmove listing to see how the asking price compares to
        real local sales evidence — straight on the page.
      </p>
      <p className="hsc-mt-4 hsc-text-[11px] hsc-uppercase hsc-tracking-[0.18em] hsc-text-muted">
        v{version} · Rightmove only
      </p>
    </div>
  );
}
