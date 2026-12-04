import { useCallback, useEffect, useState } from "react";
import { extractRightmoveListing } from "../extractors/rightmove";
import { setDismissed } from "../cache";
import type {
  AnalyseErrorKind,
  AnalyseMessage,
  AnalyseResponse,
  ExtensionComparable,
  ExtensionSummary,
} from "../types";

type Phase = "loading" | "success" | "error";

type Failure = { kind: AnalyseErrorKind; error: string };

/** What the bar says, and whether it offers a way forward.
 *
 *  ⚠ RETRY IS NOT DECORATION. It appears only where pressing it could
 *  plausibly produce a different answer. The bar used to render one
 *  undifferentiated "Couldn't analyse this listing · Retry" for every
 *  failure — including a rental listing we had read perfectly, a rate limit
 *  that retrying makes worse, and a missing build key no buyer can fix. A
 *  button that cannot work is worse than no button: it tells someone the
 *  problem is theirs to solve.
 *
 *  `unavailable` gets no retry either. We reached the server, it ran the full
 *  parse, and it could not read the listing. Pressing again buys the same
 *  answer and another parse. */
const FAILURE_COPY: Record<
  AnalyseErrorKind,
  { text: string; retry: boolean }
> = {
  extract_failed: { text: "Couldn’t read this listing", retry: true },
  // Terminal, and the only kind whose sentence comes from the server rather
  // than this table — see the error branch below.
  not_a_sale: { text: "", retry: false },
  unavailable: { text: "Couldn’t analyse this listing yet", retry: false },
  rate_limited: { text: "Too many checks just now — try again shortly", retry: false },
  config: { text: "Hauscope is unavailable right now", retry: false },
  server: { text: "Something went wrong at our end", retry: true },
  offline: { text: "Couldn’t reach Hauscope", retry: true },
};

type PanelProps = {
  listingId: string;
  initialCollapsed: boolean;
  /** Notifies the content script so it can push the page down (bar) or
   *  release it (collapsed tab). Not called for the initial state —
   *  the content script already set the offset from the same flag. */
  onCollapsedChange: (collapsed: boolean) => void;
};

// Verdicts are words, never colours (FR-86): every label prints in the same
// on-dark cream, and only the copy changes.
const VERDICT_TONE: Record<
  ExtensionSummary["verdict"]["label"],
  { color: string; copy: string }
> = {
  "significant-above": { color: "#f5f4f0", copy: "above evidence" },
  "marginal-above": { color: "#f5f4f0", copy: "above evidence" },
  "in-range": { color: "#f5f4f0", copy: "in line" },
  "marginal-below": { color: "#f5f4f0", copy: "below evidence" },
  "significant-below": { color: "#f5f4f0", copy: "below evidence" },
};

const BAR =
  "hsc-fixed hsc-top-0 hsc-left-0 hsc-right-0 hsc-z-[999999] hsc-flex hsc-h-14 hsc-items-center hsc-gap-4 hsc-border-b hsc-border-on-dark/10 hsc-bg-forest-950 hsc-px-4 hsc-font-sans hsc-text-on-dark max-[699px]:hsc-h-10 max-[699px]:hsc-gap-3 max-[699px]:hsc-px-3";

/** Top-level bar rendered inside the content-script shadow DOM. Owns
 *  the lifecycle for one listing — re-mounted by the content script
 *  when the SPA-navigation observer detects a listing change. */
export function Panel({ listingId, initialCollapsed, onCollapsedChange }: PanelProps) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [data, setData] = useState<ExtensionSummary | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [retryToken, setRetryToken] = useState(0);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      setPhase("loading");
      setData(null);
      setFailure(null);
      try {
        // Synchronous since the postcodes.io round-trip was removed — there
        // is no longer anything to await before the message goes out.
        const extracted = extractRightmoveListing();
        if (!extracted) {
          setFailure({ kind: "extract_failed", error: "extractor returned null" });
          setPhase("error");
          return;
        }
        const message: AnalyseMessage = { type: "ANALYSE", payload: extracted };
        const response = (await chrome.runtime.sendMessage(message)) as
          | AnalyseResponse
          | undefined;
        if (cancelled) return;
        if (response?.ok === true) {
          setData(response.data);
          setPhase("success");
        } else if (response?.ok === "declined") {
          // The bar predates declines; it says what 0.3.0 said.
          setFailure({ kind: "unavailable", error: response.declined.message });
          setPhase("error");
        } else {
          // No response at all means nothing was listening — the service
          // worker is gone or the extension was reloaded under us.
          setFailure(
            response ?? { kind: "offline", error: "no response from background" },
          );
          setPhase("error");
        }
      } catch (err) {
        if (!cancelled) {
          setFailure({
            kind: "offline",
            error: err instanceof Error ? err.message : "send failed",
          });
          setPhase("error");
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [listingId, retryToken]);

  const updateCollapsed = useCallback(
    (next: boolean) => {
      setCollapsed(next);
      onCollapsedChange(next);
      void setDismissed(listingId, next);
    },
    [listingId, onCollapsedChange],
  );

  // ─── Collapsed tab ──────────────────────────────────────────────────
  if (collapsed) {
    return (
      <button
        type="button"
        onClick={() => updateCollapsed(false)}
        aria-label="Show Hauscope"
        className="hsc-fixed hsc-top-0 hsc-right-0 hsc-z-[999999] hsc-flex hsc-h-9 hsc-w-9 hsc-items-center hsc-justify-center hsc-rounded-bl-lg hsc-bg-forest-950 hsc-text-on-dark hsc-shadow-lg hover:hsc-bg-forest-950/90"
      >
        <HMark className="hsc-h-4 hsc-w-4" />
      </button>
    );
  }

  // ─── Loading ────────────────────────────────────────────────────────
  if (phase === "loading") {
    return (
      <div className={`${BAR} hsc-relative`}>
        <div className="hsc-flex hsc-w-full hsc-items-center hsc-justify-center hsc-gap-2 hsc-animate-pulse">
          <HMark className="hsc-h-4 hsc-w-4 hsc-text-on-dark" />
          <span className="hsc-text-[11px] hsc-font-medium hsc-text-on-dark/80">
            Hauscope · Analysing…
          </span>
        </div>
        <div
          className="hsc-absolute hsc-bottom-0 hsc-inset-x-0 hsc-h-[2px] hsc-animate-shimmer"
          style={{
            backgroundImage:
              "linear-gradient(90deg, transparent 0%, rgba(182,227,198,.9) 50%, transparent 100%)",
            backgroundSize: "200% 100%",
          }}
        />
      </div>
    );
  }

  // ─── Error ──────────────────────────────────────────────────────────
  if (phase === "error" || !data) {
    const kind = failure?.kind ?? "extract_failed";
    const copy = FAILURE_COPY[kind];
    // A letting is the one case where the SERVER's sentence is the right
    // thing to print: RENTAL_REFUSAL_MESSAGE is buyer copy the main app
    // already wrote, and rewording it here would put two versions of one
    // refusal in front of people. Every other kind's message is a diagnostic
    // built for us — provider names, missing fields, paths tried — and is
    // never rendered.
    const text =
      kind === "not_a_sale" && failure?.error ? failure.error : copy.text;
    return (
      <div className={BAR}>
        <Brand />
        <Divider />
        <span
          className="hsc-min-w-0 hsc-truncate hsc-text-[11px] hsc-text-on-dark/70"
          title={text}
        >
          {text}
        </span>
        {copy.retry && (
          <button
            type="button"
            onClick={() => setRetryToken((n) => n + 1)}
            className="hsc-shrink-0 hsc-text-[11px] hsc-font-medium hsc-text-mint hover:hsc-underline"
          >
            Retry
          </button>
        )}
        <button
          type="button"
          onClick={() => updateCollapsed(true)}
          aria-label="Dismiss"
          className="hsc-ml-auto hsc-flex hsc-h-6 hsc-w-6 hsc-items-center hsc-justify-center hsc-rounded-full hsc-text-on-dark/60 hover:hsc-bg-on-dark/10 hover:hsc-text-on-dark"
        >
          ×
        </button>
      </div>
    );
  }

  // ─── Success ────────────────────────────────────────────────────────
  const tone = VERDICT_TONE[data.verdict.label];
  return (
    <div className={BAR}>
      <Brand />
      <Divider />

      <div className="hsc-flex hsc-items-baseline hsc-gap-2">
        <span
          className="hsc-font-serif hsc-text-[22px] hsc-leading-none hsc-tabular-nums"
          style={{ color: tone.color }}
        >
          {data.verdict.gapFormatted}
        </span>
        <span className="hsc-text-[10px] hsc-text-on-dark/60 max-[699px]:hsc-hidden">
          {tone.copy}
        </span>
      </div>

      <Comparables items={data.comparables} />

      <Divider className="max-[1199px]:hsc-hidden" />
      <span className="hsc-whitespace-nowrap hsc-text-[13px] hsc-font-medium hsc-text-on-dark max-[1199px]:hsc-hidden">
        Offer {data.suggestedOfferFormatted}
      </span>

      <Divider className="max-[1199px]:hsc-hidden" />
      <span className="hsc-whitespace-nowrap hsc-text-[11px] hsc-text-on-dark/50 max-[1199px]:hsc-hidden">
        {statsLine(data)}
      </span>

      <div className="hsc-ml-auto hsc-flex hsc-items-center hsc-gap-2">
        <a
          href={data.reportUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="hsc-whitespace-nowrap hsc-rounded-full hsc-bg-forest-800 hsc-px-3 hsc-py-1 hsc-text-[11px] hsc-font-medium hsc-text-on-dark hover:hsc-bg-forest-800/90"
        >
          See full report →
        </a>
        <button
          type="button"
          onClick={() => updateCollapsed(true)}
          aria-label="Dismiss"
          className="hsc-flex hsc-h-6 hsc-w-6 hsc-items-center hsc-justify-center hsc-rounded-full hsc-text-on-dark/60 hover:hsc-bg-on-dark/10 hover:hsc-text-on-dark"
        >
          ×
        </button>
      </div>
    </div>
  );
}

/** The stats line. Duration is gated on PROVENANCE, not on the number being
 *  present: when the listing carried no first-listed date the server's parse
 *  falls back to a constant 45, and stating that as "45 days" is a wrong
 *  statement rather than an approximate one. The report omits its own
 *  "Listed N days" line on the same flag. Absent flag = unknown = say nothing. */
function statsLine(data: ExtensionSummary): string {
  const parts = [`${data.comparablesCount} comps`];
  if (data.daysOnMarketKnown === true && data.daysOnMarket != null && data.daysOnMarket > 0) {
    parts.push(`${data.daysOnMarket} days`);
  }
  parts.push(`${data.verdict.confidence} confidence`);
  return parts.join(" · ");
}

/** THE EVIDENCE STRIP — the reason to trust the number to its left.
 *
 *  Three real sold prices, in the order the valuation engine produced them.
 *  Not re-sorted and not filtered: a flattering three picked out of eight
 *  would be a selection wearing evidence's clothes.
 *
 *  ON THE LABEL. It is "Comparable sales" — the report's own term — and that
 *  is deliberate on two counts. It makes no claim about locality, which
 *  matters because the report flags any comparable beyond 0.5 miles as
 *  "wider area" and a strip reading "Sold nearby" would quietly make the
 *  claim that flag exists to qualify. And it cannot be misread as the subject
 *  property having sold, which "Sold £412,000" beside a live listing very
 *  easily could.
 *
 *  Address, month and distance ride in the title attribute rather than the
 *  bar, where there is no room for them. Renders nothing at all when the
 *  valuation had no comparables — Scotland runs on a regional index and has
 *  none, and an empty label would advertise an absence. */
function Comparables({ items }: { items?: ExtensionComparable[] }) {
  if (!items || items.length === 0) return null;
  return (
    <>
      <Divider className="max-[899px]:hsc-hidden" />
      <div className="hsc-flex hsc-items-baseline hsc-gap-2 max-[899px]:hsc-hidden">
        <span className="hsc-whitespace-nowrap hsc-text-[10px] hsc-text-on-dark/50">
          Comparable sales
        </span>
        <span className="hsc-flex hsc-items-baseline hsc-gap-1.5">
          {items.map((c, i) => (
            <span key={`${c.address}-${i}`} className="hsc-flex hsc-items-baseline hsc-gap-1.5">
              {i > 0 && <span className="hsc-text-on-dark/25">·</span>}
              <span
                className="hsc-whitespace-nowrap hsc-text-[13px] hsc-font-medium hsc-tabular-nums hsc-text-on-dark/90"
                title={comparableDetail(c)}
              >
                {c.soldPrice}
              </span>
            </span>
          ))}
        </span>
      </div>
    </>
  );
}

/** "12 Elm Street · Jan 2026 · 0.2 miles" — the parts that exist, in order.
 *  A missing month drops out rather than printing an empty separator. */
function comparableDetail(c: ExtensionComparable): string {
  return [c.address, c.soldDate, c.distance].filter(Boolean).join(" · ");
}

function Brand() {
  return (
    <div className="hsc-flex hsc-items-center hsc-gap-2">
      <HMark className="hsc-h-4 hsc-w-4 hsc-text-on-dark" />
      <span className="hsc-text-[11px] hsc-font-semibold hsc-text-on-dark max-[699px]:hsc-hidden">
        Hauscope
      </span>
    </div>
  );
}

function Divider({ className }: { className?: string }) {
  return (
    <div
      className={`hsc-h-6 hsc-w-px hsc-bg-on-dark/15 max-[699px]:hsc-h-5 ${className ?? ""}`}
    />
  );
}

function HMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      role="img"
      aria-label="Hauscope"
      fill="currentColor"
    >
      <path d="M4 3H9V9H15V3H20V21H15V14H9V21H4Z" />
    </svg>
  );
}
