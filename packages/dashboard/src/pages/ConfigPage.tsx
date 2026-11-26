import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, problemsOf, type ConfigView } from "../api";
import { ActionButton } from "../components/ActionButton";
import { ErrorState, ProblemList, Skeleton } from "../components/EmptyState";
import { Reveal } from "../components/Reveal";
import { PageLayout, PageTitle } from "../components/Page";
import { useToast } from "../components/Toast";
import { useScope } from "../scope";
import { field, fieldLabel, hint, meta } from "../ui";

function Editor({ view }: { view: ConfigView }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { scope } = useScope();
  const [draft, setDraft] = useState(view.raw);
  const [saved, setSaved] = useState(view.raw);
  const [problems, setProblems] = useState<string[]>([]);
  const dirty = draft !== saved;
  const save = useMutation({
    mutationFn: () => api.saveConfigYaml(scope, draft),
    onSuccess: (res) => {
      setSaved(res.config.raw);
      setDraft(res.config.raw);
      setProblems(res.reloadProblems);
      toast.push("ok", `Saved ${res.path}`);
      void qc.invalidateQueries({ queryKey: ["config"] });
    },
    onError: (error) => setProblems(problemsOf(error)),
  });
  return (
    <form className="flex min-w-0 flex-col gap-4" onSubmit={(event) => { event.preventDefault(); if (dirty && !save.isPending) save.mutate(); }}>
      <p className={`${meta} break-all`}>{view.path}{view.exists ? "" : " (not created yet)"}</p>
      <label className="flex min-w-0 flex-col gap-2">
        <span className={fieldLabel}>Config YAML</span>
        <textarea
          className={`${field} min-h-96 w-full resize-y font-mono text-sm leading-relaxed`}
          rows={24}
          wrap="off"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          value={draft}
          disabled={save.isPending}
          onChange={(event) => { setDraft(event.target.value); setProblems([]); }}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
              event.preventDefault();
              if (dirty && !save.isPending) save.mutate();
            }
          }}
        />
      </label>
      <p className={hint}>Edits this file only. Inherited defaults are not included. YAML and config validation run before saving.</p>
      <ProblemList problems={problems} />
      <div className="flex items-center gap-3">
        <ActionButton type="submit" icon={save.isPending ? "loader" : "save"} label={save.isPending ? "Saving…" : "Save config"} aria-keyshortcuts="Control+S Meta+S" disabled={!dirty || save.isPending} />
        <span className={hint} role="status">{dirty ? "Unsaved changes" : "No unsaved changes"}</span>
      </div>
    </form>
  );
}

export function ConfigPage() {
  const { scope } = useScope();
  const config = useQuery({ queryKey: ["config", "value", scope.scope, scope.repo], queryFn: () => api.config(scope) });
  return (
    <PageLayout>
      <PageTitle title="Config" />
      {config.error && <ErrorState message={config.error.message} onRetry={() => void config.refetch()} />}
      <Reveal loading={config.isPending} fallback={<Skeleton rows={6} />}>
      {config.data && <Editor key={`${config.data.path}:${scope.scope}`} view={config.data} />}
      </Reveal>
    </PageLayout>
  );
}
