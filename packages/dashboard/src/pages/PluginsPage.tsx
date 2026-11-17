import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, problemsOf } from "../api";
import { Badge } from "../components/Badge";
import { EmptyState, ErrorState, Skeleton } from "../components/EmptyState";
import { PageTitle } from "../components/Page";
import { useToast } from "../components/Toast";
import { button, surface } from "../ui";

export function PluginsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const query = useQuery({ queryKey: ["plugins"], queryFn: api.plugins, refetchInterval: 10000 });
  const toggle = useMutation({
    mutationFn: (input: { name: string; enabled: boolean }) => api.setPlugin(input.name, input.enabled),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["plugins"] }),
    onError: (err) => toast.push("error", problemsOf(err).join("; ")),
  });
  return (
    <div>
      <PageTitle title="Plugins" />
      {query.error && <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />}
      {query.isPending && <Skeleton rows={2} />}
      {query.data?.length === 0 && <EmptyState title="No plugins installed" />}
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {(query.data ?? []).map((p) => (
          <li key={p.name} className={`${surface} flex flex-wrap items-center gap-3 p-4`}>
            <span className="min-w-0 font-mono text-lg font-medium wrap-anywhere">{p.name}</span>
            <Badge tone={p.enabled ? "ok" : "neutral"}>{p.enabled ? "enabled" : "disabled"}</Badge>
            {p.enabled && <Badge tone={p.running ? "ok" : "warn"}>{p.running ? "running" : "not running"}</Badge>}
            {p.missingEnv.map((env) => (
              <Badge key={env} tone="warn">
                missing {env}
              </Badge>
            ))}
            {p.error && <span className="min-w-0 text-sm wrap-anywhere text-bad">{p.error}</span>}
            <button
              type="button"
              className={`${button} ml-auto`}
              disabled={toggle.isPending}
              onClick={() => toggle.mutate({ name: p.name, enabled: !p.enabled })}
            >
              {p.enabled ? "Disable" : "Enable"}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
