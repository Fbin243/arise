import { useState } from "react";
import { ActionLabel } from "../components/Icon";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api, problemsOf } from "../api";
import type { RoutePreview } from "../api";
import { Badge } from "../components/Badge";
import { EmptyState, ErrorState, ProblemList, Skeleton } from "../components/EmptyState";
import { Reveal } from "../components/Reveal";
import { PageLayout, PageTitle } from "../components/Page";
import { Panel } from "../components/TestPanels";
import { routeRows, routeTestInput } from "../routes-text";
import { useScope } from "../scope";
import { button, field, fieldLabel, num, table, tableBox, td, th } from "../ui";

function RouteTable({ rows }: { rows: ReturnType<typeof routeRows> }) {
  return (
    <div className={tableBox}>
      <table className={table}>
        <thead>
          <tr>
            <th className={`${th} text-right`}>#</th>
            <th className={th}>Route</th>
            <th className={th}>When</th>
            <th className={th}>Goes to</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.position}>
              <td className={`${td} ${num} text-right`}>{row.position}</td>
              <td className={`${td} font-mono`}>{row.id}</td>
              <td className={`${td} wrap-anywhere`}>{row.condition}</td>
              <td className={`${td} font-mono wrap-anywhere`}>{row.terminal ? <Badge tone="warn">{row.target}</Badge> : row.target}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Resolution({ data }: { data: RoutePreview }) {
  if (!data.ok) {
    return (
      <div className="flex flex-col gap-2" aria-live="polite">
        <Badge tone="bad">rejected</Badge>
        <p className="text-md wrap-anywhere">{data.rejected}</p>
        {data.action === "reply" && <p className="text-sm text-muted">Would reply to {data.deliver.join(", ")}</p>}
        <ProblemList problems={data.problems} />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2" aria-live="polite">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="ok">routed</Badge>
        <Badge tone="info">{data.route.by}</Badge>
        <span className="font-mono text-md">{data.pipeline}</span>
      </div>
      <p className="text-sm text-muted">{data.reason}</p>
      {Object.keys(data.with).length > 0 && <pre className="font-mono text-xs wrap-anywhere">{JSON.stringify(data.with, null, 2)}</pre>}
      {data.router !== null && <p className="text-sm">Would ask the router to pick from: {data.router.pipelines.join(", ")}</p>}
      <ProblemList problems={data.problems} />
    </div>
  );
}

function TestRoute({ pipelines }: { pipelines: string[] }) {
  const { scope } = useScope();
  const [text, setText] = useState("");
  const [source, setSource] = useState("http");
  const [channel, setChannel] = useState("");
  const [pipeline, setPipeline] = useState("");
  const [labels, setLabels] = useState("");
  const run = useMutation({
    mutationFn: () => api.testRoute(routeTestInput({ text, source, channel, pipeline, labels, repo: scope.repo })),
  });
  return (
    <Panel title="Test route">
      <p className="text-sm text-muted">Shows where a request would go. It starts no quest and calls no model.</p>
      <label className="flex min-w-0 flex-col gap-1">
        <span className={fieldLabel}>Request text</span>
        <textarea className={`${field} min-h-16 w-full`} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex min-w-0 flex-col gap-1">
          <span className={fieldLabel}>Source</span>
          <input className={field} value={source} onChange={(e) => setSource(e.target.value)} />
        </label>
        <label className="flex min-w-0 flex-col gap-1">
          <span className={fieldLabel}>Channel</span>
          <input className={field} value={channel} onChange={(e) => setChannel(e.target.value)} />
        </label>
        <label className="flex min-w-0 flex-col gap-1">
          <span className={fieldLabel}>Pipeline (skips routing)</span>
          <select className={`${field} w-full`} value={pipeline} onChange={(e) => setPipeline(e.target.value)}>
            <option value="">none</option>
            {pipelines.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1">
          <span className={fieldLabel}>Labels (key=value, comma separated)</span>
          <input className={field} value={labels} onChange={(e) => setLabels(e.target.value)} />
        </label>
      </div>
      <div>
        <button type="button" className={button} disabled={run.isPending || text.trim() === ""} onClick={() => run.mutate()}>
          <ActionLabel icon="play" label="Test route" showLabel />
        </button>
      </div>
      {run.data && <Resolution data={run.data} />}
      {run.error && <ProblemList problems={problemsOf(run.error)} />}
    </Panel>
  );
}

export function RoutesPage() {
  const { scope } = useScope();
  const query = useQuery({ queryKey: ["routes", scope.repo], queryFn: () => api.routes(scope.repo), refetchInterval: 15000 });
  const rows = routeRows(query.data?.routes ?? []);
  const channels = query.data?.channels ?? [];
  return (
    <PageLayout>
      <PageTitle
        title="Routes"
        blurb="Every request is matched against these routes in order; the first match picks the pipeline. A named pipeline or a channel pipeline wins over this list. With no match, the request is rejected."
      />
      {query.error && <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />}
      <Reveal loading={query.isPending} fallback={<Skeleton rows={3} />}>
      {query.data && rows.length === 0 && (
        <EmptyState title="No routes" hint="Add a routes list to config.yaml, or every request without a named pipeline is rejected." />
      )}
      {rows.length > 0 && <RouteTable rows={rows} />}
      {channels.length > 0 && (
        <Panel title="Channel pipelines">
          <ul className="m-0 flex list-none flex-col gap-1 p-0 font-mono text-md">
            {channels.map((c) => (
              <li key={c.id}>
                {c.id} → {c.pipeline}
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <TestRoute pipelines={query.data?.pipelines ?? []} />
      </Reveal>
    </PageLayout>
  );
}
