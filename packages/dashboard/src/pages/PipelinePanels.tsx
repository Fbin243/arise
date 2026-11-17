import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api, problemsOf } from "../api";
import type { EntryDetail, PipelineTest } from "../apiTypes";
import { DagView } from "../components/DagView";
import { ErrorState, ProblemList, Skeleton } from "../components/EmptyState";
import { Panel } from "../components/TestPanels";
import { useToast } from "../components/Toast";
import { navigate } from "../router";
import { useScope } from "../scope";
import { field, primaryButton } from "../ui";

export function PipelineGraph({ entry }: { entry: EntryDetail }) {
  const { scope } = useScope();
  const query = useQuery({
    queryKey: ["registry", "test", "pipelines", entry.id, scope.repo, entry.path],
    queryFn: () => api.registryTest<PipelineTest>("pipelines", entry.id, scope.repo),
  });
  return (
    <Panel title="Graph">
      {query.isPending && <Skeleton rows={2} />}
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
          <DagView graph={query.data} />
        </>
      )}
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
        <select className={field} value={target} onChange={(e) => setRepo(e.target.value)} aria-label="Repository">
          {(repos.data ?? []).map((r) => (
            <option key={r.id} value={r.name}>
              {r.name}
            </option>
          ))}
        </select>
        <input
          className={`${field} min-w-60 flex-1`}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Prompt for this run"
          aria-label="Prompt"
        />
        <button type="submit" className={primaryButton} disabled={run.isPending || !entry.enabled}>
          Run
        </button>
      </form>
      {!entry.enabled && <p className="text-xs text-warn">This pipeline is disabled.</p>}
      {run.error && <ProblemList problems={problemsOf(run.error)} />}
    </Panel>
  );
}
