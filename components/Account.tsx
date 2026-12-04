import { useCallback, useEffect, useRef, useState } from "react";
import { API_BASE } from "../lib/api";
import type {
  AuthState,
  CompareCandidate,
  CompareResult,
  CompareRow,
  PanelListing,
  SavedState,
  SaveResult,
  SaveStatus,
  SignInResult,
} from "../lib/types";
import { PrimaryButton, Row, SecondaryButton, TextButton, TextLink, send } from "./ui";

/** 0.5.0's account surfaces: Save (BUILD-SPEC E5), "Compare these homes" (E6)
 *  and the signed-in line (E4). Every network call happens in the service
 *  worker; these components only send a message and render the outcome. */

const MY_URL = `${API_BASE}/my`;

// ─── Save ─────────────────────────────────────────────────────────────

type SaveView =
  | { kind: "idle" }
  | { kind: "busy" }
  | { kind: "done"; status: SaveStatus; myUrl: string };

const SAVE_LINES: Partial<Record<SaveStatus, string>> = {
  saved: "Saved to My Hauscope ✓",
  already: "In your homes ✓",
  queued: "You're offline. We'll save it when you're back.",
  rate_limited: "That's a lot at once. Try again in a minute.",
  failed: "Couldn't save just now",
  off: "Saving isn't available yet.",
};

export function SaveButton({
  listing,
  reportId,
  auth,
  onAuth,
}: {
  listing: PanelListing;
  reportId: string;
  auth: AuthState | null;
  onAuth: (a: AuthState) => void;
}) {
  const [view, setView] = useState<SaveView>({ kind: "idle" });

  useEffect(() => {
    let alive = true;
    void send<SavedState>({ type: "SAVED_STATE", listingId: listing.listingId }).then((s) => {
      if (!alive) return;
      if (s === "saved") setView({ kind: "done", status: "already", myUrl: MY_URL });
      else if (s === "queued") setView({ kind: "done", status: "queued", myUrl: MY_URL });
    });
    return () => {
      alive = false;
    };
  }, [listing.listingId]);

  const save = useCallback(async () => {
    setView({ kind: "busy" });
    const r = await send<SaveResult>({
      type: "SAVE",
      listingId: listing.listingId,
      listingUrl: listing.url,
      reportId,
    });
    if (r?.auth) onAuth(r.auth);
    if (!r || r.status === "cancelled") {
      setView({ kind: "idle" });
      return;
    }
    setView({ kind: "done", status: r.status, myUrl: r.myUrl ?? MY_URL });
  }, [listing, reportId, onAuth]);

  const signedOut = !auth?.signedIn;
  const label =
    view.kind === "busy"
      ? signedOut
        ? "Waiting for sign-in…"
        : "Saving…"
      : auth?.ended && signedOut
        ? "Sign in again to save"
        : "Save to My Hauscope";

  if (view.kind === "done" && view.status !== "sign_in_again") {
    const line = SAVE_LINES[view.status];
    const good = view.status === "saved" || view.status === "already";
    return (
      <div className="hsc-rounded-[12px] hsc-bg-sunk hsc-px-4 hsc-py-3" role="status" aria-live="polite">
        <p className={`hsc-text-[17px] ${good ? "hsc-font-semibold hsc-text-ink" : "hsc-text-ink-2"}`}>{line}</p>
        {good && (
          <p className="hsc-mt-1">
            <TextLink href={view.myUrl}>Open My Hauscope ›</TextLink>
          </p>
        )}
        {view.status === "failed" && (
          <div className="hsc-mt-3">
            <SecondaryButton onClick={() => void save()}>Try again</SecondaryButton>
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      <PrimaryButton onClick={() => void save()} disabled={view.kind === "busy"}>
        {view.kind === "done" ? "Sign in again to save" : label}
      </PrimaryButton>
      {signedOut && view.kind !== "busy" && (
        <p className="hsc-mt-2 hsc-text-[15px] hsc-leading-[1.45] hsc-text-ink-2">
          Free. Sign in with a 6-digit code, Apple or Google.
        </p>
      )}
    </div>
  );
}

// ─── The signed-in line ───────────────────────────────────────────────

export function AccountLine({ auth, onAuth }: { auth: AuthState | null; onAuth: (a: AuthState) => void }) {
  const [busy, setBusy] = useState(false);
  if (!auth) return null;
  const signOut = async () => {
    setBusy(true);
    const a = await send<AuthState>({ type: "SIGN_OUT" });
    if (a) onAuth(a);
    setBusy(false);
  };
  const signIn = async () => {
    setBusy(true);
    const r = await send<SignInResult>({ type: "SIGN_IN" });
    if (r?.ok) onAuth(r.auth);
    setBusy(false);
  };
  if (auth.signedIn) {
    return (
      <p className="hsc-mt-2 hsc-text-[15px] hsc-leading-[1.45] hsc-text-ink-2">
        Signed in as {auth.email} ·{" "}
        <button
          type="button"
          disabled={busy}
          onClick={() => void signOut()}
          className="hsc-border-0 hsc-bg-transparent hsc-p-0 hsc-text-[15px] hsc-font-semibold hsc-text-forest-800 hsc-underline hsc-underline-offset-2"
        >
          Sign out
        </button>
      </p>
    );
  }
  if (auth.ended) {
    return (
      <p className="hsc-mt-2 hsc-text-[15px] hsc-leading-[1.45] hsc-text-ink-2">
        Your sign-in has ended ·{" "}
        <button
          type="button"
          disabled={busy}
          onClick={() => void signIn()}
          className="hsc-border-0 hsc-bg-transparent hsc-p-0 hsc-text-[15px] hsc-font-semibold hsc-text-forest-800 hsc-underline hsc-underline-offset-2"
        >
          Sign in again
        </button>
      </p>
    );
  }
  return null;
}

// ─── "Compare these homes" ────────────────────────────────────────────

/** Shown from the third distinct home (E6). */
export function CompareEntry({
  refreshKey,
  onOpen,
  onAuth,
}: {
  refreshKey: string;
  onOpen: () => void;
  onAuth: (a: AuthState) => void;
}) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let alive = true;
    void send<{ candidates: CompareCandidate[]; auth: AuthState }>({ type: "COMPARE_CANDIDATES" }).then((r) => {
      if (!alive) return;
      setCount(r?.candidates.length ?? 0);
      if (r?.auth) onAuth(r.auth);
    });
    return () => {
      alive = false;
    };
    // onAuth is a state setter: stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);
  if (count < 3) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="hsc-mt-4 hsc-flex hsc-w-full hsc-items-center hsc-justify-between hsc-rounded-[12px] hsc-border hsc-border-solid hsc-border-line-strong hsc-bg-transparent hsc-px-4 hsc-py-3 hsc-text-left hsc-text-[17px] hsc-text-ink hover:hsc-bg-sunk"
    >
      <span>Compare these homes ({count})</span>
      <span aria-hidden="true">›</span>
    </button>
  );
}

const MAX_COMPARE = 4;

type CompareStep =
  | { kind: "loading" }
  | { kind: "sign-in"; busy: boolean; failed: boolean }
  | { kind: "pick"; candidates: CompareCandidate[]; chosen: string[] }
  | { kind: "comparing" }
  | { kind: "result"; result: Extract<CompareResult, { ok: true }> }
  | { kind: "error"; reason: Extract<CompareResult, { ok: false }>["reason"]; chosen: string[] };

const COMPARE_ERRORS: Record<Extract<CompareResult, { ok: false }>["reason"], { text: string; retry: boolean }> = {
  sign_in: { text: "Sign in again to compare these homes", retry: false },
  rate_limited: { text: "That's a lot at once. Try again in a minute.", retry: false },
  failed: { text: "Couldn't load these homes just now", retry: true },
  offline: { text: "Couldn't reach Hauscope. Check your connection.", retry: true },
  off: { text: "Comparing isn't available yet.", retry: false },
};

export function CompareView({
  auth,
  onAuth,
  onBack,
}: {
  auth: AuthState | null;
  onAuth: (a: AuthState) => void;
  onBack: () => void;
}) {
  const [step, setStep] = useState<CompareStep>({ kind: "loading" });
  const heading = useRef<HTMLHeadingElement>(null);

  const loadCandidates = useCallback(async () => {
    setStep({ kind: "loading" });
    const r = await send<{ candidates: CompareCandidate[]; auth: AuthState }>({ type: "COMPARE_CANDIDATES" });
    const candidates = r?.candidates ?? [];
    if (r?.auth) onAuth(r.auth);
    // Newest first, the newest four ticked.
    setStep({ kind: "pick", candidates, chosen: candidates.slice(0, MAX_COMPARE).map((c) => c.reportId) });
  }, [onAuth]);

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    // Compare is free for signed-in people (contract §6): sign in first.
    if (auth?.signedIn) void loadCandidates();
    else setStep({ kind: "sign-in", busy: false, failed: false });
    // Only on arrival: a later sign-in moves on through signIn() below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const signIn = async () => {
    setStep({ kind: "sign-in", busy: true, failed: false });
    const r = await send<SignInResult>({ type: "SIGN_IN" });
    if (r?.ok) {
      onAuth(r.auth);
      void loadCandidates();
    } else {
      setStep({ kind: "sign-in", busy: false, failed: !!r && r.reason !== "cancelled" });
    }
  };

  const compare = async (chosen: string[]) => {
    setStep({ kind: "comparing" });
    const r = await send<CompareResult>({ type: "COMPARE", reportIds: chosen });
    if (r?.ok) setStep({ kind: "result", result: r });
    else {
      const reason = r && !r.ok ? r.reason : "failed";
      if (reason === "sign_in") {
        const a = await send<AuthState>({ type: "AUTH_STATE" });
        if (a) onAuth(a);
      }
      setStep({ kind: "error", reason, chosen });
    }
  };

  return (
    <section className="hsc-pt-4" aria-labelledby="hs-compare">
      <TextButton onClick={onBack}>‹ Back to this home</TextButton>
      <h1
        id="hs-compare"
        ref={heading}
        tabIndex={-1}
        className="hsc-mt-4 hsc-font-serif hsc-text-[26px] hsc-font-medium hsc-leading-[1.2] hsc-tracking-[-0.01em] hsc-text-ink"
      >
        Compare these homes
      </h1>

      {step.kind === "loading" && <p className="hsc-mt-3 hsc-text-[17px] hsc-text-ink-2">Finding the homes you've looked at…</p>}

      {step.kind === "sign-in" && (
        <div className="hsc-mt-3">
          <p className="hsc-text-[17px] hsc-text-ink-2">
            Comparing is free with a My Hauscope account. Sign in with a 6-digit code, Apple or Google.
          </p>
          {step.failed && <p className="hsc-mt-2 hsc-text-[15px] hsc-text-ink-2">Couldn't sign in. Try again.</p>}
          <div className="hsc-mt-4">
            <PrimaryButton onClick={() => void signIn()} disabled={step.busy}>
              {step.busy ? "Waiting for sign-in…" : "Sign in to compare"}
            </PrimaryButton>
          </div>
        </div>
      )}

      {step.kind === "pick" && <Pick step={step} setStep={setStep} onCompare={compare} />}

      {step.kind === "comparing" && (
        <p className="hsc-mt-3 hsc-text-[17px] hsc-text-ink-2" role="status">
          Putting them side by side…
        </p>
      )}

      {step.kind === "error" && (
        <div className="hsc-mt-3" role="status">
          <p className="hsc-text-[17px] hsc-text-ink-2">{COMPARE_ERRORS[step.reason].text}</p>
          <div className="hsc-mt-4">
            {step.reason === "sign_in" ? (
              <PrimaryButton onClick={() => void signIn()}>Sign in again</PrimaryButton>
            ) : (
              COMPARE_ERRORS[step.reason].retry && (
                <SecondaryButton onClick={() => void compare(step.chosen)}>Try again</SecondaryButton>
              )
            )}
          </div>
        </div>
      )}

      {step.kind === "result" && <Result result={step.result} />}
    </section>
  );
}

function Pick({
  step,
  setStep,
  onCompare,
}: {
  step: Extract<CompareStep, { kind: "pick" }>;
  setStep: (s: CompareStep) => void;
  onCompare: (chosen: string[]) => void;
}) {
  const { candidates, chosen } = step;
  if (candidates.length < 2) {
    return <p className="hsc-mt-3 hsc-text-[17px] hsc-text-ink-2">Open the panel on a few more homes and they'll appear here.</p>;
  }
  const toggle = (id: string) => {
    const next = chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id];
    setStep({ ...step, chosen: next });
  };
  return (
    <>
      <p className="hsc-mt-3 hsc-text-[17px] hsc-text-ink-2">Choose up to {MAX_COMPARE}.</p>
      <fieldset className="hsc-m-0 hsc-mt-3 hsc-border-0 hsc-p-0">
        <legend className="hsc-sr-only">Homes to compare</legend>
        {candidates.map((c) => {
          const on = chosen.includes(c.reportId);
          const disabled = !on && chosen.length >= MAX_COMPARE;
          return (
            <label
              key={c.reportId}
              className={`hsc-flex hsc-items-center hsc-gap-3 hsc-border-t hsc-border-line hsc-py-3 hsc-text-[17px] ${disabled ? "hsc-text-ink-3" : "hsc-text-ink"}`}
            >
              <input
                type="checkbox"
                checked={on}
                disabled={disabled}
                onChange={() => toggle(c.reportId)}
                className="hsc-h-5 hsc-w-5 hsc-accent-forest-800"
              />
              <span>{c.address}</span>
            </label>
          );
        })}
      </fieldset>
      <div className="hsc-mt-4">
        <PrimaryButton onClick={() => onCompare(chosen)} disabled={chosen.length < 2}>
          {chosen.length < 2 ? "Choose at least 2" : `Compare ${chosen.length} homes`}
        </PrimaryButton>
      </div>
    </>
  );
}

function Result({ result }: { result: Extract<CompareResult, { ok: true }> }) {
  return (
    <div role="status" aria-live="polite">
      {result.summary && (
        <p className="hsc-mt-3 hsc-font-serif hsc-text-[20px] hsc-leading-[1.35] hsc-text-ink">{result.summary}</p>
      )}
      <ul className="hsc-m-0 hsc-mt-4 hsc-list-none hsc-p-0">
        {result.rows.map((r) => (
          <CompareCard key={r.reportId} row={r} />
        ))}
      </ul>
      {result.missing.length > 0 && (
        <p className="hsc-mt-3 hsc-text-[15px] hsc-text-ink-2">
          {result.missing.length === 1 ? "One home" : `${result.missing.length} homes`} couldn't be loaded.
        </p>
      )}
      {result.fullUrl && (
        <p className="hsc-mt-4">
          <TextLink href={result.fullUrl}>Open side by side on Hauscope ›</TextLink>
        </p>
      )}
      <p className="hsc-mt-4 hsc-text-[13px] hsc-leading-[1.45] hsc-text-ink-3">
        From each home's own Hauscope report. Pictures from Google Street View.
      </p>
    </div>
  );
}

function CompareCard({ row }: { row: CompareRow }) {
  const [thumb, setThumb] = useState(!!row.thumbUrl);
  return (
    <li className="hsc-mb-4 hsc-overflow-hidden hsc-rounded-[20px] hsc-bg-surface">
      {thumb && row.thumbUrl && (
        <img
          src={row.thumbUrl}
          alt=""
          width={320}
          height={200}
          onError={() => setThumb(false)}
          className="hsc-block hsc-aspect-[16/10] hsc-h-auto hsc-w-full hsc-bg-band hsc-object-cover"
        />
      )}
      <div className="hsc-p-4">
        <a
          href={row.reportUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="hsc-font-serif hsc-text-[20px] hsc-font-medium hsc-leading-[1.25] hsc-text-ink hsc-underline-offset-2 hover:hsc-underline"
        >
          {row.address}
        </a>
        <p className="hsc-mt-1 hsc-text-[15px] hsc-text-ink-2">{row.gapWords}</p>
        <dl className="hsc-m-0 hsc-mt-2">
          <Row label="Asking price">
            <span className="hs-num hsc-text-[19px] hsc-text-asking">{row.asking}</span>
          </Row>
          <Row label="What the sales support">
            <span className="hs-num hsc-text-[19px] hsc-text-ink">{row.figure ?? "No figure"}</span>
          </Row>
          {row.offer && (
            <Row label="Suggested opening offer">
              <span className="hs-num hsc-text-[19px] hsc-text-ink">{row.offer}</span>
            </Row>
          )}
          {row.perM2 && (
            <Row label="Asking per square metre">
              <span className="hs-num hsc-text-[19px] hsc-text-ink">{row.perM2}</span>
            </Row>
          )}
          {row.epcBand && (
            <Row label="Energy rating">
              <span className="hsc-text-[17px] hsc-text-ink">{row.epcBand}</span>
            </Row>
          )}
          {row.daysListed != null && (
            <Row label="Listed">
              <span className="hsc-text-[17px] hsc-text-ink">
                {row.daysListed === 0 ? "Today" : row.daysListed === 1 ? "Yesterday" : `${row.daysListed} days ago`}
              </span>
            </Row>
          )}
          <Row label="Sales behind it">
            <span className="hs-num hsc-text-[19px] hsc-text-ink">{row.sales}</span>
          </Row>
        </dl>
      </div>
    </li>
  );
}
