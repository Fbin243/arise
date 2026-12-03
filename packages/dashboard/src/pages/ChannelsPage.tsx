import { useLiveQuery } from "../refresh-guard";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { api } from "../api";
import type { EntryView } from "../api";
import { ChannelTargets } from "../components/ChannelTargets";
import { Badge, EnabledBadge } from "../components/Badge";
import { EmptyState, ErrorState, Skeleton } from "../components/EmptyState";
import { Reveal } from "../components/Reveal";
import { FilterBar } from "../components/FilterBar";
import { Pager, usePaging } from "../components/Pager";
import { EditButton, ManagedPage } from "../components/ManagedPage";
import { ChannelTestPanel } from "../components/TestPanels";
import { matchesQuery } from "../filter";
import { timeAgo } from "../lanes";
import type { Route } from "../router";
import { surface } from "../ui";
import { channelsConfig } from "./registry-configs";

const config = { ...channelsConfig, below: (e: Parameters<typeof ChannelTestPanel>[0]["entry"]) => <ChannelTestPanel entry={e} /> };

function describe(e: EntryView): string {
  return channelsConfig.describe?.(e) ?? "";
}

function Channels() {
  const list = useLiveQuery({ queryKey: ["registry", "list", "channels", null], queryFn: () => api.registryList("channels", null) });
  const results = useQuery({ queryKey: ["channel-results"], queryFn: api.channelResults, refetchInterval: 15000 });
  const [text, setText] = useState("");
  const items = list.data?.items ?? [];
  const shown = items.filter((e) => matchesQuery(text, e.id, describe(e), e.source));
  const now = Date.now();
  const channelText = useCallback((entry: EntryView) => {
    const delivery = results.data?.[entry.id];
    return [entry.id, describe(entry), entry.enabled ? "Enabled" : "Disabled", ...entry.problems,
      delivery ? (delivery.ok ? "delivered" : `failed ${delivery.detail}`) : "Last delivery never"].join("\n");
  }, [results.data]);
  const paging = usePaging(shown, "Channels", text, channelText);
  return (
    <section className="flex flex-col gap-3" aria-label="Channels">
      {list.error && <ErrorState message={list.error.message} onRetry={() => void list.refetch()} />}
      <Reveal loading={list.isPending} fallback={<Skeleton rows={2} />}>
      {items.length > 0 && (
        <FilterBar
          query={text}
          onQuery={setText}
          label="Search channels"
          placeholder="Search id, script…"
          shown={shown.length}
          total={items.length}
        />
      )}
      {list.data && items.length === 0 && <EmptyState title="No channels" hint="Create one with New channel." />}
      {items.length > 0 && shown.length === 0 && <EmptyState title="No matching channels" hint="Change the search." />}
      <ul ref={paging.findRef} className="m-0 flex list-none flex-col gap-3 p-0">
        {paging.rows.map((e) => {
          const r = results.data?.[e.id];
          return (
            <li key={e.id} {...paging.findProps(e)} data-nav-item={e.id} className={`${surface} flex flex-col gap-2 p-4`}>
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
      <ChannelTargets query={text} />
      </Reveal>
    </section>
  );
}

export function ChannelsPage({ route }: { route: Route }) {
  return (
    <ManagedPage config={config} route={route}>
      <Channels />
    </ManagedPage>
  );
}
