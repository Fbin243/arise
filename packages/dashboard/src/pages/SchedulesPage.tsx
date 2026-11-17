import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { Badge, SourceBadge } from "../components/Badge";
import { EmptyState, ErrorState, Skeleton } from "../components/EmptyState";
import { PageTitle } from "../components/Page";
import { timeAgo } from "../lanes";
import { navigate } from "../router";
import { useScope } from "../scope";
import { ghostButton } from "../ui";

export function SchedulesPage() {
  const { scope } = useScope();
  const query = useQuery({ queryKey: ["schedules"], queryFn: api.schedules, refetchInterval: 30000 });
  const items = (query.data ?? []).filter((s) => scope.repo === null || s.repoId === scope.repo || s.repoName === scope.repo);
  const now = Date.now();
  return (
    <div>
      <PageTitle
        title="Schedules"
        blurb="Cron triggers that start a pipeline with a prompt. Edit them as triggers."
        actions={
          <button type="button" className={ghostButton} onClick={() => navigate("triggers")}>
            Manage triggers
          </button>
        }
      />
      {query.error && <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />}
      {query.isPending && <Skeleton rows={4} />}
      {query.data && items.length === 0 && (
        <EmptyState
          title="No schedules"
          hint="Create a trigger of kind schedule with a cron expression to run a pipeline on a timer."
          action={
            <button type="button" className={ghostButton} onClick={() => navigate("triggers")}>
              Open triggers
            </button>
          }
        />
      )}
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {items.map((s) => (
          <li key={s.key} className="grid gap-3 rounded-panel border border-line bg-panel p-4 md:grid-cols-[minmax(0,1fr)_minmax(0,18rem)]">
            <div className="flex min-w-0 flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="cursor-pointer text-lg font-semibold hover:underline"
                  onClick={() => navigate("triggers", s.triggerId)}
                >
                  {s.triggerId}
                </button>
                <SourceBadge source={s.source} />
                <Badge tone="info">{s.repoName}</Badge>
                {!s.enabled && <Badge>disabled</Badge>}
              </div>
              <p className="font-mono text-sm text-muted">
                {s.cron}
                {s.timezone ? ` · ${s.timezone}` : ""} → {s.pipeline}
              </p>
              <p className="truncate text-sm text-dim">{s.prompt}</p>
              <p className="text-xs text-muted">{s.lastRun === null ? "Never run" : `Last run ${timeAgo(s.lastRun, now)}`}</p>
            </div>
            <div>
              <div className="mb-1.5 text-xs font-medium tracking-wide text-muted uppercase">Next runs</div>
              <ol className="m-0 flex list-none flex-col gap-0.5 p-0 font-mono text-sm">
                {s.nextRuns.map((t) => (
                  <li key={t}>{new Date(t).toLocaleString()}</li>
                ))}
              </ol>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
