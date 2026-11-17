import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, problemsOf } from "../api";
import { ErrorState, ProblemList, Skeleton } from "../components/EmptyState";
import { FieldInput } from "../components/FieldInput";
import { PageTitle } from "../components/Page";
import { useToast } from "../components/Toast";
import { scopeLabel } from "../components/RegistryEditor";
import { getPath, setPath, unsetPath, type Json } from "../json";
import { groupFields, schemaFields } from "../schemaForm";
import { useScope } from "../scope";
import { primaryButton } from "../ui";
import type { ConfigView } from "../apiTypes";
import type { FieldSpec } from "../fields";

function Form({ view, fields }: { view: ConfigView; fields: FieldSpec[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { scope } = useScope();
  const [draft, setDraft] = useState<Json>(view.value);
  const [problems, setProblems] = useState<string[]>([]);
  const save = useMutation({
    mutationFn: () => api.saveConfig(scope, draft),
    onSuccess: (res) => {
      setProblems(res.reloadProblems);
      toast.push("ok", `Saved ${res.path}`);
      void qc.invalidateQueries({ queryKey: ["config"] });
    },
    onError: (err) => setProblems(problemsOf(err)),
  });
  const change = (key: string, value: unknown) => setDraft((cur) => (value === undefined ? unsetPath(cur, key) : setPath(cur, key, value)));
  const withDefaults = fields.map((f) => {
    const effective = getPath(view.effective, f.key);
    return f.placeholder === undefined && effective !== undefined && typeof effective !== "object"
      ? { ...f, placeholder: String(effective) }
      : f;
  });
  return (
    <div className="flex flex-col gap-6">
      <p className="font-mono text-xs break-all text-dim">
        {view.path} {view.exists ? "" : "(not created yet)"}
      </p>
      {groupFields(withDefaults).map(([group, list]) => (
        <section key={group} className="rounded-panel border border-line bg-panel p-5">
          <h2 className="mb-4 text-xs font-semibold tracking-[0.08em] text-muted uppercase">{group}</h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {list.map((f) => (
              <FieldInput key={f.key} spec={f} value={getPath(draft, f.key)} onChange={(v) => change(f.key, v)} />
            ))}
          </div>
        </section>
      ))}
      <ProblemList problems={problems} />
      <div>
        <button type="button" className={primaryButton} disabled={save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? "Saving…" : "Save config"}
        </button>
      </div>
    </div>
  );
}

export function ConfigPage() {
  const { scope } = useScope();
  const schema = useQuery({ queryKey: ["config", "schema"], queryFn: api.configSchema, staleTime: Number.POSITIVE_INFINITY });
  const config = useQuery({ queryKey: ["config", "value", scope.scope, scope.repo], queryFn: () => api.config(scope) });
  const error = schema.error ?? config.error;
  const fields = schema.data === undefined ? [] : schemaFields(schema.data);
  return (
    <div>
      <PageTitle title="Config" blurb={`Generated from the daemon's config schema. Saves to ${scopeLabel(scope, null)}.`} />
      {error && <ErrorState message={error.message} onRetry={() => void config.refetch()} />}
      {!error && (!schema.data || !config.data) && <Skeleton rows={6} />}
      {schema.data !== undefined && config.data && <Form key={`${config.data.path}:${scope.scope}`} view={config.data} fields={fields} />}
    </div>
  );
}
