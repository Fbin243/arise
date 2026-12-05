import { useContext, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { type QueryKey, useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { api, ConfigConflict, problemsOf, type ConfigView } from "../api";
import { type ConfigDraft, ConfigDraftContext } from "../config-draft";
import { CodeEditor } from "../components/CodeEditor";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EditorLayout } from "../components/EditorLayout";
import { ErrorState, ProblemList, Skeleton } from "../components/EmptyState";
import { Reveal } from "../components/Reveal";
import { PageLayout, PageTitle } from "../components/Page";
import { useToast } from "../components/Toast";
import { useScope } from "../scope";
import { validateSavedFile, validateYamlDraft } from "../editor-validation";
import { button, fieldLabel, hint, meta } from "../ui";
import { RefreshBoundary, useLiveQuery, useProtectDraft } from "../refresh-guard";

function useConfigDraft(raw: string) {
  const store = useContext(ConfigDraftContext);
  if (store === null) throw new Error("Config draft provider is missing");
  const retained = useSyncExternalStore(store.subscribe, store.snapshot);
  const acknowledged = retained?.conflictRevision === undefined && retained?.value === raw;
  useLayoutEffect(() => {
    if (acknowledged && retained !== null) store.clear(retained);
  }, [acknowledged, retained, store]);
  return { store, current: acknowledged ? null : retained };
}

function useConfigEditor(view: ConfigView, queryKey: QueryKey) {
  const qc = useQueryClient();
  const toast = useToast();
  const { scope } = useScope();
  const { store, current } = useConfigDraft(view.raw);
  const dirty = current !== null;
  const conflict = current?.conflictRevision;
  const [problems, setProblems] = useState<string[]>([]);
  const save = useMutation({
    mutationKey: queryKey,
    mutationFn: ({ draft, revision }: { draft: ConfigDraft; revision: string }) => api.saveConfigYaml(scope, draft.value, revision),
    onSuccess: async (res, { draft }) => {
      await qc.cancelQueries({ queryKey, exact: true });
      qc.setQueryData(queryKey, res.config);
      store.clear(draft);
      setProblems(res.reloadProblems);
      toast.push("ok", `Saved ${res.path}`);
      void qc.invalidateQueries({ queryKey: ["config"], refetchType: "none" });
    },
    onError: (error, { draft }) => {
      if (error instanceof ConfigConflict) {
        store.conflict(draft, error.currentRevision);
        setProblems([]);
      } else setProblems(problemsOf(error));
    },
  });
  const saving = useIsMutating({ mutationKey: queryKey, exact: true }) > 0;
  const submit = (revision: string | undefined) => {
    if (current !== null && revision !== undefined && qc.isMutating({ mutationKey: queryKey, exact: true }) === 0) {
      save.mutate({ draft: current, revision });
    }
  };
  const edit = (value: string) => {
    const original = current ?? { baseline: view.raw, revision: view.revision };
    store.set(value === original.baseline || (conflict === undefined && value === view.raw) ? null : { ...original, value });
    setProblems([]);
  };
  useProtectDraft(dirty, saving, () => { store.set(null); setProblems([]); }, conflict !== undefined);
  return { scope, current, dirty, conflict, problems, save, saving, submit, edit };
}

function ConfigConflictActions({ revision, replace, saving }: { revision: string; replace: (revision: string) => void; saving: boolean }) {
  const [confirmation, setConfirmation] = useState<string | null>(null);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <p key={revision} role="alert" className="text-bad">Config YAML changed on disk. Your draft is still intact.</p>
        <button type="button" className={button} disabled={saving} onClick={() => setConfirmation(revision)}>Replace newer file</button>
      </div>
      {confirmation !== null && <ConfirmDialog title="Replace newer file?" confirmLabel="Replace newer file" danger disabled={saving}
        onCancel={() => setConfirmation(null)} onConfirm={() => {
          setConfirmation(null);
          replace(confirmation);
        }}>
        <p>Replace the version that caused this conflict with your draft?</p>
      </ConfirmDialog>}
    </>
  );
}

function Editor({ view, queryKey }: { view: ConfigView; queryKey: QueryKey }) {
  const { scope, current, dirty, conflict, problems, save, saving, submit, edit } = useConfigEditor(view, queryKey);
  const draft = current?.value ?? view.raw;
  const saveDraft = () => submit(current?.revision);
  return (
    <>
      {conflict !== undefined && <ConfigConflictActions revision={conflict} replace={submit} saving={saving} />}
      <EditorLayout
        heading="Config YAML"
        label="Config editor"
        className="flex min-w-0 flex-col gap-4"
        onSubmit={(event) => { event.preventDefault(); saveDraft(); }}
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
            onChange={edit}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
                event.preventDefault();
                saveDraft();
              }
            }}
          />
        </label>
        <p className={hint}>Edits this file only. Inherited defaults are not included. YAML and config validation run before saving.</p>
        <ProblemList problems={problems} />
        <span className={hint} role="status">{dirty ? "Unsaved changes" : "No unsaved changes"}</span>
      </EditorLayout>
    </>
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
