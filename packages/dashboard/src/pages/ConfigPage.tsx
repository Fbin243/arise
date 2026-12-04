import { useContext, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { type QueryKey, useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { api, problemsOf, type ConfigView } from "../api";
import { type ConfigDraft, ConfigDraftContext } from "../config-draft";
import { CodeEditor } from "../components/CodeEditor";
import { EditorLayout } from "../components/EditorLayout";
import { ErrorState, ProblemList, Skeleton } from "../components/EmptyState";
import { Reveal } from "../components/Reveal";
import { PageLayout, PageTitle } from "../components/Page";
import { useToast } from "../components/Toast";
import { useScope } from "../scope";
import { validateSavedFile, validateYamlDraft } from "../editor-validation";
import { fieldLabel, hint, meta } from "../ui";
import { RefreshBoundary, useLiveQuery, useProtectDraft } from "../refresh-guard";

function useConfigDraft(raw: string) {
  const store = useContext(ConfigDraftContext);
  if (store === null) throw new Error("Config draft provider is missing");
  const retained = useSyncExternalStore(store.subscribe, store.snapshot);
  useLayoutEffect(() => {
    if (retained !== null && retained.value === raw) store.clear(retained);
  }, [retained, raw, store]);
  return { store, current: retained?.value === raw ? null : retained };
}

function Editor({ view, queryKey }: { view: ConfigView; queryKey: QueryKey }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { scope } = useScope();
  const { store, current } = useConfigDraft(view.raw);
  const draft = current?.value ?? view.raw;
  const dirty = current !== null;
  const [problems, setProblems] = useState<string[]>([]);
  const save = useMutation({
    mutationKey: queryKey,
    mutationFn: (submitted: ConfigDraft) => api.saveConfigYaml(scope, submitted.value),
    onSuccess: async (res, submitted) => {
      await qc.cancelQueries({ queryKey, exact: true });
      qc.setQueryData(queryKey, res.config);
      store.clear(submitted);
      setProblems(res.reloadProblems);
      toast.push("ok", `Saved ${res.path}`);
      void qc.invalidateQueries({ queryKey: ["config"], refetchType: "none" });
    },
    onError: (error) => setProblems(problemsOf(error)),
  });
  const saving = useIsMutating({ mutationKey: queryKey, exact: true }) > 0;
  const submit = () => {
    if (current !== null && qc.isMutating({ mutationKey: queryKey, exact: true }) === 0) save.mutate(current);
  };
  useProtectDraft(dirty, saving, () => { store.set(null); setProblems([]); });
  return (
    <EditorLayout
      heading="Config YAML"
      label="Config editor"
      className="flex min-w-0 flex-col gap-4"
      onSubmit={(event) => { event.preventDefault(); submit(); }}
      save={{ pending: saving, disabled: !dirty, shortcuts: "Control+S Meta+S", saved: save.isSuccess && !dirty, failed: save.isError && problems.length > 0 }}
      validation={{
        inputs: [draft, dirty, view.raw, view.path, view.exists, scope.scope, scope.repo],
        check: () => !dirty && view.exists && draft === view.raw ? validateSavedFile(view.path) : validateYamlDraft(draft, "document"),
      }}
    >
      <p className={`${meta} break-all`}>{view.path}{view.exists ? "" : " (not created yet)"}</p>
      <ProblemList problems={view.problems ?? []} />
      <label className="flex min-w-0 flex-col gap-2">
        <span className={fieldLabel}>Config YAML</span>
        <CodeEditor
          language="yaml"
          ariaLabel="Config YAML"
          minHeight="24rem"
          value={draft}
          disabled={saving}
          onChange={(next) => {
            const baseline = current?.baseline ?? view.raw;
            store.set(next === baseline || next === view.raw ? null : { baseline, value: next });
            setProblems([]);
          }}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
              event.preventDefault();
              submit();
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

function ScopedConfig() {
  const { scope } = useScope();
  const queryKey = ["config", "value", scope.scope, scope.repo];
  const config = useLiveQuery({ queryKey, queryFn: () => api.config(scope) });
  return (
    <PageLayout>
      <PageTitle title="Config" />
      {config.error && <ErrorState message={config.error.message} onRetry={() => void config.refetch()} />}
      <Reveal loading={config.isPending} fallback={<Skeleton rows={6} />}>
      {config.data && !config.isPlaceholderData && <Editor view={config.data} queryKey={queryKey} />}
      </Reveal>
    </PageLayout>
  );
}

export function ConfigPage() {
  const { scope } = useScope();
  return <RefreshBoundary key={`${scope.scope}:${scope.repo}`}><ScopedConfig /></RefreshBoundary>;
}
