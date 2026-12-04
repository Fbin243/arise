import { useMemo, useState } from "react";
import { ActionLabel } from "../components/Icon";
import { Dropdown } from "../components/Dropdown";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { repositoryOptions } from "../repository-options";
import { useScope } from "../scope";
import { field, primaryButton, reason, sysWindow } from "../ui";

interface QuestSubmission {
  draft: { text: string };
  repo: string;
  pipeline: string;
  planMode: string;
}

export function NewQuest() {
  const qc = useQueryClient();
  const repos = useQuery({ queryKey: ["repos"], queryFn: api.repos });
  const repoOptions = useMemo(() => repositoryOptions("pipeline-defined", repos.data), [repos.data]);
  const pipelines = useQuery({ queryKey: ["registry", "list", "pipelines", null], queryFn: () => api.registryList("pipelines", null) });
  const [draft, setDraft] = useState({ text: "" });
  const { scope } = useScope();
  const [pick, setRepo] = useState<string | null>(null);
  const [pipeline, setPipeline] = useState("");
  const repo = pick ?? scope.repo ?? "";
  const [planMode, setPlanMode] = useState("auto");
  const start = useMutation({
    mutationFn: ({ draft, repo, pipeline, planMode }: QuestSubmission) =>
      api.start(repo === "" ? undefined : repo, draft.text, {
        ...(pipeline === "" ? {} : { pipeline }),
        ...(planMode === "auto" ? {} : { facts: { "plan.mode": planMode } }),
      }),
    onSuccess: (_, submitted) => {
      setDraft((current) => current === submitted.draft ? { text: "" } : current);
      void qc.invalidateQueries();
    },
  });
  return (
    <form
      className={`${sysWindow} flex flex-col gap-3 p-4`}
      onSubmit={(e) => {
        e.preventDefault();
        if (draft.text.trim()) start.mutate({ draft, repo, pipeline, planMode });
      }}
    >
      <input
        className={`${field} min-h-11 w-full text-lg`}
        value={draft.text}
        onChange={(e) => setDraft({ text: e.target.value })}
        placeholder="Describe the work; routes pick the pipeline unless one is chosen"
        aria-label="Quest prompt"
        data-shortcut-target="quest-prompt"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Dropdown
          label="Repository"
          value={repo}
          options={repoOptions}
          onChange={setRepo}
        />
        <Dropdown
          label="Pipeline"
          value={pipeline}
          options={[
            { value: "", label: "by routes" },
            ...(pipelines.data?.items ?? []).filter((p) => p.enabled).map((p) => ({ value: p.id, label: p.id })),
          ]}
          onChange={setPipeline}
        />
        <Dropdown
          label="Plan mode"
          value={planMode}
          options={[
            { value: "auto", label: "auto plan" },
            { value: "grill", label: "grill me" },
            { value: "direct", label: "direct" },
          ]}
          onChange={setPlanMode}
        />
        <button type="submit" className={`${primaryButton} ml-auto max-sm:w-full`} disabled={start.isPending}>
          <ActionLabel icon={start.isPending ? "loader" : "plus"} label={start.isPending ? "Issuing…" : "Issue quest"} showLabel />
        </button>
      </div>
      {start.error && <span className={reason}>{start.error.message}</span>}
    </form>
  );
}
