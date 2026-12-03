import { useState } from "react";
import { ActionLabel } from "../components/Icon";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RefreshBoundary, useLiveQuery, useProtectDraft } from "../refresh-guard";
import { useScope } from "../scope";
import { api, problemsOf } from "../api";
import type { CronRun, CronView } from "../api";
import { Badge } from "../components/Badge";
import { CardTriggers, useTriggerIndex } from "../components/CardTriggers";
import type { TriggerIndex } from "../triggers-model";
import { EmptyState, ErrorState, Skeleton } from "../components/EmptyState";
import { Reveal } from "../components/Reveal";
import { useToast } from "../components/Toast";
import { RegistryDetail } from "../components/RegistryPage";
import { RegistryEditor } from "../components/RegistryEditor";
import { FilterBar } from "../components/FilterBar";
import { Pager, usePaging } from "../components/Pager";
import { FilterSelect, PageLayout, PageTitle } from "../components/Page";
import { matchesQuery } from "../filter";
import { asRecord, asString } from "../json";
import { timeAgo } from "../lanes";
import { navigate, type Route } from "../router";
import { formatSchedule } from "../time";
import { button, ghostButton, num, primaryButton, surface, table, tableBox, td, th } from "../ui";
import { OrphanInstances, TemplateInstances } from "../components/WatchInstances";
import { WatchStartForm } from "../components/WatchStartForm";
import { cronConfig } from "./registry-configs";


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
  const query = useLiveQuery({ queryKey: ["cron", "runs", job.key], queryFn: () => api.cronRuns(job.key) });
  const runs = query.data?.runs ?? [];
  return (
    <Reveal loading={query.isPending} fallback={<Skeleton rows={2} />}>
    {runs.length === 0 && <p className="px-3 py-2 text-sm text-muted">No runs yet.</p>}
    {runs.length > 0 &&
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
    </div>}
    </Reveal>
  );
}

function actionLabel(job: CronView): string {
  const options = asRecord(job.then.with);
  const kind = job.then.uses;
  if (kind === "script") return `script ${asString(options["run"])}`;
  if (kind === "agent")
    return `agent ${asString(options["agent"])}${asString(options["model"]) === "" ? "" : ` @ ${asString(options["model"])}`}`;
  if (kind === "pipeline.start") return `pipeline ${asString(options["pipeline"])}`;
  return kind;
}

function enabledLabel(job: CronView): string {
  if (!job.enabled) return "paused";
  return job.template ? "enabled" : "scheduled";
}

function useJobActions(job: CronView) {
  const qc = useQueryClient();
  const toast = useToast();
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
  useProtectDraft(false, run.isPending || toggle.isPending, () => undefined);
  return { run, toggle };
}

function JobBadges({ job }: { job: CronView }) {
  const temp = job.temp !== null;
  return (
    <>
      <span className="min-w-0 font-mono text-lg font-medium wrap-anywhere">{job.id}</span>
      <Badge tone="info">{job.then.uses}</Badge>
      {temp ? <Badge tone="warn">quest poll</Badge> : <Badge tone={job.enabled ? "ok" : "neutral"}>{enabledLabel(job)}</Badge>}
      {job.repoName !== null && <Badge tone="ok">{job.repoName}</Badge>}
      {job.template && <Badge tone="info">watch template</Badge>}
      {job.running && <Badge tone="warn">running</Badge>}
    </>
  );
}

function JobButtons({
  job,
  actions: { run, toggle },
  state,
}: {
  job: CronView;
  actions: ReturnType<typeof useJobActions>;
  state: { open: boolean; starting: boolean; setOpen: (v: boolean) => void; setStarting: (v: boolean) => void };
}) {
  const temp = job.temp !== null;
  return (
    <span className="ml-auto flex gap-2">
      {!temp && (
        <button type="button" className={ghostButton} disabled={toggle.isPending} onClick={() => toggle.mutate()}>
          <ActionLabel icon="power" label={job.enabled ? "Disable" : "Enable"} />
        </button>
      )}
      {job.template ? (
        <button type="button" className={button} aria-expanded={state.starting} onClick={() => state.setStarting(!state.starting)}>
          <ActionLabel icon="play" label="Start watch" />
        </button>
      ) : (
        <button type="button" className={button} disabled={run.isPending} onClick={() => run.mutate()}>
          <ActionLabel icon="play" label="Run now" />
        </button>
      )}
      {!job.template && (
        <button type="button" className={ghostButton} aria-expanded={state.open} onClick={() => state.setOpen(!state.open)}>
          <ActionLabel icon="clock" label="History" />
        </button>
      )}
      {!temp && (
        <button type="button" data-nav-open="" className={ghostButton} onClick={() => navigate("cron", job.id)}>
          <ActionLabel icon="edit" label="Edit" />
        </button>
      )}
    </span>
  );
}

function JobSummary({ job, now }: { job: CronView; now: number }) {
  return (
    <>
      <p className="font-mono text-sm text-muted">
        {job.template ? `watch template · poll ${job.schedule ?? "every 1m"}` : (job.schedule ?? "manual / webhook only")}
        {job.timezone === null ? "" : ` · ${job.timezone}`} · overlap {job.concurrency}
        {job.catchUp ? " · catch up" : ""}
      </p>
      {job.temp === null && (
        <p className="font-mono text-xs text-muted">
          {actionLabel(job)} · deliver {job.deliver.length === 0 ? "nowhere" : job.deliver.join(", ")}
        </p>
      )}
      <p className="font-mono text-xs text-dim">
        Next {job.nextRunAt === null ? "never" : formatSchedule(job.nextRunAt)} · Last{" "}
        {job.lastRun === null ? "never" : `${job.lastRun.status} ${timeAgo(job.lastRun.startedAt, now)}`}
      </p>
    </>
  );
}

function JobCard({ job, find, triggers }: { job: CronView; find: Record<string, string | undefined>; triggers: TriggerIndex | undefined }) {
  const [open, setOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const actions = useJobActions(job);
  return (
    <li {...find} data-nav-item={job.id} className={`${surface} flex flex-col gap-2 p-4`}>
      <div className="flex flex-wrap items-center gap-2">
        <JobBadges job={job} />
        <JobButtons job={job} actions={actions} state={{ open, starting, setOpen, setStarting }} />
      </div>
      <JobSummary job={job} now={Date.now()} />
      <CardTriggers index={triggers} origin="cron" id={job.id} />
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
      <div data-page-find-native="">
        {open && <History job={job} />}
        {starting && <WatchStartForm watcherId={job.id} onDone={() => setStarting(false)} />}
        {job.template && <TemplateInstances watcherId={job.id} />}
      </div>
    </li>
  );
}

type JobFilter = "all" | "enabled" | "paused" | "templates";
const JOB_FILTERS: readonly JobFilter[] = ["all", "enabled", "paused", "templates"];
const JOB_LABELS: Record<JobFilter, string> = {
  all: "All",
  enabled: "Enabled",
  paused: "Paused",
  templates: "Watch templates",
};
const jobStates: Record<JobFilter, (j: CronView) => boolean> = {
  all: () => true,
  enabled: (j) => j.enabled,
  paused: (j) => !j.enabled,
  templates: (j) => j.template,
};

function jobText(job: CronView): string {
  return [job.id, job.enabled ? "enabled" : "paused", job.schedule ?? "manual / webhook only", job.timezone,
    actionLabel(job), job.deliver.join(", "), job.lastRun?.status, ...job.problems, ...job.warnings].join("\n");
}

function Jobs() {
  const query = useLiveQuery({ queryKey: ["cron"], queryFn: api.cron });
  const triggers = useTriggerIndex();
  const [text, setText] = useState("");
  const [state, setState] = useState<JobFilter>("all");
  const items = query.data?.items ?? [];
  const shown = items.filter(
    (j) =>
      jobStates[state](j) &&
      matchesQuery(text, j.id, j.then.uses, actionLabel(j), j.schedule, j.repoName, j.deliver.join(" "), j.problems.join(" ")),
  );
  const paging = usePaging(shown, "Jobs", `${text}|${state}`, jobText);
  return (
    <div className="flex flex-col gap-3">
      {query.error && <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />}
      <Reveal loading={query.isPending} fallback={<Skeleton rows={3} />}>
      {items.length > 0 && (
        <FilterBar
          query={text}
          onQuery={setText}
          label="Search jobs"
          placeholder="Search id, action, schedule, repo…"
          shown={shown.length}
          total={items.length}
        >
          <FilterSelect label="State" value={state} options={JOB_FILTERS} labels={JOB_LABELS} onChange={setState} />
        </FilterBar>
      )}
      {query.data && items.length === 0 && <EmptyState title="No cron jobs" hint="Create one with New job." />}
      {items.length > 0 && shown.length === 0 && <EmptyState title="No matching jobs" hint="Change the search or the state filter." />}
      <ul ref={paging.findRef} className="m-0 flex list-none flex-col gap-3 p-0">
        {paging.rows.map((j) => (
          <JobCard key={j.key} job={j} find={paging.findProps(j)} triggers={triggers} />
        ))}
      </ul>
      <Pager {...paging.pager} />
      <OrphanInstances known={items.map((j) => j.id)} />
      </Reveal>
    </div>
  );
}

function Back({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" data-back="" className={ghostButton} onClick={onBack}>
      <ActionLabel icon="back" label="Back to jobs" />
    </button>
  );
}

function CronContent({ route }: { route: Route }) {
  const [creating, setCreating] = useState(false);
  if (creating) {
    return (
      <PageLayout>
        <PageTitle title="New cron job" actions={<Back onBack={() => setCreating(false)} />} />
        <RegistryEditor
          key="new"
          kind={cronConfig.kind}
          noun={cronConfig.noun}
          entry={null}
          fields={cronConfig.fields}
          template={cronConfig.template}
          onSaved={(id) => {
            setCreating(false);
            navigate("cron", id);
          }}
          onDeleted={() => setCreating(false)}
        />
      </PageLayout>
    );
  }
  if (route.id !== null) {
    return (
      <PageLayout>
        <PageTitle title={route.id} actions={<Back onBack={() => navigate("cron")} />} />
        <RegistryDetail config={cronConfig} id={route.id} onDeleted={() => navigate("cron")} />
      </PageLayout>
    );
  }
  return (
    <PageLayout>
      <PageTitle
        title="Cron"
        actions={
          <button type="button" className={primaryButton} onClick={() => setCreating(true)}>
            <ActionLabel icon="plus" label="New job" />
          </button>
        }
      />
      <Jobs />
    </PageLayout>
  );
}

export function CronPage({ route }: { route: Route }) {
  const { scope } = useScope();
  return <RefreshBoundary key={`${scope.scope}:${scope.repo}:${route.id}`}><CronContent route={route} /></RefreshBoundary>;
}
