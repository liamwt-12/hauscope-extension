import type { ReactNode } from "react";

/** The panel's controls, from the design guide: 52px tall, 12px corners,
 *  DM Sans 600 at 17px. */

export function PrimaryLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="hsc-flex hsc-h-[52px] hsc-w-full hsc-items-center hsc-justify-center hsc-rounded-[12px] hsc-bg-forest-800 hsc-text-[17px] hsc-font-semibold hsc-text-on-dark hsc-no-underline hover:hsc-bg-forest-700"
    >
      {children}
    </a>
  );
}

export function PrimaryButton({
  onClick,
  disabled,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="hsc-flex hsc-h-[52px] hsc-w-full hsc-items-center hsc-justify-center hsc-rounded-[12px] hsc-border-0 hsc-bg-forest-800 hsc-text-[17px] hsc-font-semibold hsc-text-on-dark hover:hsc-bg-forest-700 disabled:hsc-cursor-default disabled:hsc-opacity-60"
    >
      {children}
    </button>
  );
}

export function SecondaryLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="hsc-flex hsc-h-[52px] hsc-w-full hsc-items-center hsc-justify-center hsc-rounded-[12px] hsc-border-2 hsc-border-solid hsc-border-forest-800 hsc-text-[17px] hsc-font-semibold hsc-text-forest-800 hsc-no-underline hover:hsc-bg-sunk"
    >
      {children}
    </a>
  );
}

export function SecondaryButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="hsc-flex hsc-h-[52px] hsc-w-full hsc-items-center hsc-justify-center hsc-rounded-[12px] hsc-border-2 hsc-border-solid hsc-border-forest-800 hsc-bg-transparent hsc-text-[17px] hsc-font-semibold hsc-text-forest-800 hover:hsc-bg-sunk"
    >
      {children}
    </button>
  );
}

/** A text-weight action: links styled as links, for lesser choices. */
export function TextButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="hsc-inline hsc-border-0 hsc-bg-transparent hsc-p-0 hsc-text-[15px] hsc-font-semibold hsc-text-forest-800 hsc-underline hsc-underline-offset-2"
    >
      {children}
    </button>
  );
}

export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="hsc-text-[15px] hsc-font-semibold hsc-text-forest-800 hsc-underline hsc-underline-offset-2"
    >
      {children}
    </a>
  );
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="hsc-flex hsc-items-baseline hsc-justify-between hsc-gap-4 hsc-border-t hsc-border-line hsc-py-3">
      <dt className="hsc-text-[15px] hsc-text-ink-2">{label}</dt>
      <dd className="hsc-m-0 hsc-text-right">{children}</dd>
    </div>
  );
}

/** Ask the service worker; resolves undefined if nothing answered. */
export function send<T>(message: unknown): Promise<T | undefined> {
  return (chrome.runtime.sendMessage(message) as Promise<T | undefined>).catch(() => undefined);
}

export function randomId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
