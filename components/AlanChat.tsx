import { useRef, useState, type FormEvent } from "react";
import { alanChips, alanLine } from "../lib/present";
import type { AlanLink, AlanReply, AlanTurn, ExtensionSummary } from "../lib/types";
import { randomId, send } from "./ui";

/** Alan answering inside the panel (0.6.0; BUILD-SPEC S6, E-Alan-2;
 *  contract §8). Same opening line and chips as 0.4.0, but a chip or a typed
 *  question is answered here, by the report Alan's engine on the server.
 *
 *  Bubbles (BUILD-SPEC S6): Alan's on surface with a 1px line, corners
 *  18/18/18/4; the person's in forest-800, the colour of "you" in
 *  conversations (design guide §2). Alan's text is printed as text: the
 *  contract sends plain text, and nothing here interprets it as HTML. */

type Bubble =
  | { role: "user"; text: string }
  | { role: "alan"; text: string; links: AlanLink[] }
  | { role: "note"; text: string; retryQuestion: string | null };

const MAX_QUESTION = 500;

export function AlanChat({ data, reportId }: { data: ExtensionSummary; reportId: string }) {
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [closed, setClosed] = useState(false);
  // One conversation per listing per panel (contract §8).
  const conversationId = useRef(randomId()).current;
  const input = useRef<HTMLTextAreaElement>(null);

  const history = (): AlanTurn[] =>
    bubbles.flatMap((b) => (b.role === "user" || b.role === "alan" ? [{ role: b.role, text: b.text }] : []));

  const ask = async (question: string, opts: { retry?: boolean } = {}) => {
    const q = question.trim().slice(0, MAX_QUESTION);
    if (!q || busy || closed) return;
    const earlier = history();
    setBusy(true);
    setBubbles((bs) => {
      // A retry replaces the note instead of repeating the question.
      const kept = opts.retry ? bs.filter((b) => b.role !== "note") : [...bs, { role: "user" as const, text: q }];
      return kept;
    });
    if (!opts.retry) setDraft("");
    const r = await send<AlanReply>({
      type: "ALAN_ASK",
      reportId,
      question: q,
      // The question being asked isn't history yet.
      history: opts.retry ? earlier.slice(0, -1) : earlier,
      conversationId,
    });
    setBusy(false);
    if (r?.ok) {
      setBubbles((bs) => [...bs, { role: "alan", text: r.text, links: r.links }]);
      return;
    }
    const reply = r && !r.ok ? r : { text: "Couldn't reach Hauscope. Check your connection.", retry: true, closed: false };
    if (reply.closed) setClosed(true);
    setBubbles((bs) => [...bs, { role: "note", text: reply.text, retryQuestion: reply.retry ? q : null }]);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void ask(draft);
  };

  const chips = alanChips(data);
  const asked = bubbles.some((b) => b.role === "user");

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
          <p className="hsc-mt-1 hsc-font-serif hsc-text-[20px] hsc-italic hsc-leading-[1.35] hsc-text-ink">{alanLine(data)}</p>
        </div>
      </div>

      <div className="hsc-mt-4 hsc-flex hsc-flex-col hsc-gap-3" role="log" aria-live="polite" aria-label="Your conversation with Alan">
        {bubbles.map((b, i) =>
          b.role === "user" ? (
            <p
              key={i}
              className="hsc-m-0 hsc-max-w-[85%] hsc-self-end hsc-whitespace-pre-wrap hsc-rounded-[18px] hsc-rounded-br-[4px] hsc-bg-forest-800 hsc-px-4 hsc-py-2.5 hsc-text-[17px] hsc-leading-[1.45] hsc-text-on-dark"
            >
              <span className="hsc-sr-only">You: </span>
              {b.text}
            </p>
          ) : b.role === "alan" ? (
            <div
              key={i}
              className="hsc-max-w-[92%] hsc-self-start hsc-rounded-[18px] hsc-rounded-bl-[4px] hsc-border hsc-border-solid hsc-border-line hsc-bg-surface hsc-px-4 hsc-py-3 hsc-text-[17px] hsc-leading-[1.5] hsc-text-ink"
            >
              <span className="hsc-sr-only">Alan: </span>
              {b.text.split(/\n{2,}/).map((para, j) => (
                <p key={j} className={`hsc-m-0 hsc-whitespace-pre-wrap ${j > 0 ? "hsc-mt-3" : ""}`}>
                  {para}
                </p>
              ))}
              {b.links.length > 0 && (
                <ul className="hsc-m-0 hsc-mt-3 hsc-list-none hsc-p-0">
                  {b.links.map((l) => (
                    <li key={l.url} className="hsc-mt-1">
                      <a
                        href={l.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="hsc-text-[15px] hsc-font-semibold hsc-text-forest-800 hsc-underline hsc-underline-offset-2"
                      >
                        {l.label} ›
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <div key={i} className="hsc-self-start hsc-text-[15px] hsc-text-ink-2">
              <p className="hsc-m-0">{b.text}</p>
              {b.retryQuestion && (
                <button
                  type="button"
                  onClick={() => void ask(b.retryQuestion!, { retry: true })}
                  className="hsc-mt-1 hsc-border-0 hsc-bg-transparent hsc-p-0 hsc-text-[15px] hsc-font-semibold hsc-text-forest-800 hsc-underline hsc-underline-offset-2"
                >
                  Try again
                </button>
              )}
              {closed && (
                <a
                  href={data.reportUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hsc-mt-1 hsc-block hsc-text-[15px] hsc-font-semibold hsc-text-forest-800 hsc-underline hsc-underline-offset-2"
                >
                  Open the full report ›
                </a>
              )}
            </div>
          ),
        )}
        {busy && (
          <p className="hsc-m-0 hsc-self-start hsc-text-[15px] hsc-text-ink-2" role="status">
            Alan is writing…
          </p>
        )}
      </div>

      {!asked && (
        <ul className="hsc-m-0 hsc-mt-4 hsc-flex hsc-list-none hsc-flex-wrap hsc-gap-2 hsc-p-0" aria-label="Ask Alan">
          {chips.map((chip) => (
            <li key={chip}>
              <button
                type="button"
                disabled={busy || closed}
                onClick={() => void ask(chip)}
                className="hsc-inline-flex hsc-min-h-[40px] hsc-items-center hsc-rounded-full hsc-border hsc-border-solid hsc-border-line-strong hsc-bg-transparent hsc-px-4 hsc-text-[15px] hsc-text-ink hover:hsc-bg-sunk"
              >
                {chip}
              </button>
            </li>
          ))}
        </ul>
      )}

      {!closed && (
        <form onSubmit={onSubmit} className="hsc-mt-4 hsc-flex hsc-items-end hsc-gap-2">
          <label htmlFor="hs-ask" className="hsc-sr-only">
            Ask Alan about this home
          </label>
          <textarea
            id="hs-ask"
            ref={input}
            rows={1}
            value={draft}
            maxLength={MAX_QUESTION}
            placeholder="Ask Alan about this home"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void ask(draft);
              }
            }}
            className="hsc-min-h-[48px] hsc-flex-1 hsc-resize-none hsc-rounded-[12px] hsc-border hsc-border-solid hsc-border-line-strong hsc-bg-surface hsc-px-3 hsc-py-3 hsc-font-sans hsc-text-[17px] hsc-leading-[1.35] hsc-text-ink placeholder:hsc-text-ink-3"
          />
          <button
            type="submit"
            disabled={busy || !draft.trim()}
            className="hsc-h-[48px] hsc-shrink-0 hsc-rounded-[12px] hsc-border-0 hsc-bg-forest-800 hsc-px-4 hsc-text-[17px] hsc-font-semibold hsc-text-on-dark disabled:hsc-opacity-50"
          >
            Ask
          </button>
        </form>
      )}
    </section>
  );
}
