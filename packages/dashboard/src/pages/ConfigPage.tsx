import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, problemsOf, type ConfigView } from "../api";
import { EditorLayout } from "../components/EditorLayout";
import { ErrorState, ProblemList, Skeleton } from "../components/EmptyState";
import { Reveal } from "../components/Reveal";
import { PageLayout, PageTitle } from "../components/Page";
import { useToast } from "../components/Toast";
import { useScope } from "../scope";
import { validateSavedFile, validateYamlDraft } from "../editor-validation";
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
    <EditorLayout
      heading="Config YAML"
      label="Config editor"
      className="flex min-w-0 flex-col gap-4"
      onSubmit={(event) => { event.preventDefault(); if (dirty && !save.isPending) save.mutate(); }}
      save={{ pending: save.isPending, disabled: !dirty, shortcuts: "Control+S Meta+S", saved: save.isSuccess && !dirty, failed: save.isError && problems.length > 0 }}
      validation={{
        inputs: [draft, saved, view.raw, view.path, view.exists, scope.scope, scope.repo],
        check: () => !dirty && view.exists && draft === view.raw ? validateSavedFile(view.path) : validateYamlDraft(draft, "document"),
      }}
    >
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
      <span className={hint} role="status">{dirty ? "Unsaved changes" : "No unsaved changes"}</span>
    </EditorLayout>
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
