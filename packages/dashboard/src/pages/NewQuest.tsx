import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Repo } from "../api";
import { useScope } from "../scope";
import { field, primaryButton, reason, sysWindow } from "../ui";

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
      api.start(repo === "" ? (repos.data?.[0]?.name ?? "") : repo, prompt, {
        ...(pipeline === "" ? {} : { pipeline }),
        ...(planMode === "auto" ? {} : { facts: { "plan.mode": planMode } }),
      }),
    onSuccess: () => {
      setPrompt("");
      void qc.invalidateQueries();
    },
  });
  return (
    <form
      className={`${sysWindow} flex flex-col gap-3 p-4`}
      onSubmit={(e) => {
        e.preventDefault();
        if (prompt.trim()) start.mutate();
      }}
    >
      <input
        className={`${field} min-h-11 w-full text-lg`}
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        placeholder="Describe the quest the agents should clear"
        aria-label="Quest prompt"
        data-shortcut-target="quest-prompt"
      />
      <div className="flex flex-wrap items-center gap-2">
        <select className={`${field} max-w-full min-w-0`} value={repo} aria-label="Repository" onChange={(e) => setRepo(e.target.value)}>
          {repos.data?.map((r) => (
            <option key={r.id} value={r.name}>
              {r.name}
            </option>
          ))}
        </select>
        <select
          className={`${field} max-w-full min-w-0`}
          value={pipeline}
          onChange={(e) => setPipeline(e.target.value)}
          aria-label="Pipeline"
        >
          <option value="">default pipeline</option>
          {(pipelines.data?.items ?? [])
            .filter((p) => p.enabled)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.id}
              </option>
            ))}
        </select>
        <select
          className={`${field} max-w-full min-w-0`}
          value={planMode}
          aria-label="Plan mode"
          onChange={(e) => setPlanMode(e.target.value)}
        >
          <option value="auto">auto plan</option>
          <option value="grill">grill me</option>
          <option value="direct">direct</option>
        </select>
        <button type="submit" className={`${primaryButton} ml-auto max-sm:w-full`} disabled={start.isPending}>
          {start.isPending ? "Issuing…" : "Issue quest"}
        </button>
      </div>
      {start.error && <span className={reason}>{start.error.message}</span>}
    </form>
  );
}
