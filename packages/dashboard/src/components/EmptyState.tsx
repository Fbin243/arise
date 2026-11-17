import type { ReactNode } from "react";

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-panel border border-dashed border-line-2 px-6 py-8">
      <div className="text-lg font-semibold">{title}</div>
      {hint && <p className="max-w-[60ch] text-md text-muted">{hint}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex items-start gap-3 rounded-panel border border-bad/35 bg-bad/8 px-4 py-3 text-md text-bad">
      <span className="min-w-0 flex-1 wrap-anywhere whitespace-pre-wrap">{message}</span>
      {onRetry && (
        <button type="button" className="cursor-pointer underline" onClick={onRetry}>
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
      {ids.map((id) => (
        <div key={id} className="h-11 animate-shimmer rounded-card bg-linear-90 from-panel via-panel-2 to-panel bg-size-[200%_100%]" />
      ))}
    </div>
  );
}

export function ProblemList({ problems }: { problems: string[] }) {
  if (problems.length === 0) return null;
  return (
    <ul role="alert" className="m-0 flex list-none flex-col gap-1 rounded-card border border-bad/35 bg-bad/8 px-3 py-2 text-sm text-bad">
      {problems.map((p) => (
        <li key={p} className="wrap-anywhere">
          {p}
        </li>
      ))}
    </ul>
  );
}
