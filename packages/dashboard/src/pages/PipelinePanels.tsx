import { useState } from "react";
import { ActionLabel } from "../components/Icon";
import { Dropdown } from "../components/Dropdown";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api, problemsOf } from "../api";
import type { EntryDetail } from "../api";
import { DagView } from "../components/DagView";
import { ErrorState, ProblemList, Skeleton } from "../components/EmptyState";
import { Reveal } from "../components/Reveal";
import { Panel } from "../components/TestPanels";
import { useToast } from "../components/Toast";
import { navigate } from "../router";
import { useScope } from "../scope";
import { findStep } from "../yaml-steps";
import { field, primaryButton } from "../ui";

export function PipelineGraph({ entry, onReveal }: { entry: EntryDetail; onReveal: (id: string) => void }) {
  const [selected, setSelected] = useState<string | null>(null);
  const raw = Object.entries(entry.files).find(([f]) => /\.ya?ml$/.test(f))?.[1] ?? "";
  const step = selected === null ? null : findStep(raw, selected);
  const { scope } = useScope();
  const query = useQuery({
    queryKey: ["registry", "test", "pipelines", entry.id, scope.repo, entry.path],
    queryFn: () => api.testPipeline(entry.id, scope.repo),
  });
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
            {query.data.ok ? "Valid pipeline" : "Pipeline has problems"}
          </div>
          <ProblemList problems={query.data.problems} />
          <DagView
            graph={query.data}
            selected={selected}
            onSelect={(id) => {
              setSelected(id);
              onReveal(id);
            }}
          />
          {selected !== null && (
            <div className="mt-3 flex flex-col gap-1.5">
              <div className="font-display text-2xs font-semibold tracking-[0.16em] text-muted uppercase">Step {selected}</div>
              {step === null ? (
                <p className="text-sm text-muted">No YAML block found for this step.</p>
              ) : (
                <pre className="max-h-72 overflow-auto bg-panel-2 p-3 font-mono text-xs whitespace-pre-wrap">{step.text}</pre>
              )}
            </div>
          )}
        </>
      )}
      </Reveal>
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
