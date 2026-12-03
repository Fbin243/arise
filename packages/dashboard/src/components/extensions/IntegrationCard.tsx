import { useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { api, problemsOf } from "../../api";
import type { ModuleView, PackView } from "../../api";
import { anchorOf } from "../../extensions-model";
import { draftResult } from "../../editor-validation";
import { useJsonDraft } from "../../json-draft";
import { useProtectDraft } from "../../refresh-guard";
import { parseJson } from "../../json";
import { useFindReveal } from "../../page-find-state";
import { navigate } from "../../router";
import { useScope } from "../../scope";
import { button, field, ghostButton, hint, surface } from "../../ui";
import { Badge } from "../Badge";
import { ProblemList, WarningList } from "../EmptyState";
import { ActionLabel } from "../Icon";
import { EditorLayout } from "../EditorLayout";
import { useToast } from "../Toast";
import { PackConfigEditor } from "./PackConfig";
import { Provides, statusTone } from "./PackCard";
import { useRefreshExtensions } from "./refresh";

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

function parseIntegrationConfig(text: string) {
  const parsed = parseJson(text);
  if (!parsed.ok) throw new Error("config is not valid JSON");
  return parsed.value;
}

function IntegrationConfig({ ext }: { ext: ModuleView }) {
  const { scope } = useScope();
  const refresh = useRefreshExtensions();
  const toast = useToast();
  const { text, setText, changed, dirty, discard, acknowledge } = useJsonDraft(ext.rawConfig);
  const save = useMutation({
    mutationFn: (raw: string) => api.saveIntegrationConfig(ext.id, scope, parseIntegrationConfig(raw)),
    onSuccess: (_res, submitted) => {
      acknowledge(submitted);
      toast.push("ok", `Saved ${ext.id} config`);
      refresh();
    },
  });
  useProtectDraft(dirty, save.isPending, discard);
  return (
    <EditorLayout
      heading="Integration config"
      label={`${ext.id} integration config editor`}
      className="flex min-w-0 flex-col gap-2"
      save={{ onClick: () => save.mutate(text), pending: save.isPending, saved: save.isSuccess && text === save.variables, failed: save.isError }}
      validation={{
        inputs: [ext.id, text, scope.scope, scope.repo],
        check: () => {
          parseIntegrationConfig(text);
          return draftResult([], "JSON syntax checked; server rules were not checked.");
        },
      }}
    >
      <textarea
        disabled={save.isPending}
        className={`${field} min-h-32 w-full font-mono`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label={`${ext.id} config`}
      />
      {save.error && <ProblemList problems={problemsOf(save.error)} />}
      {changed && <p className={hint}>Configuration changed on the server. Your draft is preserved.</p>}
    </EditorLayout>
  );
}

function BundledPack({ pack, view }: { pack: PackView; view: ModuleView }) {
  const [open, setOpen] = useState(false);
  const configText = useMemo(() => JSON.stringify(pack.config, null, 2), [pack.config]);
  useFindReveal(configText, () => setOpen(true), !open);
  return (
    <div className="flex flex-col gap-1 border-l-2 border-line pl-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-dim">bundled pack</span>
        <span className="font-mono">
          {pack.id}@{pack.version}
        </span>
        <Badge tone={statusTone[pack.status] ?? "neutral"}>{pack.status}</Badge>
        <span className={hint}>{view.enabledBy === "module" ? "enabled by integration" : "enabled by pack setting"}</span>
        <button type="button" className={`${ghostButton} ml-auto`} aria-expanded={open} onClick={() => setOpen(!open)}>
          <ActionLabel icon="settings" label="Pack config" />
        </button>
      </div>
      <Provides pack={pack} />
      <WarningList warnings={pack.warnings} />
      {open && <PackConfigEditor pack={pack} />}
    </div>
  );
}

export function IntegrationCard({ ext, bundled }: { ext: ModuleView; bundled: PackView | undefined }) {
  const { scope } = useScope();
  const refresh = useRefreshExtensions();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const configText = useMemo(() => JSON.stringify(ext.rawConfig, null, 2), [ext.rawConfig]);
  useFindReveal(configText, () => setOpen(true), !open);
  const set = useMutation({
    mutationFn: (enabled: boolean) => api.setIntegrationEnabled(ext.id, scope, enabled),
    onSuccess: refresh,
    onError: (err) => toast.push("error", problemsOf(err).join("; ")),
  });
  useProtectDraft(false, set.isPending, () => setOpen(false));
  return (
    <li id={anchorOf(ext.id)} className={`${surface} flex flex-col gap-2 p-4`}>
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
          <button type="button" className={button} disabled={set.isPending} onClick={() => set.mutate(!ext.enabled)}>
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
      {ext.conflicts.length > 0 && (
        <div className="flex flex-col gap-2" role="alert">
          <WarningList warnings={ext.conflicts} />
          <div>
            <button type="button" className={ghostButton} disabled={set.isPending} onClick={() => set.mutate(ext.enabled)}>
              <ActionLabel icon="refresh" label="Fix: remove pack override" showLabel />
            </button>
          </div>
        </div>
      )}
      {bundled !== undefined && <BundledPack pack={bundled} view={ext} />}
      {ext.dependents.length > 0 && (
        <p className={hint}>
          Used by{" "}
          {ext.dependents.map((id) => (
            <button key={id} type="button" className="font-mono underline" onClick={() => navigate("extensions", id)}>
              {id}
            </button>
          ))}
        </p>
      )}
      {open && <IntegrationConfig ext={ext} />}
    </li>
  );
}
