/** The welcome page, bundled with the extension (it opens on install, and
 *  when the toolbar icon is pressed away from a listing). BUILD-SPEC E2/S8
 *  put it at hauscope.com/extension/welcome; until that page exists this one
 *  needs nothing from the server. */
export function Welcome() {
  const { version } = chrome.runtime.getManifest();
  return (
    <div className="hsc-min-h-screen hsc-bg-paper">
      <header className="hs-dark hsc-bg-forest-950 hsc-text-on-dark">
        <div className="hsc-mx-auto hsc-max-w-[720px] hsc-px-5 hsc-pb-14 hsc-pt-8 md:hsc-px-8">
          <div className="hs-wordmark">HAUSCOPE</div>
          <h1 className="hs-rise hsc-mt-10 hsc-font-serif hsc-text-[42px] hsc-font-medium hsc-leading-[1.04] hsc-tracking-[-0.015em] md:hsc-text-[56px]">
            See what a home is worth, beside the listing.
          </h1>
          <p className="hs-rise hs-rise-2 hsc-mt-4 hsc-max-w-[34em] hsc-text-[18px] hsc-leading-[1.55] hsc-text-on-dark/80">
            Open a Rightmove listing, press the Hauscope icon, and a panel opens beside it with what the
            real sales nearby say.
          </p>
        </div>
      </header>

      <main className="hsc-mx-auto hsc-max-w-[720px] hsc-px-5 hsc-py-12 md:hsc-px-8">
        <ol className="hsc-m-0 hsc-list-none hsc-p-0">
          <Step n={1} title="Pin Hauscope">
            Press the puzzle-piece icon at the top right of Chrome, then the pin beside Hauscope, so the
            icon stays in your toolbar.
          </Step>
          <Step n={2} title="Open any Rightmove listing">
            A small dot on the Hauscope icon tells you it can read the home you're on.
          </Step>
          <Step n={3} title="Press the icon">
            The panel opens beside the listing: the verdict in words, the figure the sales support, three
            of those sales, and Alan, who has already read it.
          </Step>
        </ol>

        <section className="hsc-mt-12 hsc-rounded-[20px] hsc-bg-sunk hsc-p-6">
          <h2 className="hsc-font-serif hsc-text-[26px] hsc-font-medium hsc-leading-[1.2] hsc-text-ink">
            What Hauscope reads
          </h2>
          <p className="hsc-mt-3 hsc-text-[17px] hsc-text-ink-2">
            Only the listing on your screen, and only when you open the panel: its price, address,
            bedrooms, type, when it was listed and the agent's name. It doesn't add anything to
            Rightmove's page, read your browsing or other sites, or collect price histories.
          </p>
          <a
            href="https://hauscope.com/extension-privacy"
            target="_blank"
            rel="noopener noreferrer"
            className="hsc-mt-4 hsc-inline-block hsc-text-[17px] hsc-font-semibold hsc-text-forest-800 hsc-underline hsc-underline-offset-2"
          >
            Our privacy policy
          </a>
        </section>

        <p className="hsc-mt-10 hsc-text-[13px] hsc-text-ink-3">Hauscope for Chrome, version {version}</p>
      </main>
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="hsc-flex hsc-gap-5 hsc-border-t hsc-border-line hsc-py-6 first:hsc-border-t-0 first:hsc-pt-0">
      <span className="hs-num hsc-w-8 hsc-shrink-0 hsc-text-[34px] hsc-leading-none hsc-text-forest-700">{n}</span>
      <div>
        <h2 className="hsc-font-serif hsc-text-[26px] hsc-font-medium hsc-leading-[1.2] hsc-text-ink">{title}</h2>
        <p className="hsc-mt-2 hsc-text-[17px] hsc-text-ink-2">{children}</p>
      </div>
    </li>
  );
}
