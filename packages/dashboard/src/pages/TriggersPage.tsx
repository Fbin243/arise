import { useLiveQuery } from "../refresh-guard";
import { useMemo, useState } from "react";
import { api, type CompiledTrigger } from "../api";
import { Badge } from "../components/Badge";
import { CodeBlock } from "../components/LogBlock";
import { yamlBlock } from "../log-format";
import { EmptyState, ErrorState, Skeleton } from "../components/EmptyState";
import { FilterBar } from "../components/FilterBar";
import { Pager, usePaging } from "../components/Pager";
import { RegistryPage } from "../components/RegistryPage";
import { Reveal } from "../components/Reveal";
import { useDebouncedValue } from "../use-debounced-value";
import { navigate, type Route } from "../router";
import { ghostButton, hint, surface } from "../ui";
import { derivedText, editTarget, filterDerived, isDerived, ORIGIN_FILTERS, thenUses, type OriginFilter } from "../triggers-model";
import { triggersConfig } from "./registry-configs";

function DerivedDetail({ row }: { row: CompiledTrigger }) {
  const target = editTarget(row);
  return (
    <div className={`${surface} flex flex-col gap-2 p-4`} data-derived-detail={row.id}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-md wrap-anywhere">{row.id}</span>
        <Badge>{row.origin}</Badge>
        <Badge>read only</Badge>
        {target !== null && (
          <button type="button" className={`${ghostButton} ml-auto`} onClick={() => navigate(target.tab, target.id)}>
            {`Edit at ${target.label}`}
          </button>
        )}
      </div>
      <p className={hint}>Generated from another file. Change it there.</p>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 font-mono text-xs">
        <dt className="text-dim">when</dt>
        <dd>{row.when.join(", ")}</dd>
        {row.ifExpr !== null && <dt className="text-dim">if</dt>}
        {row.ifExpr !== null && <dd className="wrap-anywhere">{row.ifExpr}</dd>}
        {row.dedupeKey !== null && <dt className="text-dim">dedupe key</dt>}
        {row.dedupeKey !== null && <dd className="wrap-anywhere">{row.dedupeKey}</dd>}
        {row.debounceMs !== null && <dt className="text-dim">debounce</dt>}
        {row.debounceMs !== null && <dd>{`${String(row.debounceMs)} ms`}</dd>}
        {row.rateLimit !== null && <dt className="text-dim">rate limit</dt>}
        {row.rateLimit !== null && <dd>{row.rateLimit}</dd>}
        {row.concurrency !== null && <dt className="text-dim">concurrency</dt>}
        {row.concurrency !== null && <dd>{String(row.concurrency)}</dd>}
      </dl>
      <CodeBlock block={yamlBlock(row.action)} className="m-0 max-h-64 overflow-auto border border-line bg-panel px-2 py-1.5 text-xs" />
    </div>
  );
}

function DerivedList({ rows, waits }: { rows: CompiledTrigger[]; waits: number }) {
  const [text, setText] = useState("");
  const [origin, setOrigin] = useState<OriginFilter>("all");
  const [selected, setSelected] = useState<string | null>(null);
  const query = useDebouncedValue(text, 180);
  const shown = useMemo(() => filterDerived(rows, query, origin), [rows, query, origin]);
  const paging = usePaging(shown, "Derived triggers", `${query}\n${origin}`, derivedText);
  const current = selected === null ? undefined : rows.find((row) => row.id === selected);
  return (
    <section className="flex flex-col gap-3" aria-label="Generated triggers">
      <h2 className="text-md font-medium">{`Generated from other files (read only) (${String(rows.length)})`}</h2>
      <FilterBar query={text} onQuery={setText} label="Search generated triggers" placeholder="Search id, event, action…" shown={shown.length} total={rows.length}>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Origin">
          {ORIGIN_FILTERS.map((name) => (
            <button key={name} type="button" className={ghostButton} aria-pressed={origin === name} onClick={() => setOrigin(name)}>
              {name}
            </button>
          ))}
        </div>
      </FilterBar>
      {rows.length === 0 && <EmptyState title="No generated triggers" hint="Cron jobs, webhooks and watchers with a then: appear here." />}
      <ul ref={paging.findRef} className="m-0 flex list-none flex-col gap-1 p-0">
        {paging.rows.map((row) => (
          <li key={row.id} {...paging.findProps(row)} data-nav-item={row.id}>
            <button
              type="button"
              className={`${surface} flex w-full flex-wrap items-center gap-2 p-2 text-left`}
              aria-pressed={selected === row.id}
              onClick={() => setSelected(selected === row.id ? null : row.id)}
            >
              <span className="font-mono text-sm wrap-anywhere">{row.id}</span>
              <Badge>{row.origin}</Badge>
              <span className="font-mono text-xs text-muted">{`${row.when.join(", ")} → ${thenUses(row.action)}`}</span>
            </button>
          </li>
        ))}
      </ul>
      <Pager {...paging.pager} />
      {current !== undefined && <DerivedDetail row={current} />}
      {waits > 0 && <p className={hint}>{`Active waits: ${String(waits)} (temporary, created by wait steps)`}</p>}
    </section>
  );
}

function Derived() {
  const query = useLiveQuery({
    queryKey: ["compiled-triggers"],
    queryFn: api.compiledTriggers,
  });
  const rows = useMemo(() => (query.data?.items ?? []).filter(isDerived), [query.data]);
  return (
    <>
      {query.error && <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />}
      <Reveal loading={query.isPending} fallback={<Skeleton rows={3} />}>
        {query.data && <DerivedList rows={rows} waits={query.data.waits} />}
      </Reveal>
    </>
  );
}

export function TriggersPage({ route }: { route: Route }) {
  return <RegistryPage config={triggersConfig} selected={route.id} footer={<Derived />} />;
}
