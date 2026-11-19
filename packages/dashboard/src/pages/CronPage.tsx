import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, problemsOf } from "../api";
import type { CronRun, CronView } from "../apiTypes";
import { Badge } from "../components/Badge";
import { EmptyState, ErrorState, Skeleton } from "../components/EmptyState";
import { useToast } from "../components/Toast";
import { RegistryPage } from "../components/RegistryPage";
import { timeAgo } from "../lanes";
import type { Route } from "../router";
import { formatSchedule } from "../time";
import { button, ghostButton, label, num, surface, table, tableBox, td, th } from "../ui";
import { CronTestPanel } from "../components/TestPanels";
import { WatchInstances } from "../components/WatchInstances";
import { WatchStartForm } from "../components/WatchStartForm";
import { cronConfig } from "./registryConfigs";

const config = { ...cronConfig, below: (e: Parameters<typeof CronTestPanel>[0]["entry"]) => <CronTestPanel entry={e} /> };

const statusTone: Record<string, "ok" | "bad" | "warn" | "neutral"> = {
  success: "ok",
  fail: "bad",
  running: "warn",
  skipped: "neutral",
  silent: "neutral",
  done: "ok",
};

function RunRow({ run }: { run: CronRun }) {
  return (
    <tr>
      <td className={td}>{formatSchedule(run.startedAt)}</td>
      <td className={td}>{run.trigger}</td>
      <td className={td}>
        <Badge tone={statusTone[run.status] ?? "neutral"}>{run.status}</Badge>
      </td>
      <td className={`${td} ${num} text-right`}>{run.events}</td>
      <td className={`${td} max-w-xl truncate`} title={run.detail}>
        {run.detail}
      </td>
    </tr>
  );
}

function History({ job }: { job: CronView }) {
  const query = useQuery({ queryKey: ["cron", "runs", job.key], queryFn: () => api.cronRuns(job.key), refetchInterval: 10000 });
  if (query.isPending) return <Skeleton rows={2} />;
  const runs = query.data?.runs ?? [];
  if (runs.length === 0) return <p className="px-3 py-2 text-sm text-muted">No runs yet.</p>;
  return (
    <div className={tableBox}>
      <table className={table}>
        <thead>
          <tr>
            <th className={th}>Started</th>
            <th className={th}>Trigger</th>
            <th className={th}>Status</th>
            <th className={`${th} text-right`}>Events</th>
            <th className={th}>Detail</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <RunRow key={r.id} run={r} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function actionLabel(job: CronView): string {
  const a = job.action;
  if (a.kind === "script") return `script ${a.run ?? ""}`;
  if (a.kind === "agent") return `agent ${a.bot ?? ""}${a.model === undefined ? "" : ` @ ${a.model}`}`;
  if (a.kind === "pipeline") return `pipeline ${a.pipeline ?? ""}`;
  return a.kind;
}

function JobCard({ job }: { job: CronView }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const refresh = () => void qc.invalidateQueries({ queryKey: ["cron"] });
  const run = useMutation({
    mutationFn: () => api.runCron(job.key),
    onSuccess: (r) => {
      toast.push("ok", r.run === null ? "Run started" : `Run ${r.run.status}`);
      refresh();
    },
    onError: (err) => toast.push("error", problemsOf(err).join("; ")),
  });
  const toggle = useMutation({
    mutationFn: () =>
      api.registryToggle(
        "cron",
        job.id,
        job.source === "project" && job.repoId !== null ? { scope: "project", repo: job.repoId } : { scope: "user", repo: null },
        !job.enabled,
      ),
    onSuccess: refresh,
    onError: (err) => toast.push("error", problemsOf(err).join("; ")),
  });
  const temp = job.temp !== null;
  const now = Date.now();
  return (
    <li className={`${surface} flex flex-col gap-2 p-4`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 font-mono text-lg font-medium wrap-anywhere">{job.id}</span>
        <Badge tone="info">{job.action.kind}</Badge>
        {temp ? (
          <Badge tone="warn">quest poll</Badge>
        ) : (
          <Badge tone={job.enabled ? "ok" : "neutral"}>{job.enabled ? "scheduled" : "paused"}</Badge>
        )}
        {job.repoName !== null && <Badge tone="ok">{job.repoName}</Badge>}
        {job.template && <Badge tone="info">watch template</Badge>}
        {job.running && <Badge tone="warn">running</Badge>}
        <span className="ml-auto flex gap-2">
          {!temp && (
            <button type="button" className={ghostButton} disabled={toggle.isPending} onClick={() => toggle.mutate()}>
              {job.enabled ? "Disable" : "Enable"}
            </button>
          )}
          {!job.template && (
            <button type="button" className={button} disabled={run.isPending} onClick={() => run.mutate()}>
              Run now
            </button>
          )}
          <button type="button" className={ghostButton} aria-expanded={open} onClick={() => setOpen(!open)}>
            History
          </button>
        </span>
      </div>
      <p className="font-mono text-sm text-muted">
        {job.template ? `watch template · poll ${job.schedule ?? "every 1m"}` : (job.schedule ?? "manual / webhook only")}
        {job.timezone === null ? "" : ` · ${job.timezone}`} · overlap {job.concurrency}
        {job.catchUp ? " · catch up" : ""}
      </p>
      {!temp && (
        <p className="font-mono text-xs text-muted">
          {actionLabel(job)} · deliver {job.deliver.length === 0 ? "nowhere" : job.deliver.join(", ")}
        </p>
      )}
      <p className="font-mono text-xs text-dim">
        Next {job.nextRunAt === null ? "never" : formatSchedule(job.nextRunAt)} · Last{" "}
        {job.lastRun === null ? "never" : `${job.lastRun.status} ${timeAgo(job.lastRun.startedAt, now)}`}
      </p>
      {job.problems.map((p) => (
        <p key={p} className="text-xs text-bad">
          {p}
        </p>
      ))}
      {job.warnings.map((p) => (
        <p key={p} className="text-xs text-warn">
          {p}
        </p>
      ))}
      {open && <History job={job} />}
    </li>
  );
}

function Jobs() {
  const query = useQuery({ queryKey: ["cron"], queryFn: api.cron, refetchInterval: 15000 });
  const items = query.data?.items ?? [];
  return (
    <section className="mb-6">
      <h2 className={`${label} mb-2.5`}>Jobs</h2>
      {query.error && <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />}
      {query.isPending && <Skeleton rows={3} />}
      {query.data && items.length === 0 && <EmptyState title="No cron jobs" />}
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {items.map((j) => (
          <JobCard key={j.key} job={j} />
        ))}
      </ul>
    </section>
  );
}

export function CronPage({ route }: { route: Route }) {
  return (
    <div>
      <Jobs />
      <WatchInstances />
      <WatchStartForm />
      <RegistryPage config={config} selected={route.id} />
    </div>
  );
}
