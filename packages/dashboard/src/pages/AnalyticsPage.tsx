import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import type { AnalyticsRow, GroupBy } from "../api";
import { EmptyState, ErrorState, Skeleton } from "../components/EmptyState";
import { Reveal } from "../components/Reveal";
import { FilterSelect, PageLayout, PageTitle } from "../components/Page";
import { Pager, usePaging } from "../components/Pager";
import { useScope } from "../scope";
import { label, surface, sysWindow, table, tableBox, td, th } from "../ui";

const GROUPS: readonly GroupBy[] = ["day", "bot", "model", "pipeline", "step"];
const RANGES = ["7", "30", "90"] as const;

export function maxOf(rows: AnalyticsRow[]): number {
  return Math.max(0.000001, ...rows.map((r) => r.usd));
}

function Columns({ rows }: { rows: AnalyticsRow[] }) {
  const max = maxOf(rows);
  const first = rows[0]?.key;
  const last = rows.at(-1)?.key;
  return (
    <figure className={`${surface} m-0 p-4`}>
      <figcaption className={`${label} mb-3 flex justify-between`}>
        <span>Spend per day</span>
        <span className="font-mono tracking-normal">max ${max.toFixed(3)}</span>
      </figcaption>
      <div className="flex h-44 items-end gap-0.75 border-b border-line-2" role="img" aria-label="Cost by day">
        {rows.map((r) => (
          <div key={r.key} className="group flex h-full min-w-0 flex-1 items-end" title={`${r.key}: $${r.usd.toFixed(3)}`}>
            <div
              className="w-full bg-accent/70 transition-[height,background-color] duration-150 group-hover:bg-accent"
              style={{ height: `${String(Math.max(2, (r.usd / max) * 100))}%` }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between font-mono text-2xs text-dim">
        <span>{first}</span>
        <span>{last}</span>
      </div>
    </figure>
  );
}

function Bars({ rows }: { rows: AnalyticsRow[] }) {
  const max = maxOf(rows);
  return (
    <ul className={`${surface} m-0 flex list-none flex-col gap-2.5 p-4`}>
      {rows.map((r) => (
        <li key={r.key} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 text-sm sm:grid-cols-[minmax(0,180px)_minmax(0,1fr)_auto]">
          <span className="truncate font-mono text-muted" title={r.key}>
            {r.key}
          </span>
          <span className="order-3 col-span-2 h-2 border border-line bg-bg sm:order-0 sm:col-span-1">
            <span className="block h-full bg-accent/80" style={{ width: `${String(Math.max(1, (r.usd / max) * 100))}%` }} />
          </span>
          <span className="font-mono">${r.usd.toFixed(3)}</span>
        </li>
      ))}
    </ul>
  );
}

function Stat({ name, value }: { name: string; value: string }) {
  return (
    <div className={`${sysWindow} flex flex-col gap-2 px-4 py-3.5`}>
      <dt className={label}>{name}</dt>
      <dd className="m-0 font-mono text-3xl leading-none wrap-anywhere text-fg">{value}</dd>
    </div>
  );
}

function analyticsText(row: { key: string; runs: number; tokens: number; usd: number }): string {
  return `${row.key}\n${row.runs}\n${row.tokens.toLocaleString()}\n$${row.usd.toFixed(3)}`;
}

export function AnalyticsPage() {
  const { scope } = useScope();
  const [groupBy, setGroupBy] = useState<GroupBy>("day");
  const [days, setDays] = useState<(typeof RANGES)[number]>("30");
  const query = useQuery({
    queryKey: ["analytics", groupBy, days, scope.repo],
    queryFn: () => api.analytics(groupBy, Number(days), scope.repo),
  });
  const paging = usePaging(query.data?.rows ?? [], "Analytics", `${groupBy}|${days}|${scope.repo ?? ""}`, analyticsText);
  return (
    <PageLayout>
      <PageTitle
        title="Analytics"
        actions={
          <div className="flex flex-wrap gap-2">
            <FilterSelect label="Group by" value={groupBy} options={GROUPS} onChange={setGroupBy} />
            <FilterSelect label="Range (days)" value={days} options={RANGES} onChange={setDays} />
          </div>
        }
      />
      {query.error && <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />}
      <Reveal loading={query.isPending} fallback={<Skeleton rows={5} />}>
      {query.data && (
        <>
          <dl className="m-0 grid grid-cols-3 gap-4 max-sm:grid-cols-1">
            <Stat name="Spend" value={`$${query.data.total.usd.toFixed(2)}`} />
            <Stat name="Tokens" value={query.data.total.tokens.toLocaleString()} />
            <Stat name="Runs" value={String(query.data.total.runs)} />
          </dl>
          {query.data.rows.length === 0 && <EmptyState title="No cost data in this range" />}
          {query.data.rows.length > 0 && (groupBy === "day" ? <Columns rows={query.data.rows} /> : <Bars rows={query.data.rows} />)}
          {query.data.rows.length > 0 && (
            <div className={tableBox}>
              <table className={table}>
                <thead>
                  <tr>
                    <th className={th}>{groupBy}</th>
                    <th className={`${th} text-right`}>Runs</th>
                    <th className={`${th} text-right`}>Tokens</th>
                    <th className={`${th} text-right`}>Cost</th>
                  </tr>
                </thead>
                <tbody ref={paging.findRef}>
                  {paging.rows.map((r) => (
                    <tr key={r.key} {...paging.findProps(r)} className="hover:bg-panel-2">
                      <td className={`${td} font-mono wrap-anywhere`}>{r.key}</td>
                      <td className={`${td} text-right font-mono`}>{r.runs}</td>
                      <td className={`${td} text-right font-mono`}>{r.tokens.toLocaleString()}</td>
                      <td className={`${td} text-right font-mono`}>${r.usd.toFixed(3)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pager {...paging.pager} />
        </>
      )}
      </Reveal>
    </PageLayout>
  );
}
