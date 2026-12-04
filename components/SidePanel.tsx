import { useCallback, useEffect, useRef, useState } from "react";
import { PrimaryLink, Row, SecondaryButton, SecondaryLink, send } from "./ui";
import { AccountLine, CompareEntry, CompareView, SaveButton } from "./Account";
import { AlanChat } from "./AlanChat";
import { ACCOUNT, ALAN_IN_PANEL } from "../lib/release";
import {
  alanChips,
  alanLine,
  chipHref,
  daysListed,
  declineRetry,
  FAILURE_COPY,
  gapWords,
  hasAnswer,
  hasFigure,
  isRangeAnswer,
  money,
  NO_RECEIVER_COPY,
  offerToShow,
  rangeGeometry,
  sourceLine,
  verdictSentence,
} from "../lib/present";
import type {
  AnalyseFailure,
  AuthState,
  Declined,
  ExtensionComparable,
  ExtensionSummary,
  ListingChangedMessage,
  LocalExpert,
  PanelListing,
  PanelState,
  PanelStateMessage,
  ShownMessage,
} from "../lib/types";

/** The side panel (BUILD-SPEC E3). One panel belongs to one tab: the service
 *  worker opens it at sidepanel.html?tabId=N. */

type View =
  | { phase: "loading" }
  | { phase: "no-listing" }
  | { phase: "summary"; listing: PanelListing | null; data: ExtensionSummary }
  | { phase: "declined"; listing: PanelListing | null; declined: Declined }
  | { phase: "failed"; listing: PanelListing | null; failure: AnalyseFailure };

const STILL_READING_MS = 6000;

async function resolveTabId(): Promise<number | null> {
  const fromUrl = Number(new URLSearchParams(location.search).get("tabId"));
  if (Number.isInteger(fromUrl) && fromUrl > 0) return fromUrl;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id ?? null;
}

export function SidePanel() {
  const [tabId, setTabId] = useState<number | null>(null);
  const [view, setView] = useState<View>({ phase: "loading" });
  const [stillReading, setStillReading] = useState(false);
  const [screen, setScreen] = useState<"home" | "compare">("home");
  const [auth, setAuth] = useState<AuthState | null>(null);
  const request = useRef(0);

  // 0.5.0+: who is signed in, asked of the service worker (which alone holds
  // the token), on open and whenever the panel comes back into view.
  useEffect(() => {
    if (!ACCOUNT) return;
    const refresh = () => void send<AuthState>({ type: "AUTH_STATE" }).then((a) => a && setAuth(a));
    refresh();
    const onVisible = () => document.visibilityState === "visible" && refresh();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  const load = useCallback(async (id: number) => {
    const mine = ++request.current;
    setScreen("home");
    setView({ phase: "loading" });
    setStillReading(false);
    const timer = window.setTimeout(() => {
      if (request.current === mine) setStillReading(true);
    }, STILL_READING_MS);
    let state: PanelState | undefined;
    try {
      const msg: PanelStateMessage = { type: "PANEL_STATE", tabId: id };
      state = (await chrome.runtime.sendMessage(msg)) as PanelState | undefined;
    } catch {
      state = undefined;
    } finally {
      window.clearTimeout(timer);
    }
    if (request.current !== mine) return; // a newer listing took over
    if (!state) {
      setView({
        phase: "failed",
        listing: null,
        failure: { ok: false, kind: "offline", error: "no response from service worker" },
      });
      return;
    }
    const { listing, result } = state;
    if (!result) setView({ phase: "no-listing" });
    else if (result.ok === true) setView({ phase: "summary", listing, data: result.data });
    else if (result.ok === "declined") setView({ phase: "declined", listing, declined: result.declined });
    else setView({ phase: "failed", listing, failure: result });
  }, []);

  useEffect(() => {
    let alive = true;
    void resolveTabId().then((id) => {
      if (!alive) return;
      if (id === null) {
        setView({ phase: "no-listing" });
        return;
      }
      setTabId(id);
      void load(id);
    });
    return () => {
      alive = false;
    };
  }, [load]);

  // Rightmove's in-page navigation to another listing: refresh, once.
  useEffect(() => {
    if (tabId === null) return;
    const onMessage = (raw: unknown, sender: chrome.runtime.MessageSender) => {
      const m = raw as ListingChangedMessage | undefined;
      if (m?.type !== "LISTING_CHANGED" || sender.tab?.id !== tabId) return;
      if (m.listingId) void load(tabId);
      else setView({ phase: "no-listing" });
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => chrome.runtime.onMessage.removeListener(onMessage);
  }, [tabId, load]);

  const retry = useCallback(() => {
    if (tabId !== null) void load(tabId);
  }, [tabId, load]);

  const listing = view.phase === "loading" || view.phase === "no-listing" ? null : view.listing;

  return (
    <div className="hsc-flex hsc-min-h-screen hsc-flex-col">
      <Header
        address={listing?.address ?? null}
        loading={view.phase === "loading"}
        stillReading={stillReading}
      />
      <main className="hsc-flex-1 hsc-px-5 hsc-pb-6">
        {ACCOUNT && screen === "compare" && (
          <CompareView auth={auth} onAuth={setAuth} onBack={() => setScreen("home")} />
        )}
        {screen === "home" && view.phase === "summary" && (
          <Summary
            data={view.data}
            listing={view.listing}
            auth={auth}
            onAuth={setAuth}
            onCompare={() => setScreen("compare")}
          />
        )}
        {screen === "home" && view.phase === "declined" && (
          <DeclinedView declined={view.declined} listing={view.listing} onRetry={retry} />
        )}
        {screen === "home" && view.phase === "failed" && (
          <FailedView failure={view.failure} listing={view.listing} onRetry={retry} />
        )}
        {view.phase === "no-listing" && <NoListing />}
        {view.phase === "loading" && <LoadingBody />}
      </main>
      <Footer auth={auth} onAuth={setAuth} />
    </div>
  );
}

// ─── Header ───────────────────────────────────────────────────────────

function Header({
  address,
  loading,
  stillReading,
}: {
  address: string | null;
  loading: boolean;
  stillReading: boolean;
}) {
  return (
    <header className="hs-dark hsc-bg-forest-950 hsc-px-5 hsc-pb-5 hsc-pt-4 hsc-text-on-dark">
      <div className="hs-wordmark" aria-label="Hauscope">
        HAUSCOPE
      </div>
      {address && (
        <p className="hsc-mt-3 hsc-text-[15px] hsc-leading-snug hsc-text-on-dark/80">{address}</p>
      )}
      {loading && (
        <div className="hsc-mt-4" role="status" aria-live="polite">
          <p className="hsc-text-[17px] hsc-leading-snug">
            {stillReading ? "Still reading: the sales take a moment" : "Reading this listing…"}
          </p>
          <div className="hsc-mt-3 hsc-flex hsc-gap-1.5" aria-hidden="true">
            <span className="hs-dot" />
            <span className="hs-dot" />
            <span className="hs-dot" />
          </div>
        </div>
      )}
    </header>
  );
}

// ─── The answer ───────────────────────────────────────────────────────

/** Move focus to the verdict when an answer lands, so a screen reader reads
 *  it first (E12 test 15). */
function useFocusOnMount<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);
  return ref;
}

function Summary({
  data,
  listing,
  auth,
  onAuth,
  onCompare,
}: {
  data: ExtensionSummary;
  listing: PanelListing | null;
  auth: AuthState | null;
  onAuth: (a: AuthState) => void;
  onCompare: () => void;
}) {
  const h1 = useFocusOnMount<HTMLHeadingElement>();
  const figure = hasFigure(data);
  const rangeAnswer = isRangeAnswer(data);
  // Save, compare and Alan's answers all need a report the server can look
  // up (contract §2). Without one the panel is 0.4.0's.
  const reportId = data.reportId && listing ? data.reportId : null;
  const offer = offerToShow(data);
  const gap = gapWords(data);
  const days = daysListed(data);
  const asking = data.verdict.askingPrice || listing?.price || 0;

  return (
    <>
      <section className="hsc-pt-6" aria-label="What the sales say">
        <h1
          ref={h1}
          tabIndex={-1}
          className="hs-rise hsc-font-serif hsc-text-[26px] hsc-font-medium hsc-leading-[1.2] hsc-tracking-[-0.01em] hsc-text-ink"
        >
          {verdictSentence(data)}
        </h1>

        {figure ? (
          <div className="hs-rise hs-rise-2 hsc-mt-5">
            <p className="hsc-text-[15px] hsc-text-ink-2">What the sales support</p>
            <p className="hs-num hsc-mt-1 hsc-text-[44px] hsc-leading-[1.05] hsc-text-ink">
              {money(data.verdict.fairValue)}
            </p>
            {data.range && (
              <RangeBand range={data.range} asking={asking} figure={data.verdict.fairValue} />
            )}
          </div>
        ) : rangeAnswer ? (
          <div className="hs-rise hs-rise-2 hsc-mt-5">
            <p className="hsc-text-[15px] hsc-text-ink-2">What the sales support</p>
            <p className="hs-num hsc-mt-1 hsc-text-[34px] hsc-leading-[1.1] hsc-text-ink">
              {data.range!.lowFormatted} to {data.range!.highFormatted}
            </p>
            <RangeBand range={data.range!} asking={asking} figure={null} />
          </div>
        ) : (
          <p className="hs-rise hs-rise-2 hsc-mt-4 hsc-text-[17px] hsc-text-ink-2">
            We don't put a figure on this home. The full report lists the sales we looked at.
          </p>
        )}

        <dl className="hs-rise hs-rise-3 hsc-mt-5">
          {asking > 0 && (
            <Row label="Asking price">
              <span className="hs-num hsc-flex hsc-items-center hsc-justify-end hsc-gap-2 hsc-text-[21px] hsc-text-asking">
                <span aria-hidden="true" className="hsc-inline-block hsc-h-2 hsc-w-2 hsc-rounded-full hsc-bg-asking" />
                {money(asking)}
              </span>
              {gap && <span className="hsc-block hsc-text-right hsc-text-[15px] hsc-text-ink-2">{gap}</span>}
            </Row>
          )}
          {offer && (
            <Row label="Suggested opening offer">
              <span className="hs-num hsc-text-[21px] hsc-text-ink">{offer}</span>
            </Row>
          )}
        </dl>

        {hasAnswer(data) && (
          <p className="hsc-mt-3 hsc-text-[13px] hsc-leading-[1.45] hsc-text-ink-3">{sourceLine(data)}</p>
        )}
      </section>

      <Sales items={data.comparables} />

      {days && (
        <p className="hsc-mt-5 hsc-border-t hsc-border-line hsc-pt-4 hsc-text-[15px] hsc-text-ink-2">{days}</p>
      )}

      {ALAN_IN_PANEL && reportId ? <AlanChat data={data} reportId={reportId} /> : <Alan data={data} />}

      {ACCOUNT && reportId && listing ? (
        <div className="hsc-mt-6 hsc-flex hsc-flex-col hsc-gap-3">
          <SaveButton listing={listing} reportId={reportId} auth={auth} onAuth={onAuth} />
          <SecondaryLink href={data.reportUrl}>See the full report</SecondaryLink>
          <CompareEntry refreshKey={`${listing.listingId}:${auth?.signedIn ?? false}`} onOpen={onCompare} onAuth={onAuth} />
        </div>
      ) : (
        <div className="hsc-mt-6">
          <PrimaryLink href={data.reportUrl}>See the full report</PrimaryLink>
        </div>
      )}

      {data.localExpert && <Broker expert={data.localExpert} />}
    </>
  );
}

/** The likely range as a band, with the figure as a tick and the asking price
 *  as a dot in the asking colour. Only drawn once the server sends `range`
 *  (S1). */
function RangeBand({
  range,
  asking,
  figure,
}: {
  range: NonNullable<ExtensionSummary["range"]>;
  asking: number;
  /** The figure's tick, or null at claim level "range" (no single figure). */
  figure: number | null;
}) {
  const anchor = figure ?? (range.low + range.high) / 2;
  const g = rangeGeometry(range.low, range.high, asking > 0 ? asking : anchor, anchor);
  const label =
    `Likely range ${range.lowFormatted} to ${range.highFormatted}` +
    (asking > 0 ? `. Asking price ${money(asking)}.` : ".");
  return (
    <div className="hsc-mt-4" role="img" aria-label={label}>
      <p className={`hsc-text-[15px] hsc-text-ink-2 ${figure === null ? "hsc-sr-only" : ""}`} aria-hidden="true">
        Likely range{" "}
        <span className="hs-num hsc-text-ink">
          {range.lowFormatted} to {range.highFormatted}
        </span>
      </p>
      <div className="hsc-relative hsc-mt-3 hsc-h-6" aria-hidden="true">
        <div className="hsc-absolute hsc-inset-x-0 hsc-top-[11px] hsc-h-[2px] hsc-bg-line" />
        <div
          className="hsc-absolute hsc-top-[7px] hsc-h-[10px] hsc-rounded-full hsc-bg-band"
          style={{ left: `${g.bandLeft}%`, width: `${g.bandRight - g.bandLeft}%` }}
        />
        {figure !== null && (
          <div
            className="hsc-absolute hsc-top-[3px] hsc-h-[18px] hsc-w-[2px] hsc-bg-forest-700"
            style={{ left: `calc(${g.figure}% - 1px)` }}
          />
        )}
        {asking > 0 && (
          <div
            className="hsc-absolute hsc-top-[6px] hsc-h-3 hsc-w-3 hsc-rounded-full hsc-border-2 hsc-border-paper hsc-bg-asking"
            style={{ left: `calc(${g.asking}% - 6px)` }}
          />
        )}
      </div>
    </div>
  );
}

/** Three of the sales the valuation used, in the engine's own order, printed
 *  exactly as the server formatted them. Nothing at all when there are none
 *  (Scotland's regional index has none). */
function Sales({ items }: { items?: ExtensionComparable[] }) {
  if (!items || items.length === 0) return null;
  return (
    <section className="hs-rise hs-rise-4 hsc-mt-8" aria-labelledby="hs-sales">
      <h2 id="hs-sales" className="hsc-font-serif hsc-text-[21px] hsc-font-medium hsc-leading-tight hsc-text-ink">
        Sales behind the figure
      </h2>
      <ul className="hsc-mt-2">
        {items.map((c, i) => (
          <li
            key={`${c.address}-${i}`}
            className="hsc-flex hsc-items-baseline hsc-justify-between hsc-gap-4 hsc-border-t hsc-border-line hsc-py-3 first:hsc-border-t-0"
          >
            <div className="hsc-min-w-0">
              <p className="hsc-text-[15px] hsc-leading-snug hsc-text-ink">{c.address}</p>
              <p className="hsc-mt-0.5 hsc-text-[15px] hsc-leading-snug hsc-text-ink-2">
                {[c.soldDate ? `Sold ${c.soldDate}` : null, c.distance].filter(Boolean).join(" · ")}
              </p>
            </div>
            <p className="hs-num hsc-shrink-0 hsc-text-[19px] hsc-text-ink">{c.soldPrice}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Alan({ data }: { data: ExtensionSummary }) {
  const chips = alanChips(data);
  return (
    <section className="hsc-mt-6 hsc-rounded-[20px] hsc-bg-surface hsc-p-4 hsc-shadow-float" aria-label="Alan">
      <div className="hsc-flex hsc-items-start hsc-gap-3">
        <img
          src="/images/alan-cutout-128.png"
          alt=""
          width={48}
          height={48}
          className="hsc-h-12 hsc-w-12 hsc-shrink-0 hsc-rounded-full hsc-bg-sunk hsc-ring-1 hsc-ring-line"
        />
        <div className="hsc-min-w-0">
          <p className="hsc-text-[15px] hsc-font-semibold hsc-text-ink">Alan</p>
          <p className="hsc-mt-1 hsc-font-serif hsc-text-[20px] hsc-italic hsc-leading-[1.35] hsc-text-ink">
            {alanLine(data)}
          </p>
        </div>
      </div>
      <ul className="hsc-mt-4 hsc-flex hsc-flex-wrap hsc-gap-2" aria-label="Ask Alan on Hauscope">
        {chips.map((chip) => (
          <li key={chip}>
            <a
              href={chipHref(data.reportUrl, chip)}
              target="_blank"
              rel="noopener noreferrer"
              className="hsc-inline-flex hsc-min-h-[40px] hsc-items-center hsc-rounded-full hsc-border hsc-border-line-strong hsc-px-4 hsc-text-[15px] hsc-text-ink hsc-no-underline hover:hsc-bg-sunk"
            >
              {chip}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The area's broker, in the panel only, never on the portal's page. One
 *  appearance is counted when at least half of it has been in view for a
 *  second (docs/extension/local-expert-v1.md), once per token. */
function Broker({ expert }: { expert: LocalExpert }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let timer: number | undefined;
    let sent = false;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (sent) return;
        if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
          timer = window.setTimeout(() => {
            sent = true;
            io.disconnect();
            const msg: ShownMessage = { type: "SHOWN", token: expert.token };
            chrome.runtime.sendMessage(msg).catch(() => {});
          }, 1000);
        } else if (timer !== undefined) {
          window.clearTimeout(timer);
          timer = undefined;
        }
      },
      { threshold: [0, 0.5, 1] },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [expert.token]);

  return (
    <section ref={ref} className="hsc-mt-6 hsc-rounded-[20px] hsc-bg-surface hsc-p-4" aria-label="Your local expert">
      <p className="hsc-text-[15px] hsc-text-ink-2">Your local expert</p>
      <p className="hsc-mt-1 hsc-text-[17px] hsc-text-ink">
        {expert.name}, {expert.firm}
      </p>
      <p className="hsc-mt-1 hsc-text-[13px] hsc-leading-[1.45] hsc-text-ink-3">{expert.fcaLine}</p>
      <a
        href={expert.pageUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="hsc-mt-2 hsc-inline-block hsc-text-[15px] hsc-font-semibold hsc-text-forest-800 hsc-underline hsc-underline-offset-2"
      >
        Their page ›
      </a>
    </section>
  );
}

// ─── Declines and failures ────────────────────────────────────────────

function AskingOnly({ listing }: { listing: PanelListing | null }) {
  if (!listing?.price) return null;
  return (
    <dl className="hsc-mt-5">
      <Row label="Asking price">
        <span className="hs-num hsc-text-[21px] hsc-text-asking">{money(listing.price)}</span>
      </Row>
    </dl>
  );
}

function DeclinedView({
  declined,
  listing,
  onRetry,
}: {
  declined: Declined;
  listing: PanelListing | null;
  onRetry: () => void;
}) {
  const h1 = useFocusOnMount<HTMLHeadingElement>();
  return (
    <section className="hsc-pt-6">
      <h1
        ref={h1}
        tabIndex={-1}
        className="hs-rise hsc-font-serif hsc-text-[26px] hsc-font-medium hsc-leading-[1.2] hsc-tracking-[-0.01em] hsc-text-ink"
      >
        {declined.headline ?? "No figure for this home"}
      </h1>
      <p className="hs-rise hs-rise-2 hsc-mt-3 hsc-text-[17px] hsc-text-ink-2">{declined.message}</p>
      <AskingOnly listing={listing} />
      <div className="hsc-mt-6 hsc-flex hsc-flex-col hsc-gap-3">
        {declined.reportUrl && <PrimaryLink href={declined.reportUrl}>See the full report</PrimaryLink>}
        {declineRetry(declined.detail) && <SecondaryButton onClick={onRetry}>Try again</SecondaryButton>}
      </div>
    </section>
  );
}

function FailedView({
  failure,
  listing,
  onRetry,
}: {
  failure: AnalyseFailure;
  listing: PanelListing | null;
  onRetry: () => void;
}) {
  const h1 = useFocusOnMount<HTMLHeadingElement>();
  const copy = FAILURE_COPY[failure.kind];
  const noReceiver = failure.kind === "extract_failed" && failure.error === "no_receiver";
  // A letting is the one case where the SERVER's sentence is printed: it is
  // buyer copy the main app already wrote. Every other kind's message is a
  // diagnostic for us and is never shown.
  const detail = failure.kind === "not_a_sale" && failure.error ? failure.error : null;
  return (
    <section className="hsc-pt-6">
      <h1
        ref={h1}
        tabIndex={-1}
        className="hsc-font-serif hsc-text-[26px] hsc-font-medium hsc-leading-[1.2] hsc-tracking-[-0.01em] hsc-text-ink"
      >
        {noReceiver ? NO_RECEIVER_COPY : copy.text}
      </h1>
      {detail && <p className="hsc-mt-3 hsc-text-[17px] hsc-text-ink-2">{detail}</p>}
      <AskingOnly listing={listing} />
      {copy.retry && (
        <div className="hsc-mt-6">
          <SecondaryButton onClick={onRetry}>Try again</SecondaryButton>
        </div>
      )}
    </section>
  );
}

function NoListing() {
  return (
    <section className="hsc-pt-6">
      <h1 className="hsc-font-serif hsc-text-[26px] hsc-font-medium hsc-leading-[1.2] hsc-text-ink">
        Open a Rightmove listing
      </h1>
      <p className="hsc-mt-3 hsc-text-[17px] hsc-text-ink-2">
        Hauscope reads the home you're looking at and shows what the sales nearby say it's worth.
      </p>
    </section>
  );
}

/** Still shapes, no shimmer: something is coming, nothing pretends to be a
 *  number. */
function LoadingBody() {
  return (
    <div className="hsc-pt-6" aria-hidden="true">
      <div className="hsc-h-7 hsc-w-4/5 hsc-rounded-md hsc-bg-band" />
      <div className="hsc-mt-6 hsc-h-11 hsc-w-1/2 hsc-rounded-md hsc-bg-band" />
      <div className="hsc-mt-6 hsc-h-px hsc-bg-line" />
      <div className="hsc-mt-4 hsc-h-5 hsc-w-full hsc-rounded-md hsc-bg-band/70" />
      <div className="hsc-mt-4 hsc-h-5 hsc-w-full hsc-rounded-md hsc-bg-band/70" />
    </div>
  );
}

function Footer({ auth, onAuth }: { auth: AuthState | null; onAuth: (a: AuthState) => void }) {
  return (
    <footer className="hsc-border-t hsc-border-line hsc-px-5 hsc-py-4">
      <p className="hsc-text-[13px] hsc-leading-[1.45] hsc-text-ink-3">
        Hauscope reads only the listing you're looking at.
      </p>
      {ACCOUNT && <AccountLine auth={auth} onAuth={onAuth} />}
    </footer>
  );
}
