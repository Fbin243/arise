import type { ReactNode } from "react";
import { ActionLabel } from "./Icon";
import { MessageDetails } from "./MessageDetails";

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-2 border border-dashed border-line-2 bg-bg-2 px-5 py-6">
      <div className="font-display text-lg font-semibold tracking-[0.04em] wrap-anywhere uppercase">{title}</div>
      {hint && <p className="max-w-[60ch] text-md text-muted">{hint}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex items-start gap-3 border border-bad/45 border-l-2 border-l-bad bg-bad/6 px-4 py-3 text-md">
      <span className="font-display text-2xs font-semibold tracking-[0.16em] text-bad uppercase">Error</span>
      <div className="min-w-0 flex-1 text-fg"><MessageDetails message={message} /></div>
      {onRetry && (
        <button
          type="button"
          className="cursor-pointer font-display text-2xs font-semibold tracking-[0.16em] text-bad uppercase hover:underline"
          onClick={onRetry}
        >
          <ActionLabel icon="refresh" label="Retry" />
        </button>
      )}
    </div>
  );
}

function RuneRing() {
  return (
    <span className="sys-loader" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
        <polygon data-rune="outer" points="12,1.5 21.1,6.75 21.1,17.25 12,22.5 2.9,17.25 2.9,6.75" strokeDasharray="9 5" />
        <polygon data-rune="inner" points="12,5.5 17.63,8.75 17.63,15.25 12,18.5 6.37,15.25 6.37,8.75" strokeDasharray="4 3" strokeWidth="1" />
        <polygon data-rune="core" points="12,9.5 14.5,12 12,14.5 9.5,12" fill="currentColor" stroke="none" />
      </svg>
    </span>
  );
}

export function LoadingIndicator({ label }: { label: string }) {
  return (
    <span role="status" aria-live="polite" className="inline-flex items-center gap-2 font-mono text-xs tracking-wide text-muted">
      <RuneRing />
      {label}
    </span>
  );
}

export function Skeleton({ rows = 4, label = "Loading…" }: { rows?: number; label?: string }) {
  const ids = Array.from({ length: rows }, (_, i) => `sk-${String(i)}`);
  return (
    <div className="flex flex-col gap-2" aria-busy="true">
      <LoadingIndicator label={label} />
      {ids.map((id, i) => (
        <div key={id} className="sys-skeleton h-11" style={{ animationDelay: `${String(i * 160)}ms` }} />
      ))}
    </div>
  );
}

export function WarningList({ warnings }: { warnings: string[] }) {
  if (warnings.length === 0) return null;
  return (
    <ul className="m-0 flex max-h-72 list-none flex-col gap-2 overflow-y-auto overscroll-contain border border-warn/45 border-l-2 border-l-warn bg-warn/6 px-3 py-2 text-sm text-warn">
      {warnings.map((w) => (
        <li key={w} className="wrap-anywhere">
          <MessageDetails message={w} />
        </li>
      ))}
    </ul>
  );
}

export function ProblemList({ problems }: { problems: string[] }) {
  if (problems.length === 0) return null;
  return (
    <ul
      role="alert"
      className="m-0 flex max-h-72 list-none flex-col gap-2 overflow-y-auto overscroll-contain border border-bad/45 border-l-2 border-l-bad bg-bad/6 px-3 py-2 text-sm text-bad"
    >
      {problems.map((p) => (
        <li key={p} className="wrap-anywhere">
          <MessageDetails message={p} />
        </li>
      ))}
    </ul>
  );
}
