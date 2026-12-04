import { useCallback, useMemo, useRef, useState } from "react";
import { ActionLabel } from "../components/Icon";
import { Dropdown } from "../components/Dropdown";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api, problemsOf } from "../api";
import type { EntryDetail } from "../api";
import { CodeEditor } from "../components/CodeEditor";
import { DagView } from "../components/DagView";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ErrorState, ProblemList, Skeleton } from "../components/EmptyState";
import type { EditorContext } from "../components/RegistryEditor";
import { Reveal } from "../components/Reveal";
import { Panel } from "../components/TestPanels";
import { useToast } from "../components/Toast";
import { navigate } from "../router";
import { pipelineGraphQuery } from "../registry-validation";
import { useScope } from "../scope";
import { button, field, fieldLabel, primaryButton } from "../ui";
import type { StepSource, updateStep } from "../yaml-steps";

type StepAction = { kind: "edit" | "delete"; step: StepSource; update: typeof updateStep };

function StepEditor({ step, apply, close }: {
  step: StepSource; apply: (replacement: string) => string | null; close: () => void;
}) {
  const area = useRef<HTMLElement>(null);
  const [text, setText] = useState(step.text);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <ConfirmDialog title={`Edit step ${step.id}`} confirmLabel="Apply" initialFocus={area} onCancel={close} onConfirm={() => setProblem(apply(text))}>
      <label className="flex min-w-0 flex-col gap-1.5">
        <span className={fieldLabel}>Step YAML</span>
        <CodeEditor focusRef={area} language="yaml" ariaLabel="Step YAML" minHeight="12rem"
          value={text} onChange={(next) => { setText(next); setProblem(null); }} />
      </label>
      {problem !== null && <div role="alert"><ProblemList problems={[problem]} /></div>}
    </ConfirmDialog>
  );
}

function DeleteStep({ step, apply, close }: {
  step: StepSource; apply: () => string | null; close: () => void;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <ConfirmDialog title={`Delete step ${step.id}?`} confirmLabel="Delete step" danger onCancel={close} onConfirm={() => setProblem(apply())}>
      <p className="text-md text-muted">Removes this step from the draft without updating dependencies. Use Save to persist the change.</p>
      {problem !== null && <div role="alert"><ProblemList problems={[problem]} /></div>}
    </ConfirmDialog>
  );
}

function useStepActions(yaml: EditorContext) {
  const [selected, setSelected] = useState<string | null>(null);
  const [action, setAction] = useState<StepAction | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const request = useRef(0);
  const select = useCallback((id: string) => {
    request.current += 1;
    setSelected(id);
    setProblem(null);
  }, []);
  const open = useCallback(async (kind: StepAction["kind"], id: string) => {
    const current = ++request.current;
    try {
      const { readStep, updateStep } = await import("../yaml-steps");
      if (request.current !== current) return;
      const found = readStep(yaml.readYaml(), id);
      if ("problem" in found) {
        setProblem(found.problem);
        return;
      }
      setProblem(null);
      setAction({ kind, step: found.value, update: updateStep });
    } catch (error) {
      if (request.current === current) setProblem(problemsOf(error).join("; "));
    }
  }, [yaml]);
  const edit = useCallback((id: string) => void open("edit", id), [open]);
  const remove = useCallback((id: string) => void open("delete", id), [open]);
  const close = () => setAction(null);
  const apply = (current: StepAction, replacement: string | null) => {
    const next = current.update(yaml.readYaml(), current.step, replacement);
    if ("problem" in next) return next.problem;
    yaml.updateYaml(next.value);
    if (replacement === null) setSelected(null);
    close();
    return null;
  };
  const toolbarAction = useMemo(() => (
    <button type="button" className={button} onClick={yaml.focusYaml}>
      <ActionLabel icon="edit" label="Edit pipeline YAML" />
    </button>
  ), [yaml]);
  return { selected, action, problem, select, edit, remove, close, apply, toolbarAction };
}

export function PipelineGraph({ entry, yaml }: { entry: EntryDetail; yaml: EditorContext }) {
  const { selected, action, problem, select, edit, remove, close, apply, toolbarAction } = useStepActions(yaml);
  const { scope } = useScope();
  const query = useQuery(pipelineGraphQuery(entry, scope.repo));
  return (
    <Panel title="Graph">
      <Reveal loading={query.isPending} fallback={<Skeleton rows={2} />}>
      {query.error && <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />}
      {query.data && (
        <>
          <div
            className={`flex items-center gap-2 font-display text-2xs font-semibold tracking-[0.16em] uppercase ${query.data.ok ? "text-ok" : "text-bad"}`}
          >
            <span aria-hidden="true" className={`size-1.5 ${query.data.ok ? "bg-ok" : "bg-bad"}`} />
            {query.data.ok ? "Saved entry: Valid pipeline" : "Saved entry: Pipeline has problems"}
          </div>
          <ProblemList problems={query.data.problems} />
          <DagView graph={query.data} selected={selected} onSelect={select} onEdit={edit} onDelete={remove} toolbarAction={toolbarAction} />
          {problem !== null && <div role="alert"><ProblemList problems={[problem]} /></div>}
        </>
      )}
      </Reveal>
      {action?.kind === "edit" && <StepEditor step={action.step} apply={(text) => apply(action, text)} close={close} />}
      {action?.kind === "delete" && <DeleteStep step={action.step} apply={() => apply(action, null)} close={close} />}
    </Panel>
  );
}

export function RunPipeline({ entry }: { entry: EntryDetail }) {
  const { scope } = useScope();
  const toast = useToast();
  const repos = useQuery({ queryKey: ["repos"], queryFn: api.repos });
  const [repo, setRepo] = useState(scope.repo ?? "");
  const [prompt, setPrompt] = useState("");
  const target = repo === "" ? (repos.data?.[0]?.name ?? "") : repo;
  const run = useMutation({
    mutationFn: () => api.runPipeline(entry.id, target, prompt),
    onSuccess: () => {
      setPrompt("");
      toast.push("ok", `Started ${entry.id} on ${target}`);
      navigate("quests");
    },
  });
  return (
    <Panel title="Run now">
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (prompt.trim() !== "" && target !== "") run.mutate();
        }}
      >
        <Dropdown
          label="Repository"
          value={target}
          options={(repos.data ?? []).map((r) => ({ value: r.name, label: r.name }))}
          onChange={setRepo}
        />
        <input
          className={`${field} min-w-0 flex-[1_1_15rem]`}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Prompt for this run"
          aria-label="Prompt"
        />
        <button type="submit" className={primaryButton} disabled={run.isPending || !entry.enabled}>
          <ActionLabel icon="play" label="Run" showLabel />
        </button>
      </form>
      {!entry.enabled && <p className="text-xs text-warn">This pipeline is disabled.</p>}
      {run.error && <ProblemList problems={problemsOf(run.error)} />}
    </Panel>
  );
}
