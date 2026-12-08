import { useQuery } from "@tanstack/react-query";
import { unwrap } from "@arise/client";
import { http } from "../../api";
import { Section } from "./controls";

export function JanitorSection() {
  const query = useQuery({
    queryKey: ["janitor"],
    queryFn: () => unwrap(http().api.janitor.$get()),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
  const last = query.data?.last;
  return (
    <Section title="Process janitor">
       <p className="text-sm text-text-muted">Process groups and registered filesystem resources. Sessions are not reconciled.</p>
      {query.isPending && <p role="status">Loading ownership status…</p>}
      {query.error && <p role="alert">Ownership status unavailable: {query.error.message}</p>}
      {query.data && (
        <div className="space-y-2 text-sm">
          <p role="status">{query.data.running ? "Reconciliation running" : "Reconciliation idle"}</p>
          {last ? (
            <>
              <p>
                Last applied: {new Date(last.completedAt).toLocaleString()} · {last.totalActions} records checked
              </p>
              {last.error && <p role="alert">{last.error}</p>}
              <p>{Object.entries(last.counts).map(([result, count]) => `${result}: ${count}`).join(" · ")}</p>
              <details>
                <summary>Action details (up to 100)</summary>
                {last.truncated && <p>Details truncated. Counts cover all checked records.</p>}
                <ul className="max-h-64 overflow-auto font-mono text-xs">
                  {last.actions.slice(0, 100).map((action) => (
                    <li key={action.id} data-janitor-action>
                      {action.pid} · {action.result} · {action.id}
                    </li>
                  ))}
                </ul>
              </details>
              {last.resources && (
                <details>
                  <summary>Filesystem resources · {last.resources.totalActions} records checked</summary>
                  {last.resources.error && <p role="alert">{last.resources.error}</p>}
                  <p>{Object.entries(last.resources.counts).map(([result, count]) => `${result}: ${count}`).join(" · ")}</p>
                  {last.resources.truncated && <p>Resource details truncated. Counts cover all checked records.</p>}
                  <ul className="max-h-64 overflow-auto font-mono text-xs">
                    {last.resources.actions.slice(0, 100).map((action) => (
                      <li key={action.id} data-janitor-resource>
                        {action.pid} · {action.result} · {action.id}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          ) : (
            <p>No applied sweep recorded since daemon startup.</p>
          )}
        </div>
      )}
    </Section>
  );
}
