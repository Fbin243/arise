import { useMemo, useState } from "react";
import { ActionLabel } from "../components/Icon";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, problemsOf } from "../api";
import type { ModuleView } from "../api";
import { Badge, type BadgeTone } from "../components/Badge";
import { EmptyState, ErrorState, ProblemList, Skeleton } from "../components/EmptyState";
import { Reveal } from "../components/Reveal";
import { PageLayout, PageTitle } from "../components/Page";
import { useToast } from "../components/Toast";
import { parseJson } from "../json";
import { useScope } from "../scope";
import { useFindReveal } from "../page-find-state";
import { button, field, ghostButton, hint, surface } from "../ui";
import { useJsonDraft } from "../json-draft";

const statusTone: Record<string, BadgeTone> = { active: "ok", disabled: "neutral", invalid: "bad" };

function Contributions({ ext }: { ext: ModuleView }) {
  const groups: [string, string[]][] = [
    ["steps", ext.steps],
    ["probes", ext.probes],
    ["events", ext.events],
    ["webhook providers", ext.webhooks],
  ];
  return (
    <div className="flex flex-col gap-1">
      {groups
        .filter(([, ids]) => ids.length > 0)
        .map(([name, ids]) => (
          <p key={name} className="font-mono text-xs wrap-anywhere text-muted">
            <span className="text-dim">{name}: </span>
            {ids.join(", ")}
          </p>
        ))}
    </div>
  );
}

function ConfigEditor({ ext }: { ext: ModuleView }) {
  const { scope } = useScope();
  const qc = useQueryClient();
  const toast = useToast();
  const { text, setText, changed } = useJsonDraft(ext.rawConfig);
  const save = useMutation({
    mutationFn: () => {
      const parsed = parseJson(text);
      if (!parsed.ok) throw new Error("config is not valid JSON");
      return api.saveIntegrationConfig(ext.id, scope, parsed.value);
    },
    onSuccess: () => {
      toast.push("ok", `Saved ${ext.id} config`);
      void qc.invalidateQueries({ queryKey: ["integrations"] });
    },
  });
  return (
    <div className="flex flex-col gap-2">
      <textarea
        className={`${field} min-h-32 w-full font-mono`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label={`${ext.id} config`}
      />
      <div>
        <button type="button" className={button} disabled={save.isPending} onClick={() => save.mutate()}>
          <ActionLabel icon="save" label="Save config" />
        </button>
      </div>
      {save.error && <ProblemList problems={problemsOf(save.error)} />}
      {changed && <p className={hint}>Configuration changed on the server. Your draft is preserved.</p>}
    </div>
  );
}

function Card({ ext }: { ext: ModuleView }) {
  const { scope } = useScope();
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const configText = useMemo(() => JSON.stringify(ext.rawConfig, null, 2), [ext.rawConfig]);
  useFindReveal(configText, () => setOpen(true), !open);
  const toggle = useMutation({
    mutationFn: () => api.setIntegrationEnabled(ext.id, scope, !ext.enabled),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["integrations"] }),
    onError: (err) => toast.push("error", problemsOf(err).join("; ")),
  });
  return (
    <li className={`${surface} flex flex-col gap-2 p-4`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 font-mono text-lg font-medium wrap-anywhere">{ext.id}</span>
        <Badge tone={statusTone[ext.status] ?? "neutral"}>{ext.status}</Badge>
        <Badge tone="info">built-in</Badge>
        {ext.running && <Badge tone="ok">running</Badge>}
        {ext.runtimeError !== null && <Badge tone="bad">{ext.runtimeError}</Badge>}
        <span className="ml-auto flex gap-2">
          <button type="button" className={ghostButton} aria-expanded={open} onClick={() => setOpen(!open)}>
            <ActionLabel icon="settings" label="Config" />
          </button>
          <button type="button" className={button} disabled={toggle.isPending} onClick={() => toggle.mutate()}>
            <ActionLabel icon="power" label={ext.enabled ? "Disable" : "Enable"} />
          </button>
        </span>
      </div>
      {ext.description !== "" && <p className="text-sm text-muted">{ext.description}</p>}
      {ext.requiredEnv.length > 0 && (
        <p className={hint}>Requires {ext.requiredEnv.map((k) => (ext.missingEnv.includes(k) ? `${k} (missing)` : k)).join(", ")}</p>
      )}
      <Contributions ext={ext} />
      <ProblemList problems={ext.problems} />
      {open && <ConfigEditor ext={ext} />}
    </li>
  );
}

export function IntegrationsPage() {
  const { scope } = useScope();
  const query = useQuery({ queryKey: ["integrations", scope.repo], queryFn: () => api.integrations(scope.repo), refetchInterval: 15000 });
  const items = query.data?.items ?? [];
  return (
    <PageLayout>
      <PageTitle
        title="Integrations"
        blurb="Features built into arise: GitHub, code quests and Telegram. Enable, disable and configure them here. Anything else is a script: see docs/scripts.md."
      />
      {query.error && <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />}
      <Reveal loading={query.isPending} fallback={<Skeleton rows={3} />}>
      {query.data && items.length === 0 && <EmptyState title="No built-in integrations" />}
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {items.map((e) => (
          <Card key={e.id} ext={e} />
        ))}
      </ul>
      </Reveal>
    </PageLayout>
  );
}
