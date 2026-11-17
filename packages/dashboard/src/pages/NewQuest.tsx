import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Repo } from "../api";
import { useScope } from "../scope";
import { bareField, field, primaryButton, reason } from "../ui";

function defaultRepo(selected: string | null, repos: Repo[] | undefined): string {
  if (selected === null) return "";
  return repos?.find((r) => r.id === selected || r.name === selected)?.name ?? "";
}

export function NewQuest() {
  const qc = useQueryClient();
  const repos = useQuery({ queryKey: ["repos"], queryFn: api.repos });
  const pipelines = useQuery({ queryKey: ["registry", "list", "pipelines", null], queryFn: () => api.registryList("pipelines", null) });
  const [prompt, setPrompt] = useState("");
  const { scope } = useScope();
  const [pick, setRepo] = useState("");
  const [pipeline, setPipeline] = useState("");
  const repo = pick === "" ? defaultRepo(scope.repo, repos.data) : pick;
  const [planMode, setPlanMode] = useState("auto");
  const start = useMutation({
    mutationFn: () =>
      api.start(repo === "" ? (repos.data?.[0]?.name ?? "") : repo, prompt, planMode, pipeline === "" ? undefined : pipeline),
    onSuccess: () => {
      setPrompt("");
      void qc.invalidateQueries();
    },
  });
  return (
    <form
      className="flex flex-wrap gap-2 rounded-panel border border-line bg-panel p-2 shadow-panel"
      onSubmit={(e) => {
        e.preventDefault();
        if (prompt.trim()) start.mutate();
      }}
    >
      <select className={field} value={repo} aria-label="Repository" onChange={(e) => setRepo(e.target.value)}>
        {repos.data?.map((r) => (
          <option key={r.id} value={r.name}>
            {r.name}
          </option>
        ))}
      </select>
      <select className={field} value={pipeline} onChange={(e) => setPipeline(e.target.value)} aria-label="Pipeline">
        <option value="">default pipeline</option>
        {(pipelines.data?.items ?? [])
          .filter((p) => p.enabled)
          .map((p) => (
            <option key={p.id} value={p.id}>
              {p.id}
            </option>
          ))}
      </select>
      <select className={field} value={planMode} aria-label="Plan mode" onChange={(e) => setPlanMode(e.target.value)}>
        <option value="auto">auto plan</option>
        <option value="grill">grill me</option>
        <option value="direct">direct</option>
      </select>
      <input
        className={`${bareField} min-w-55 flex-1 text-lg`}
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        placeholder="Describe a quest…"
        aria-label="Quest prompt"
      />
      <button type="submit" className={primaryButton} disabled={start.isPending}>
        Start
      </button>
      {start.error && <span className={reason}>{start.error.message}</span>}
    </form>
  );
}
