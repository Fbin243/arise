import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { Badge } from "../components/Badge";
import { RegistryPage } from "../components/RegistryPage";
import { NotifierTestPanel } from "../components/TestPanels";
import { timeAgo } from "../lanes";
import type { Route } from "../router";
import { label, surface } from "../ui";
import { notifiersConfig } from "./registryConfigs";

const config = { ...notifiersConfig, below: (e: Parameters<typeof NotifierTestPanel>[0]["entry"]) => <NotifierTestPanel entry={e} /> };

function Results() {
  const query = useQuery({ queryKey: ["notifier-results"], queryFn: api.notifierResults, refetchInterval: 15000 });
  const rows = Object.entries(query.data ?? {});
  if (rows.length === 0) return null;
  const now = Date.now();
  return (
    <section className="mb-6">
      <h2 className={`${label} mb-2.5`}>Last delivery</h2>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {rows.map(([id, r]) => (
          <li key={id} className={`${surface} flex flex-wrap items-center gap-2 px-4 py-2`}>
            <span className="font-mono text-md">{id}</span>
            <Badge tone={r.ok ? "ok" : "bad"}>{r.ok ? "delivered" : "failed"}</Badge>
            <span className="font-mono text-xs text-dim">{timeAgo(r.at, now)}</span>
            {!r.ok && <span className="min-w-0 text-xs wrap-anywhere text-bad">{r.detail}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function NotifiersPage({ route }: { route: Route }) {
  return (
    <div>
      <Results />
      <RegistryPage config={config} selected={route.id} />
    </div>
  );
}
