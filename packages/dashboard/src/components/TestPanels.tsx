import { useState, type ReactNode } from "react";
import { ActionLabel } from "./Icon";
import { useMutation } from "@tanstack/react-query";
import { api, problemsOf } from "../api";
import type { AgentTest, EntryDetail } from "../api";
import { asStrings } from "../json";
import { useScope } from "../scope";
import { formatSchedule } from "../time";
import { button, field, label, terminal } from "../ui";
import { Badge, RankBadge } from "./Badge";
import { ProblemList } from "./EmptyState";

export function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-3 border border-line bg-bg-2 p-4 max-sm:p-3">
      <h3 className={`${label} flex items-center gap-2`}>
        <span aria-hidden="true" className="size-1.5 bg-accent" />
        {title}
      </h3>
      {children}
    </section>
  );
}

function Out({ children }: { children: ReactNode }) {
  return <pre className={`${terminal} max-h-72 whitespace-pre-wrap wrap-anywhere text-code`}>{children}</pre>;
}

function Verdict({ ok, label: text }: { ok: boolean; label: string }) {
  return <Badge tone={ok ? "ok" : "bad"}>{text}</Badge>;
}

export function SkillTestPanel({ entry }: { entry: EntryDetail }) {
  const { scope } = useScope();
  const run = useMutation({ mutationFn: () => api.testSkill(entry.id, scope.repo) });
  return (
    <Panel title="Check skill">
      <div className="flex items-center gap-3">
        <button type="button" className={button} disabled={run.isPending} onClick={() => run.mutate()}>
          <ActionLabel icon="play" label="Run check" />
        </button>
        {run.data && <Verdict ok={run.data.ok} label={run.data.ok ? `${String(run.data.bodyChars)} chars` : "empty body"} />}
      </div>
      {run.error && <ProblemList problems={problemsOf(run.error)} />}
    </Panel>
  );
}

function AgentBadges({ data }: { data: AgentTest }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      <Verdict ok={data.ok} label={data.ok ? "resolves" : "fails"} />
      {data.model && <RankBadge model={data.model} />}
      {data.model && <Badge tone="info">{data.model}</Badge>}
      {data.permissions.workspace && <Badge>{data.permissions.workspace}</Badge>}
      {(data.skills ?? []).map((s) => (
        <Badge key={`s-${s}`} tone="accent">
          skill {s}
        </Badge>
      ))}
      {(data.tools ?? []).map((s) => (
        <Badge key={`t-${s}`} tone="accent">
          tool {s}
        </Badge>
      ))}
      {(data.mcps ?? []).map((s) => (
        <Badge key={`m-${s}`} tone="accent">
          mcp {s}
        </Badge>
      ))}
    </div>
  );
}

export function AgentTestPanel({ entry }: { entry: EntryDetail }) {
  const { scope } = useScope();
  const [prompt, setPrompt] = useState("");
  const run = useMutation({ mutationFn: () => api.testAgent(entry.id, scope.repo, prompt) });
  return (
    <Panel title="Preview resolved agent">
      <div className="flex gap-2">
        <input
          className={`${field} min-w-0 flex-1`}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Optional task prompt"
          aria-label="Task prompt"
        />
        <button type="button" className={button} disabled={run.isPending} onClick={() => run.mutate()}>
          <ActionLabel icon="eye" label="Render" />
        </button>
      </div>
      {run.error && <ProblemList problems={problemsOf(run.error)} />}
      {run.data && <AgentBadges data={run.data} />}
      {run.data?.error && <ProblemList problems={[run.data.error]} />}
      {run.data?.rendered && <Out>{run.data.rendered}</Out>}
    </Panel>
  );
}

function templateArgs(entry: EntryDetail): string[] {
  const names = new Set<string>();
  for (const arg of asStrings(entry.value["args"])) {
    for (const m of arg.matchAll(/\{\{\s*([\w-]+)\s*\}\}/g)) {
      const name = m[1];
      if (name !== undefined) names.add(name);
    }
  }
  return [...names];
}

export function ToolTestPanel({ entry }: { entry: EntryDetail }) {
  const { scope } = useScope();
  const names = templateArgs(entry);
  const [args, setArgs] = useState<Record<string, string>>({});
  const run = useMutation({ mutationFn: () => api.testTool(entry.id, scope.repo, args) });
  const exit = run.data?.timedOut ? "timed out" : `exit ${String(run.data?.exitCode)} · ${String(run.data?.durationMs)}ms`;
  return (
    <Panel title="Test run">
      {names.length === 0 && <p className="text-sm text-muted">This tool takes no arguments.</p>}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {names.map((n) => (
          <label key={n} className="flex flex-col gap-1.5">
            <span className="font-mono text-xs text-muted">{`{{${n}}}`}</span>
            <input className={field} value={args[n] ?? ""} onChange={(e) => setArgs({ ...args, [n]: e.target.value })} />
          </label>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <button type="button" className={button} disabled={run.isPending} onClick={() => run.mutate()}>
          <ActionLabel icon={run.isPending ? "loader" : "play"} label={run.isPending ? "Running…" : "Run"} />
        </button>
        {run.data && <Verdict ok={run.data.ok} label={exit} />}
      </div>
      {run.error && <ProblemList problems={problemsOf(run.error)} />}
      {run.data && <p className="font-mono text-xs break-all text-dim">{run.data.argv.join(" ")}</p>}
      {run.data && run.data.stdout !== "" && <Out>{run.data.stdout}</Out>}
      {run.data && run.data.stderr !== "" && <Out>{run.data.stderr}</Out>}
    </Panel>
  );
}

export function McpTestPanel({ entry }: { entry: EntryDetail }) {
  const { scope } = useScope();
  const run = useMutation({ mutationFn: () => api.testMcp(entry.id, scope.repo) });
  return (
    <Panel title="Connection">
      <div className="flex items-center gap-3">
        <button type="button" className={button} disabled={run.isPending} onClick={() => run.mutate()}>
          <ActionLabel icon={run.isPending ? "loader" : "play"} label={run.isPending ? "Connecting…" : "Test connection"} />
        </button>
        {run.data && <Verdict ok={run.data.ok} label={run.data.ok ? `${String(run.data.tools.length)} tools` : "failed"} />}
      </div>
      {run.error && <ProblemList problems={problemsOf(run.error)} />}
      {run.data?.error && <ProblemList problems={[run.data.error]} />}
      {run.data && run.data.tools.length > 0 && (
        <ul className="m-0 flex list-none flex-col divide-y divide-line p-0">
          {run.data.tools.map((t) => (
            <li key={t.name} className="flex flex-col gap-0.5 py-2">
              <span className="font-mono text-sm">{t.name}</span>
              <span className="text-xs text-muted">{t.description}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function CronTestPanel({ entry }: { entry: EntryDetail }) {
  const { scope } = useScope();
  const run = useMutation({ mutationFn: () => api.testCron(entry.id, scope.repo) });
  return (
    <Panel title="Validate cron job">
      <div className="flex items-center gap-3">
        <button type="button" className={button} disabled={run.isPending} onClick={() => run.mutate()}>
          <ActionLabel icon="check" label="Validate" />
        </button>
        {run.data && <Verdict ok={run.data.ok} label={run.data.ok ? "valid" : "invalid"} />}
      </div>
      {run.error && <ProblemList problems={problemsOf(run.error)} />}
      {run.data && <ProblemList problems={run.data.problems} />}
      {run.data && (
        <ul className="m-0 list-none p-0 font-mono text-sm text-muted">
          {(run.data.nextRuns ?? []).map((t) => (
            <li key={t}>{formatSchedule(t)}</li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function WebhookTestPanel({ entry }: { entry: EntryDetail }) {
  const { scope } = useScope();
  const run = useMutation({ mutationFn: () => api.validateWebhook(entry.id, scope.repo) });
  return (
    <Panel title="Validate webhook">
      <div className="flex items-center gap-3">
        <button type="button" className={button} disabled={run.isPending} onClick={() => run.mutate()}>
          <ActionLabel icon="check" label="Validate" />
        </button>
        {run.data && <Verdict ok={run.data.ok} label={run.data.ok ? "valid" : "invalid"} />}
      </div>
      {run.error && <ProblemList problems={problemsOf(run.error)} />}
      {run.data && <ProblemList problems={run.data.problems} />}
    </Panel>
  );
}

export function ChannelTestPanel({ entry }: { entry: EntryDetail }) {
  const { scope } = useScope();
  const check = useMutation({ mutationFn: (send: boolean) => api.testChannel(entry.id, scope.repo, send) });
  return (
    <Panel title="Check channel">
      <div className="flex items-center gap-3">
        <button type="button" className={button} disabled={check.isPending} onClick={() => check.mutate(false)}>
          <ActionLabel icon="check" label="Validate" />
        </button>
        <button type="button" className={button} disabled={check.isPending} onClick={() => check.mutate(true)}>
          <ActionLabel icon="send" label="Send test notification" showLabel />
        </button>
        {check.data && <Verdict ok={check.data.ok} label={check.data.ok ? "ok" : "failed"} />}
      </div>
      {check.error && <ProblemList problems={problemsOf(check.error)} />}
      {check.data && <ProblemList problems={check.data.problems} />}
    </Panel>
  );
}
