import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import type { AnalyticsRow, GroupBy } from "../apiTypes";
import { EmptyState, ErrorState, Skeleton } from "../components/EmptyState";
import { PageTitle, Segmented } from "../components/Page";
import { useScope } from "../scope";

const GROUPS: readonly GroupBy[] = ["day", "bot", "model", "pipeline", "step"];
const RANGES = ["7", "30", "90"] as const;

export function maxOf(rows: AnalyticsRow[]): number {
  return Math.max(0.000001, ...rows.map((r) => r.usd));
}

function Columns({ rows }: { rows: AnalyticsRow[] }) {
  const max = maxOf(rows);
  return (
    <div className="flex h-48 items-end gap-1 rounded-card border border-line bg-panel p-4" role="img" aria-label="Cost by day">
      {rows.map((r) => (
        <div key={r.key} className="group relative flex h-full min-w-1 flex-1 items-end" title={`${r.key}: $${r.usd.toFixed(3)}`}>
          <div
            className="w-full rounded-t-sm bg-linear-to-t from-accent to-accent-2 transition-[height] duration-300"
            style={{ height: `${String(Math.max(2, (r.usd / max) * 100))}%` }}
          />
        </div>
      ))}
    </div>
  );
}

function Bars({ rows }: { rows: AnalyticsRow[] }) {
  const max = maxOf(rows);
  return (
    <ul className="m-0 flex list-none flex-col gap-2.5 rounded-card border border-line bg-panel p-4">
      {rows.map((r) => (
        <li key={r.key} className="grid grid-cols-[minmax(80px,180px)_1fr_auto] items-center gap-3 text-sm">
          <span className="truncate font-mono text-muted">{r.key}</span>
          <span className="h-2.5 rounded-full bg-bg-2">
            <span
              className="block h-full rounded-full bg-linear-to-r from-accent to-accent-2"
              style={{ width: `${String(Math.max(1, (r.usd / max) * 100))}%` }}
            />
          </span>
          <span className="font-mono">${r.usd.toFixed(3)}</span>
        </li>
      ))}
    </ul>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1 border-l-2 border-line-2 pl-3">
      <span className="text-xs text-muted">{label}</span>
      <span className="font-mono text-2xl font-semibold">{value}</span>
    </div>
  );
}

export function AnalyticsPage() {
  const { scope } = useScope();
  const [groupBy, setGroupBy] = useState<GroupBy>("day");
  const [days, setDays] = useState<(typeof RANGES)[number]>("30");
  const query = useQuery({
    queryKey: ["analytics", groupBy, days, scope.repo],
    queryFn: () => api.analytics(groupBy, Number(days), scope.repo),
  });
  return (
    <div className="flex flex-col gap-5">
      <PageTitle
        title="Analytics"
        blurb="Spend and token usage across quests."
        actions={
          <div className="flex flex-wrap gap-2">
            <Segmented label="Group by" value={groupBy} options={GROUPS} onChange={setGroupBy} />
            <Segmented label="Range in days" value={days} options={RANGES} onChange={setDays} />
          </div>
        }
      />
      {query.error && <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />}
      {query.isPending && <Skeleton rows={5} />}
      {query.data && (
        <>
          <div className="grid grid-cols-3 gap-4 max-sm:grid-cols-1">
            <Stat label="Spend" value={`$${query.data.total.usd.toFixed(2)}`} />
            <Stat label="Tokens" value={query.data.total.tokens.toLocaleString()} />
            <Stat label="Runs" value={String(query.data.total.runs)} />
          </div>
          {query.data.rows.length === 0 && (
            <EmptyState title="No cost data in this range" hint="Costs are recorded as agent steps finish." />
          )}
          {query.data.rows.length > 0 && (groupBy === "day" ? <Columns rows={query.data.rows} /> : <Bars rows={query.data.rows} />)}
          {query.data.rows.length > 0 && (
            <table className="w-full border-collapse overflow-hidden rounded-card border border-line bg-panel text-md">
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th className="px-3 py-2 font-medium">{groupBy}</th>
                  <th className="px-3 py-2 text-right font-medium">Runs</th>
                  <th className="px-3 py-2 text-right font-medium">Tokens</th>
                  <th className="px-3 py-2 text-right font-medium">Cost</th>
                </tr>
              </thead>
              <tbody>
                {query.data.rows.map((r) => (
                  <tr key={r.key} className="border-t border-line">
                    <td className="px-3 py-1.75 font-mono">{r.key}</td>
                    <td className="px-3 py-1.75 text-right font-mono">{r.runs}</td>
                    <td className="px-3 py-1.75 text-right font-mono">{r.tokens.toLocaleString()}</td>
                    <td className="px-3 py-1.75 text-right font-mono">${r.usd.toFixed(3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </div>
  );
}
