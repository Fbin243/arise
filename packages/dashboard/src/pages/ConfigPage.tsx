import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, problemsOf } from "../api";
import { ErrorState, ProblemList, Skeleton } from "../components/EmptyState";
import { FieldInput } from "../components/FieldInput";
import { PageTitle } from "../components/Page";
import { useToast } from "../components/Toast";
import { getPath, setPath, unsetPath, type Json } from "../json";
import { groupFields, schemaFields } from "../schema-form";
import { useScope } from "../scope";
import { label, meta, primaryButton, surface } from "../ui";
import type { ConfigView } from "../api-types";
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
    <div className="flex flex-col gap-5">
      <p className={`${meta} break-all`}>
        {view.path}
        {view.exists ? "" : " (not created yet)"}
      </p>
      {groupFields(withDefaults).map(([group, list]) => (
        <section key={group} className={`${surface} p-5`}>
          <h2 className={`${label} -mx-5 -mt-5 mb-5 flex items-center gap-2 border-b border-line px-5 py-2.5`}>
            <span aria-hidden="true" className="size-1.5 bg-accent" />
            {group}
          </h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {list.map((f) => (
              <FieldInput key={f.key} spec={f} value={getPath(draft, f.key)} onChange={(v) => change(f.key, v)} />
            ))}
          </div>
        </section>
      ))}
      <ProblemList problems={problems} />
      <div className="border-t border-line pt-4">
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
      <PageTitle title="Config" />
      {error && <ErrorState message={error.message} onRetry={() => void config.refetch()} />}
      {!error && (!schema.data || !config.data) && <Skeleton rows={6} />}
      {schema.data !== undefined && config.data && <Form key={`${config.data.path}:${scope.scope}`} view={config.data} fields={fields} />}
    </div>
  );
}
