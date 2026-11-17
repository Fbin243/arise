import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { Badge, SourceBadge } from "../components/Badge";
import { EmptyState, ErrorState, Skeleton } from "../components/EmptyState";
import { PageTitle } from "../components/Page";
import { timeAgo } from "../lanes";
import { navigate } from "../router";
import { useScope } from "../scope";
import { formatSchedule } from "../time";
import { ghostButton, label, surface } from "../ui";

export function SchedulesPage() {
  const { scope } = useScope();
  const query = useQuery({ queryKey: ["schedules"], queryFn: api.schedules, refetchInterval: 30000 });
  const items = (query.data ?? []).filter((s) => scope.repo === null || s.repoId === scope.repo || s.repoName === scope.repo);
  const now = Date.now();
  return (
    <div>
      <PageTitle
        title="Schedules"
        actions={
          <button type="button" className={ghostButton} onClick={() => navigate("triggers")}>
            Triggers
          </button>
        }
      />
      {query.error && <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />}
      {query.isPending && <Skeleton rows={4} />}
      {query.data && items.length === 0 && <EmptyState title="No schedules" />}
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {items.map((s) => (
          <li key={s.key} className={`${surface} grid gap-4 p-4 md:grid-cols-[minmax(0,1fr)_minmax(0,18rem)]`}>
            <div className="flex min-w-0 flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="max-w-full cursor-pointer text-left font-mono text-lg font-medium wrap-anywhere text-accent hover:underline"
                  onClick={() => navigate("triggers", s.triggerId)}
                >
                  {s.triggerId}
                </button>
                <SourceBadge source={s.source} />
                <Badge tone="info">{s.repoName}</Badge>
                {!s.enabled && <Badge>disabled</Badge>}
              </div>
              <p className="font-mono text-sm wrap-anywhere text-muted">
                {s.cron}
                {s.timezone ? ` · ${s.timezone}` : ""} → {s.pipeline}
              </p>
              <p className="truncate text-sm text-muted" title={s.prompt}>
                {s.prompt}
              </p>
              <p className="font-mono text-xs text-dim">{s.lastRun === null ? "Never run" : `Last run ${timeAgo(s.lastRun, now)}`}</p>
            </div>
            <div className="border-line md:border-l md:pl-4">
              <div className={`${label} mb-1.5`}>Next runs</div>
              <ol className="m-0 flex list-none flex-col gap-0.5 p-0 font-mono text-sm">
                {s.nextRuns.map((t) => (
                  <li key={t}>{formatSchedule(t)}</li>
                ))}
              </ol>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
