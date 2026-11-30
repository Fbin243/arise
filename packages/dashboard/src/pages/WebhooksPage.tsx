import { useState } from "react";
import { ActionLabel } from "../components/Icon";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, problemsOf } from "../api";
import type { DeliveryView, WebhookView } from "../api";
import { Badge } from "../components/Badge";
import { CardTriggers, useTriggerIndex } from "../components/CardTriggers";
import type { TriggerIndex } from "../triggers-model";
import { EmptyState, ErrorState, ProblemList, Skeleton } from "../components/EmptyState";
import { Reveal } from "../components/Reveal";
import { FilterBar } from "../components/FilterBar";
import { Pager, usePaging } from "../components/Pager";
import { FilterSelect } from "../components/Page";
import { EditButton, ManagedPage } from "../components/ManagedPage";
import { matchesQuery } from "../filter";
import { WebhookTestPanel } from "../components/TestPanels";
import { parseJson } from "../json";
import type { Route } from "../router";
import { formatSchedule } from "../time";
import { button, field, ghostButton, num, surface, table, tableBox, td, th } from "../ui";
import { webhooksConfig } from "./registry-configs";

const config = { ...webhooksConfig, below: (e: Parameters<typeof WebhookTestPanel>[0]["entry"]) => <WebhookTestPanel entry={e} /> };

const tone: Record<string, "ok" | "bad" | "warn" | "neutral"> = {
  ok: "ok",
  rejected: "bad",
  error: "bad",
  duplicate: "neutral",
  ignored: "neutral",
  accepted: "warn",
  coalesced: "neutral",
};

function Deliveries({ id }: { id: string }) {
  const query = useQuery({ queryKey: ["webhooks", "deliveries", id], queryFn: () => api.deliveries(id), refetchInterval: 10000 });
  const rows: DeliveryView[] = query.data?.deliveries ?? [];
  return (
    <Reveal loading={query.isPending} fallback={<Skeleton rows={2} />}>
    {rows.length === 0 && <p className="text-sm text-muted">No deliveries yet.</p>}
    {rows.length > 0 &&
    <div className={tableBox}>
      <table className={table}>
        <thead>
          <tr>
            <th className={th}>Received</th>
            <th className={th}>Result</th>
            <th className={`${th} text-right`}>Events</th>
            <th className={`${th} text-right`}>Actions</th>
            <th className={th}>Detail</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((d) => (
            <tr key={d.id}>
              <td className={td}>{formatSchedule(d.received_at)}</td>
              <td className={td}>
                <Badge tone={tone[d.status] ?? "neutral"}>{d.status}</Badge>
              </td>
              <td className={`${td} ${num} text-right`}>{d.events}</td>
              <td className={`${td} ${num} text-right`}>{d.actions}</td>
              <td className={`${td} max-w-xl truncate`} title={d.detail}>
                {d.detail}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>}
    </Reveal>
  );
}

function SendTest({ id }: { id: string }) {
  const qc = useQueryClient();
  const [text, setText] = useState("{}");
  const send = useMutation({
    mutationFn: () => {
      const parsed = parseJson(text);
      if (!parsed.ok) throw new Error("payload is not valid JSON");
      return api.testWebhook(id, parsed.value);
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["webhooks"] }),
  });
  return (
    <div className="flex flex-col gap-2">
      <textarea
        className={`${field} min-h-20 w-full font-mono`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label="Test payload"
      />
      <div className="flex items-center gap-3">
        <button type="button" className={button} disabled={send.isPending} onClick={() => send.mutate()}>
          <ActionLabel icon="send" label="Send test" showLabel />
        </button>
        {send.data && (
          <span className="font-mono text-xs text-muted">
            {send.data.outcome}: {send.data.body}
          </span>
        )}
      </div>
      {send.error && <ProblemList problems={problemsOf(send.error)} />}
    </div>
  );
}

function details(hook: WebhookView): string {
  const parts: string[] = [];
  if (hook.events.length > 0) parts.push(`events ${hook.events.join(", ")}`);
  if (hook.parser !== null) parts.push(`parser ${hook.parser}`);
  if (hook.coalesce !== null && hook.coalesce !== undefined) parts.push(`coalesce ${String(hook.coalesce.windowSec)}s`);
  if (hook.rateLimitPerMin !== null) parts.push(`${String(hook.rateLimitPerMin)}/min`);
  parts.push(hook.deliverOnly ? "deliver only" : `${String(hook.then.length)} actions`);
  if (hook.deliver.length > 0) parts.push(`deliver ${hook.deliver.join(", ")}`);
  return parts.join(" · ");
}

function HookCard({ hook, find, triggers }: { hook: WebhookView; find: Record<string, string | undefined>; triggers: TriggerIndex | undefined }) {
  const [open, setOpen] = useState(false);
  return (
    <li {...find} data-nav-item={hook.id} className={`${surface} flex flex-col gap-2 p-4`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 font-mono text-lg font-medium wrap-anywhere">{hook.id}</span>
        <Badge tone={hook.enabled ? "ok" : "neutral"}>{hook.enabled ? "enabled" : "disabled"}</Badge>
        {hook.verify !== null && <Badge tone="info">{hook.verify}</Badge>}
        {hook.secretEnv !== null && (
          <Badge tone={hook.secretSet ? "ok" : "warn"}>{hook.secretSet ? `${hook.secretEnv} set` : `${hook.secretEnv} missing`}</Badge>
        )}
        <div className="ml-auto flex gap-2">
          <button type="button" className={ghostButton} aria-expanded={open} onClick={() => setOpen(!open)}>
            <ActionLabel icon="list" label="Deliveries" />
          </button>
          <EditButton config={config} id={hook.id} />
        </div>
      </div>
      <p className="font-mono text-sm wrap-anywhere text-muted">POST {hook.url ?? hook.route}</p>
      {hook.description !== "" && <p className="text-sm text-muted">{hook.description}</p>}
      <p className="font-mono text-xs text-muted">{details(hook)}</p>
      <CardTriggers
        index={triggers}
        origin="webhook"
        id={hook.id}
        empty={hook.deliverOnly || hook.then.length === 0 ? "No trigger is generated (deliver only)" : undefined}
      />
      <p className="font-mono text-xs text-dim">
        Last delivery{" "}
        {hook.lastDelivery === null ? "never" : `${hook.lastDelivery.status} ${formatSchedule(hook.lastDelivery.received_at)}`}
      </p>
      {hook.problems.map((p) => (
        <p key={p} className="text-xs text-bad">
          {p}
        </p>
      ))}
      {hook.warnings.map((p) => (
        <p key={p} className="text-xs text-warn">
          {p}
        </p>
      ))}
      {open && (
        <div data-page-find-native="">
          <Deliveries id={hook.id} />
          <SendTest id={hook.id} />
        </div>
      )}
    </li>
  );
}

type HookFilter = "all" | "enabled" | "disabled";
const HOOK_FILTERS: readonly HookFilter[] = ["all", "enabled", "disabled"];
const HOOK_LABELS: Record<HookFilter, string> = { all: "All", enabled: "Enabled", disabled: "Disabled" };
const hookStates: Record<HookFilter, (h: WebhookView) => boolean> = {
  all: () => true,
  enabled: (h) => h.enabled,
  disabled: (h) => !h.enabled,
};

function hookText(hook: WebhookView): string {
  return [hook.id, hook.enabled ? "enabled" : "disabled", hook.verify, hook.url ?? hook.route,
    hook.description, details(hook), hook.lastDelivery?.status, ...hook.problems, ...hook.warnings].join("\n");
}

function Hooks() {
  const query = useQuery({ queryKey: ["webhooks"], queryFn: api.webhooks, refetchInterval: 15000 });
  const triggers = useTriggerIndex();
  const [text, setText] = useState("");
  const [state, setState] = useState<HookFilter>("all");
  const items = query.data?.items ?? [];
  const shown = items.filter(
    (h) =>
      hookStates[state](h) && matchesQuery(text, h.id, h.url, h.route, h.description, h.verify, h.deliver.join(" "), h.problems.join(" ")),
  );
  const paging = usePaging(shown, "Webhook routes", `${text}|${state}`, hookText);
  return (
    <section className="flex flex-col gap-3" aria-label="Webhook routes">
      {query.error && <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />}
      <Reveal loading={query.isPending} fallback={<Skeleton rows={3} />}>
      {items.length > 0 && (
        <FilterBar
          query={text}
          onQuery={setText}
          label="Search routes"
          placeholder="Search id, URL, description…"
          shown={shown.length}
          total={items.length}
        >
          <FilterSelect label="State" value={state} options={HOOK_FILTERS} labels={HOOK_LABELS} onChange={setState} />
        </FilterBar>
      )}
      {query.data && items.length === 0 && <EmptyState title="No webhooks" />}
      {items.length > 0 && shown.length === 0 && <EmptyState title="No matching routes" hint="Change the search or the state filter." />}
      <ul ref={paging.findRef} className="m-0 flex list-none flex-col gap-3 p-0">
        {paging.rows.map((h) => (
          <HookCard key={h.id} hook={h} find={paging.findProps(h)} triggers={triggers} />
        ))}
      </ul>
      <Pager {...paging.pager} />
      </Reveal>
    </section>
  );
}

export function WebhooksPage({ route }: { route: Route }) {
  return (
    <ManagedPage config={config} route={route}>
      <Hooks />
    </ManagedPage>
  );
}
