import { useQuery } from "@tanstack/react-query";
import { unwrap } from "@arise/client";
import { http } from "../../api";
import { Section } from "./controls";
import { useRef, useState } from "react";
import { IconButton } from "../IconButton";
import { useDismissLayer } from "../../use-dismiss-layer";
import { LoadingIndicator } from "../EmptyState";

function useJanitor() {
  return useQuery({
    queryKey: ["janitor"],
    queryFn: () => unwrap(http().api.janitor.$get()),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
}

function JanitorReport({ query }: { query: ReturnType<typeof useJanitor> }) {
  const last = query.data?.last;
  return (
    <Section title="Process janitor">
       <p className="text-sm text-text-muted">Process groups and registered filesystem resources. Sessions are not reconciled.</p>
      {query.isPending && <LoadingIndicator label="Loading ownership status…" />}
      {query.error && <p role="alert">Ownership status unavailable: {query.error.message}</p>}
      {query.data && (
        <div className="space-y-2 text-sm">
          {query.data.running ? <LoadingIndicator label="Reconciliation running" /> : <p role="status">Reconciliation idle</p>}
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

export function JanitorStatus() {
  const query = useJanitor();
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLDivElement>(null);
  useDismissLayer(open, panel, () => setOpen(false), { trigger });
  const state = janitorState(query);
  const color = query.error ? "text-bad" : "";
  return <div ref={trigger} className="relative">
    <IconButton icon="wrench" label={`Process janitor: ${state}`} aria-expanded={open} onClick={() => setOpen(!open)}
      busy={query.isPending || query.data?.running === true} className={color} />
    {open && <div ref={panel} aria-label="Process janitor details" className="absolute right-0 top-full z-40 mt-2 max-h-[70dvh] w-[min(36rem,calc(100vw-2rem))] overflow-auto border border-line bg-bg-2 p-3 text-fg">
      <div className="mb-2 flex justify-end"><IconButton icon="close" label="Close process janitor" onClick={() => setOpen(false)} /></div>
      <JanitorReport query={query} />
    </div>}
  </div>;
}

function janitorState(query: ReturnType<typeof useJanitor>): string {
  if (query.error) return "unavailable";
  if (query.isPending) return "loading";
  return query.data?.running ? "running" : "idle";
}
