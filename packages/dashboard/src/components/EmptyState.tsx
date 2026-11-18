import type { ReactNode } from "react";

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
      <span className="min-w-0 flex-1 wrap-anywhere whitespace-pre-wrap text-fg">{message}</span>
      {onRetry && (
        <button
          type="button"
          className="cursor-pointer font-display text-2xs font-semibold tracking-[0.16em] text-bad uppercase hover:underline"
          onClick={onRetry}
        >
          Retry
        </button>
      )}
    </div>
  );
}

export function Skeleton({ rows = 4 }: { rows?: number }) {
  const ids = Array.from({ length: rows }, (_, i) => `sk-${String(i)}`);
  return (
    <div className="flex flex-col gap-2" role="status" aria-label="Loading">
      {ids.map((id, i) => (
        <div key={id} className="h-11 animate-pulse border border-line bg-panel" style={{ animationDelay: `${String(i * 120)}ms` }} />
      ))}
    </div>
  );
}

export function WarningList({ warnings }: { warnings: string[] }) {
  if (warnings.length === 0) return null;
  return (
    <ul className="m-0 flex list-none flex-col gap-1 border border-warn/45 border-l-2 border-l-warn bg-warn/6 px-3 py-2 text-sm text-warn">
      {warnings.map((w) => (
        <li key={w} className="wrap-anywhere">
          {w}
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
      className="m-0 flex list-none flex-col gap-1 border border-bad/45 border-l-2 border-l-bad bg-bad/6 px-3 py-2 text-sm text-bad"
    >
      {problems.map((p) => (
        <li key={p} className="wrap-anywhere">
          {p}
        </li>
      ))}
    </ul>
  );
}
