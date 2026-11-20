import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api";
import type { EntryView } from "../api-types";
import { Badge, EnabledBadge } from "../components/Badge";
import { EmptyState, ErrorState, Skeleton } from "../components/EmptyState";
import { FilterBar } from "../components/FilterBar";
import { Pager, usePaging } from "../components/Pager";
import { EditButton, ManagedPage } from "../components/ManagedPage";
import { NotifierTestPanel } from "../components/TestPanels";
import { matchesQuery } from "../filter";
import { timeAgo } from "../lanes";
import type { Route } from "../router";
import { surface } from "../ui";
import { notifiersConfig } from "./registry-configs";

const config = { ...notifiersConfig, below: (e: Parameters<typeof NotifierTestPanel>[0]["entry"]) => <NotifierTestPanel entry={e} /> };

function describe(e: EntryView): string {
  return notifiersConfig.describe?.(e) ?? "";
}

function Notifiers() {
  const list = useQuery({ queryKey: ["registry", "list", "notifiers", null], queryFn: () => api.registryList("notifiers", null) });
  const results = useQuery({ queryKey: ["notifier-results"], queryFn: api.notifierResults, refetchInterval: 15000 });
  const [text, setText] = useState("");
  const items = list.data?.items ?? [];
  const shown = items.filter((e) => matchesQuery(text, e.id, describe(e), e.source));
  const now = Date.now();
  const paging = usePaging(shown, "Notifiers", text);
  return (
    <section className="flex flex-col gap-3" aria-label="Notifiers">
      {list.error && <ErrorState message={list.error.message} onRetry={() => void list.refetch()} />}
      {list.isPending && <Skeleton rows={2} />}
      {items.length > 0 && (
        <FilterBar
          query={text}
          onQuery={setText}
          label="Search notifiers"
          placeholder="Search id, script…"
          shown={shown.length}
          total={items.length}
        />
      )}
      {list.data && items.length === 0 && <EmptyState title="No notifiers" hint="Create one with New notifier." />}
      {items.length > 0 && shown.length === 0 && <EmptyState title="No matching notifiers" hint="Change the search." />}
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {paging.rows.map((e) => {
          const r = results.data?.[e.id];
          return (
            <li key={e.id} data-nav-item={e.id} className={`${surface} flex flex-col gap-2 p-4`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 font-mono text-lg font-medium wrap-anywhere">{e.id}</span>
                <EnabledBadge enabled={e.enabled} />
                <div className="ml-auto">
                  <EditButton config={config} id={e.id} />
                </div>
              </div>
              <p className="font-mono text-sm wrap-anywhere text-muted">{describe(e)}</p>
              <p className="flex flex-wrap items-center gap-2 font-mono text-xs text-dim">
                Last delivery
                {r === undefined ? (
                  " never"
                ) : (
                  <>
                    <Badge tone={r.ok ? "ok" : "bad"}>{r.ok ? "delivered" : "failed"}</Badge>
                    {timeAgo(r.at, now)}
                  </>
                )}
              </p>
              {r !== undefined && !r.ok && <p className="text-xs wrap-anywhere text-bad">{r.detail}</p>}
              {e.problems.map((p) => (
                <p key={p} className="text-xs text-bad">
                  {p}
                </p>
              ))}
            </li>
          );
        })}
      </ul>
      <Pager {...paging.pager} />
    </section>
  );
}

export function NotifiersPage({ route }: { route: Route }) {
  return (
    <ManagedPage config={config} route={route}>
      <Notifiers />
    </ManagedPage>
  );
}
