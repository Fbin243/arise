import { useState } from "react";
import { ActionLabel, Icon } from "./Icon";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, problemsOf } from "../api";
import type { WatchInstanceView, WatchRun } from "../api";
import { Badge, type BadgeTone } from "./Badge";
import { ErrorState, Skeleton } from "./EmptyState";
import { Reveal } from "./Reveal";
import { Pager, usePaging } from "./Pager";
import { useToast } from "./Toast";
import { timeAgo } from "../lanes";
import { healthLook } from "../watch-health";
import { formatSchedule } from "../time";
import { button, dangerButton, ghostButton, label, num, surface, table, tableBox, td, th } from "../ui";

const statusTone: Record<string, BadgeTone> = { active: "ok", stopped: "neutral", expired: "warn", failed: "bad" };
const runTone: Record<string, BadgeTone> = { success: "ok", silent: "neutral", done: "accent", fail: "bad", running: "warn" };

function every(ms: number): string {
  if (ms % 60_000 === 0) return `${String(ms / 60_000)}m`;
  return `${String(Math.round(ms / 1000))}s`;
}

function left(w: WatchInstanceView, now: number): string {
  if (w.expiresAt === null) return "always on";
  const minutes = Math.max(0, Math.round((w.expiresAt - now) / 60_000));
  return `${String(minutes)}m left`;
}

function bound(w: WatchInstanceView): string {
  if (w.questId !== null) return `quest ${w.questId}${w.questTitle === null ? "" : ` · ${w.questTitle}`}`;
  if (w.sessionId !== null) return `session ${w.sessionId}`;
  return "not bound";
}

function Runs({ id }: { id: string }) {
  const query = useQuery({ queryKey: ["watches", "runs", id], queryFn: () => api.watchRuns(id), refetchInterval: 10000 });
  const runs: WatchRun[] = query.data?.runs ?? [];
  return (
    <Reveal loading={query.isPending} fallback={<Skeleton rows={2} />}>
    {runs.length === 0 && <p className="px-3 py-2 text-sm text-muted">No runs yet.</p>}
    {runs.length > 0 &&
    <div className={tableBox}>
      <table className={table}>
        <thead>
          <tr>
            <th className={th}>Started</th>
            <th className={th}>Status</th>
            <th className={`${th} text-right`}>Events</th>
            <th className={th}>Detail</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.id}>
              <td className={td}>{formatSchedule(r.startedAt)}</td>
              <td className={td}>
                <Badge tone={runTone[r.status] ?? "neutral"}>{r.status}</Badge>
              </td>
              <td className={`${td} ${num} text-right`}>{r.events}</td>
              <td className={`${td} max-w-xl truncate`} title={r.detail}>
                {r.detail}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>}
    </Reveal>
  );
}

function InstanceCard({ w, find }: { w: WatchInstanceView; find: Record<string, string | undefined> }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const refresh = () => void qc.invalidateQueries({ queryKey: ["watches"] });
  const fail = (err: Error) => toast.push("error", problemsOf(err).join("; "));
  const run = useMutation({
    mutationFn: () => api.runWatch(w.id),
    onSuccess: (r) => {
      toast.push("ok", r.run === null ? "Run started" : `Run ${r.run.status}`);
      refresh();
    },
    onError: fail,
  });
  const stop = useMutation({ mutationFn: () => api.removeWatch(w.id), onSuccess: refresh, onError: fail });
  const reset = useMutation({
    mutationFn: () => api.resetWatch(w.id),
    onSuccess: () => {
      toast.push("ok", "State cleared; the next run records a fresh baseline");
      refresh();
    },
    onError: fail,
  });
  const resume = useMutation({ mutationFn: () => api.resumeWatch(w.id), onSuccess: refresh, onError: fail });
  const now = Date.now();
  const active = w.status === "active";
  const params = Object.entries(w.params)
    .map(([k, v]) => `${k}=${v}`)
    .join("  ");
  return (
    <li {...find} data-nav-item={w.id} className={`${surface} flex flex-col gap-2 p-4`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 font-mono text-lg font-medium wrap-anywhere">{w.watcherId}</span>
        <Badge tone={statusTone[w.status] ?? "neutral"}>{w.status}</Badge>
        <Badge tone="info">{w.origin}</Badge>
        <span className={`inline-flex items-center gap-1.5 font-mono text-2xs ${healthLook(w).text}`} title={w.health.detail}>
          <span aria-hidden="true" className={`size-1.5 ${healthLook(w).dot}`} />
          {healthLook(w).label}
        </span>
        {w.running && <Badge tone="warn">running</Badge>}
        {!w.watcherKnown && <Badge tone="bad">definition missing</Badge>}
        <span className="font-mono text-xs text-dim">{w.short}</span>
        <span className="ml-auto flex gap-2">
          {active && (
            <button type="button" className={button} disabled={run.isPending || w.running} onClick={() => run.mutate()}>
              <ActionLabel icon="play" label="Run now" />
            </button>
          )}
          {!active && (
            <button type="button" className={ghostButton} disabled={resume.isPending} onClick={() => resume.mutate()}>
              <ActionLabel icon="refresh" label="Restart" />
            </button>
          )}
          <button type="button" className={ghostButton} disabled={reset.isPending} onClick={() => reset.mutate()}>
            <ActionLabel icon="reset" label="Reset state" />
          </button>
          <button type="button" data-nav-open="" className={ghostButton} aria-expanded={open} onClick={() => setOpen(!open)}>
            <ActionLabel icon="list" label="Runs" />
          </button>
          <button type="button" data-delete="" className={dangerButton} disabled={stop.isPending} onClick={() => stop.mutate()}>
            <ActionLabel icon={w.origin === "background" && active ? "pause" : "stop"} label={w.origin === "background" && active ? "Pause" : "Stop"} />
          </button>
        </span>
      </div>
      <p className="font-mono text-sm text-muted">{params === "" ? "no parameters" : params}</p>
      <p className="font-mono text-xs text-muted">
        every {every(w.everyMs)} · {left(w, now)} · {bound(w)}
      </p>
      <p className="font-mono text-xs text-dim">
        {w.runs} runs · last {w.lastRun === null ? "never" : `${w.lastRun.status} ${timeAgo(w.lastRun.startedAt, now)}`}
        {w.stopReason === null ? "" : ` · ${w.stopReason}`}
      </p>
      {w.health.unhealthy && <p className={`text-xs wrap-anywhere ${healthLook(w).text}`}>{w.health.detail}</p>}
      {w.lastError !== null && !w.health.unhealthy && <p className="text-xs wrap-anywhere text-bad">{w.lastError}</p>}
      {open && <div data-page-find-native=""><Runs id={w.id} /></div>}
    </li>
  );
}

function instanceText(item: WatchInstanceView): string {
  return [item.watcherId, item.status, item.origin, item.health.detail, item.lastError, item.stopReason,
    ...Object.entries(item.params).map(([key, value]) => `${key}=${value}`), `${item.runs} runs`, item.lastRun?.status].join("\n");
}

function InstanceItems({ items }: { items: WatchInstanceView[] }) {
  const paging = usePaging(items, "Instances", "", instanceText);
  return (
    <>
      <ul ref={paging.findRef} className="m-0 flex list-none flex-col gap-2 p-0">
        {paging.rows.map((w) => (
          <InstanceCard key={w.id} w={w} find={paging.findProps(w)} />
        ))}
      </ul>
      <Pager {...paging.pager} />
    </>
  );
}

export function useWatches() {
  return useQuery({ queryKey: ["watches"], queryFn: api.watches, refetchInterval: 10000 });
}

export function TemplateInstances({ watcherId }: { watcherId: string }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const query = useWatches();
  const mine = (query.data?.items ?? []).filter((w) => w.watcherId === watcherId);
  const activeCount = mine.filter((w) => w.status === "active").length;
  const items = mine.filter((w) => all || w.status === "active");
  const finished = mine.length - activeCount;
  if (query.error) return <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <button type="button" className={ghostButton} aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name={open ? "down" : "right"} /> Instances ({activeCount} running)
        </button>
        {open && finished > 0 && (
          <button type="button" className={ghostButton} aria-pressed={all} onClick={() => setAll(!all)}>
            <ActionLabel icon={all ? "hide" : "eye"} label={all ? "Hide finished" : `Show finished (${String(finished)})`} />
          </button>
        )}
      </div>
      {open && (items.length === 0 ? <p className="text-sm text-muted">No active instances.</p> : <InstanceItems items={items} />)}
    </div>
  );
}

export function OrphanInstances({ known }: { known: string[] }) {
  const query = useWatches();
  const items = (query.data?.items ?? []).filter((w) => w.status === "active" && !known.includes(w.watcherId));
  if (items.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <h2 className={label}>Instances without a template</h2>
      <InstanceItems items={items} />
    </section>
  );
}
