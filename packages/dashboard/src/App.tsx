import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Quest, type QuestDetail } from "./api";
import { LANES, STAGES, formatDuration, groupByLane, isNaming, stageIndex, stageState, timeAgo, toneOf } from "./lanes";
import { LivePanel } from "./LivePanel";
import { TranscriptPanel } from "./TranscriptPanel";
import { AccountsPanel } from "./AccountsPanel";
import { PlanPanel } from "./PlanPanel";
import { useLiveUpdates } from "./live";
import {
  actions,
  bareField,
  cardEdge,
  chip,
  chipCost,
  dangerButton,
  field,
  ghostButton,
  laneBorder,
  laneDot,
  muted,
  panel,
  panelHeader,
  panelTitle,
  pill,
  primaryButton,
  button,
  reason,
  sectionTitle,
  stepTone,
  timelineDot,
} from "./ui";

function Stepper({ stage }: { stage: string }) {
  const at = stageIndex(stage);
  return (
    <div className="my-2 flex gap-1">
      {STAGES.map((st, i) => (
        <span key={st.id} className={`h-1 flex-1 rounded-xs ${stepTone[stageState(i, at)]}`} title={st.label} />
      ))}
    </div>
  );
}

function Card({ q, now, onOpen, active }: { q: Quest; now: number; onOpen: () => void; active: boolean }) {
  const running = q.activity === "active";
  const edge = active ? "border-accent shadow-[0_0_0_1px_var(--color-accent)]" : `border-line ${cardEdge[q.lane]}`;
  return (
    <button
      type="button"
      className={`block w-full cursor-pointer rounded-card border border-l-3 bg-panel p-3 text-left transition-[background-color,transform] duration-150 hover:-translate-y-px hover:bg-panel-2 ${edge}`}
      onClick={onOpen}
    >
      <div className="mb-1.5 flex items-center gap-2 text-2xs">
        <span className={running ? "size-1.75 animate-live rounded-full bg-ok" : "size-1.75 rounded-full bg-line-2"} />
        <span className="font-mono text-muted">{q.id.slice(0, 8)}</span>
        <span className={`ml-auto ${muted}`}>{timeAgo(q.updatedAt, now)}</span>
      </div>
      <div
        className={
          isNaming(q)
            ? "mb-1 animate-shimmer bg-linear-90 from-muted via-fg to-muted bg-size-[200%_100%] bg-clip-text leading-[1.35] font-semibold text-transparent"
            : "mb-1 leading-[1.35] font-semibold"
        }
      >
        {q.title}
      </div>
      {q.branch && <div className="mb-2 truncate font-mono text-2xs text-muted">{q.branch}</div>}
      <Stepper stage={q.stage} />
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className={pill(q.status)}>{q.status.replace(/_/g, " ")}</span>
        {q.pr && <span className={chip}>PR #{q.pr.number}</span>}
        <span className={chipCost}>${q.costUsd.toFixed(2)}</span>
      </div>
      {q.needsHumanReason && <div className={reason}>{q.needsHumanReason}</div>}
    </button>
  );
}

function Board({ quests, onOpen, open }: { quests: Quest[]; onOpen: (id: string) => void; open: string | null }) {
  const groups = groupByLane(quests);
  const now = useNow();
  return (
    <div className="grid grid-cols-[repeat(5,minmax(250px,1fr))] items-start gap-3.5 overflow-x-auto pb-2 max-[1100px]:grid-cols-[repeat(5,260px)] max-[700px]:grid-cols-1">
      {LANES.map((l) => (
        <section key={l.id} className={`min-h-40 rounded-panel border bg-bg-2 p-3 ${laneBorder[l.id]}`}>
          <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold tracking-[0.08em] text-muted uppercase">
            <span className={`size-2 rounded-full ${laneDot[l.id]}`} />
            {l.title}
            <span className="ml-auto rounded-full bg-panel-2 px-2 text-3xs text-fg">{groups[l.id].length}</span>
          </h2>
          <div className="flex flex-col gap-2.5">
            {groups[l.id].map((q) => (
              <Card key={q.id} q={q} now={now} active={open === q.id} onOpen={() => onOpen(q.id)} />
            ))}
            {groups[l.id].length === 0 && (
              <div className="rounded-card border border-dashed border-line py-4.5 text-center text-xs text-muted">Nothing here</div>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function Timeline({ data }: { data: QuestDetail }) {
  return (
    <ol className="m-0 list-none p-0">
      {data.events.map((e, i) => {
        const prev = i > 0 ? data.events.at(i - 1) : undefined;
        return (
          <li
            key={e.id}
            className={`relative ml-1 border-l-2 border-line pb-3.5 pl-4.5 before:absolute before:top-1 before:-left-1.5 before:size-2.5 before:rounded-full before:border-2 before:border-bg-2 ${timelineDot[toneOf(e.kind)]}`}
          >
            <div className="flex items-baseline gap-2.5 text-md">
              <b>{e.kind}</b>
              <time className="text-2xs text-muted">{new Date(e.ts).toLocaleTimeString()}</time>
              {prev && <span className="text-2xs text-muted opacity-60">+{formatDuration(e.ts - prev.ts)}</span>}
            </div>
            {e.detail !== "" && (
              <pre className="mt-1.5 max-h-40 overflow-auto rounded-lg border border-line bg-panel px-2.5 py-2 text-xs whitespace-pre-wrap wrap-anywhere text-code">
                {e.detail}
              </pre>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function Detail({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [guidance, setGuidance] = useState("");
  const now = useNow();
  const { data } = useQuery({ queryKey: ["quest", id], queryFn: () => api.quest(id) });
  const act = useMutation({
    mutationFn: (a: "approve" | "reject" | "stop" | "retry") => api.act(id, a),
    onSuccess: () => qc.invalidateQueries(),
  });
  const steer = useMutation({
    mutationFn: (t: string) => api.steer(id, t),
    onSuccess: () => {
      setText("");
      void qc.invalidateQueries();
    },
  });
  const resume = useMutation({
    mutationFn: (t: string) => api.resumeQuest(id, t),
    onSuccess: () => {
      setGuidance("");
      void qc.invalidateQueries();
    },
  });
  if (!data) return <aside className={panel}>Loading…</aside>;
  const blocked = data.lane === "needs_you" && data.planState !== "asking" && data.planState !== "approval";
  const needsGuidance = blocked && !data.pr;
  const canApprove = data.lane === "needs_you" && (data.pr !== null || data.planState === "approval");
  return (
    <aside className={panel}>
      <header className={panelHeader}>
        <div>
          <span className={pill(data.status)}>{data.status.replace(/_/g, " ")}</span>
          <h2 className={panelTitle}>{data.title}</h2>
        </div>
        <button type="button" className={ghostButton} onClick={onClose} aria-label="Close">
          ✕
        </button>
      </header>
      <Stepper stage={data.stage} />
      <p className={`mt-1 mb-2 flex flex-wrap gap-3.5 text-sm ${muted}`}>
        <span className="font-mono">{data.branch}</span>
        <span>${data.costUsd.toFixed(2)}</span>
        {data.startedAt !== null && <span>{formatDuration((data.stage === "done" ? data.updatedAt : now) - data.startedAt)}</span>}
      </p>
      {data.needsHumanReason && <p className={`${reason} mb-3`}>{data.needsHumanReason}</p>}
      <div className={actions}>
        {canApprove && (
          <button type="button" className={primaryButton} onClick={() => act.mutate("approve")}>
            {data.planState === "approval" ? "Approve plan" : "Approve"}
          </button>
        )}
        {blocked && (
          <button type="button" className={button} onClick={() => act.mutate("retry")}>
            Re-arise
          </button>
        )}
        <button type="button" className={dangerButton} onClick={() => act.mutate("reject")}>
          Reject
        </button>
        <button type="button" className={dangerButton} onClick={() => act.mutate("stop")}>
          Stop
        </button>
        {data.pr && (
          <a href={data.pr.url} target="_blank" rel="noreferrer">
            Open PR
          </a>
        )}
        {data.worktree && <a href={`opencode://open?directory=${encodeURIComponent(data.worktree)}`}>Open in OpenCode</a>}
      </div>
      {needsGuidance && (
        <form
          className="my-3.5 flex flex-col gap-2"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (guidance.trim()) resume.mutate(guidance);
          }}
        >
          <textarea
            className={`${field} w-full resize-y`}
            value={guidance}
            onChange={(e) => setGuidance(e.target.value)}
            placeholder="Guidance for the agent…"
            rows={3}
          />
          <button type="submit" className={primaryButton} disabled={resume.isPending}>
            Resume
          </button>
          {resume.error && <span className={reason}>{resume.error.message}</span>}
        </form>
      )}
      <LivePanel key={data.id} questId={data.id} running={data.activity === "active"} />
      <TranscriptPanel key={data.id} questId={data.id} />
      <PlanPanel data={data} />
      <Costs data={data} />
      <h3 className={sectionTitle}>Timeline</h3>
      <Timeline data={data} />
      <form
        className="sticky -bottom-5 -mx-5 mt-4 -mb-5 flex gap-2 border-t border-line bg-bg-2 px-5 py-3"
        onSubmit={(ev) => {
          ev.preventDefault();
          if (text.trim()) steer.mutate(text);
        }}
      >
        <input className={`${field} flex-1`} value={text} onChange={(e) => setText(e.target.value)} placeholder="Steer the agent…" />
        <button type="submit" className={primaryButton}>
          Send
        </button>
      </form>
    </aside>
  );
}

const cell = "border-b border-line px-2.5 py-1.75 text-left";

function Costs({ data }: { data: QuestDetail }) {
  if (!data.costs.length) return null;
  return (
    <table className="my-2 w-full border-collapse overflow-hidden rounded-card bg-panel text-md">
      <thead>
        <tr>
          <th className={`${cell} text-xs font-medium text-muted`}>Agent</th>
          <th className={`${cell} text-xs font-medium text-muted`}>Runs</th>
          <th className={`${cell} text-xs font-medium text-muted`}>Tokens</th>
          <th className={`${cell} text-xs font-medium text-muted`}>Cost</th>
        </tr>
      </thead>
      <tbody>
        {data.costs.map((c) => (
          <tr key={c.agent}>
            <td className={cell}>{c.agent}</td>
            <td className={cell}>{c.runs}</td>
            <td className={cell}>{c.tokens}</td>
            <td className={cell}>${c.usd.toFixed(3)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function NewQuest() {
  const qc = useQueryClient();
  const [prompt, setPrompt] = useState("");
  const [repo, setRepo] = useState("");
  const [planMode, setPlanMode] = useState("auto");
  const repos = useQuery({ queryKey: ["repos"], queryFn: api.repos });
  const start = useMutation({
    mutationFn: () => api.start(repo === "" ? (repos.data?.[0]?.name ?? "") : repo, prompt, planMode),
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
      <select className={field} value={repo} onChange={(e) => setRepo(e.target.value)}>
        {repos.data?.map((r) => (
          <option key={r.id} value={r.name}>
            {r.name}
          </option>
        ))}
      </select>
      <select className={field} value={planMode} onChange={(e) => setPlanMode(e.target.value)}>
        <option value="auto">auto plan</option>
        <option value="grill">grill me</option>
        <option value="direct">direct</option>
      </select>
      <input
        className={`${bareField} min-w-55 flex-1 text-lg`}
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        placeholder="Describe a quest…"
      />
      <button type="submit" className={primaryButton} disabled={start.isPending}>
        Start
      </button>
      {start.error && <span className={reason}>{start.error.message}</span>}
    </form>
  );
}

const backdrop = "fixed inset-0 z-9 cursor-default bg-[rgba(4,5,8,0.55)] backdrop-blur-[2px]";

export function App() {
  useLiveUpdates();
  const qc = useQueryClient();
  const [open, setOpen] = useState<string | null>(null);
  const [accountsOpen, setAccountsOpen] = useState(false);
  const quests = useQuery({ queryKey: ["quests"], queryFn: api.quests, refetchInterval: 15000 });
  const health = useQuery({ queryKey: ["health"], queryFn: api.health, refetchInterval: 5000 });
  const toggle = useMutation({
    mutationFn: () => (health.data?.stop ? api.resume() : api.stopAll()),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["health"] }),
  });
  const list = quests.data ?? [];
  const total = list.reduce((s, q) => s + q.costUsd, 0);
  const needs = list.filter((q) => q.lane === "needs_you").length;
  const hunting = list.filter((q) => q.lane === "working").length;
  const stat = "rounded-full border border-line bg-panel px-3 py-1 text-sm text-muted";
  return (
    <div>
      <header className="sticky top-0 z-5 flex items-center gap-4.5 border-b border-line bg-bg/80 px-6 py-3.5 backdrop-blur-[10px] max-[700px]:flex-wrap max-[700px]:px-3.5 max-[700px]:py-3">
        <div className="flex items-center gap-2.5">
          <span className="grid size-7.5 place-items-center rounded-[9px] bg-linear-135 from-accent to-accent-2 font-extrabold shadow-logo">
            A
          </span>
          <h1 className="text-xl font-bold tracking-[0.12em] uppercase">Arise</h1>
        </div>
        <div className="flex flex-1 flex-wrap gap-2">
          <span className={needs > 0 ? "rounded-full border border-bad/50 bg-bad/10 px-3 py-1 text-sm text-bad" : stat}>
            <b className={needs > 0 ? "text-bad" : "text-fg"}>{needs}</b> need you
          </span>
          <span className={stat}>
            <b className="text-fg">{hunting}</b> hunting
          </span>
          <span className={stat}>
            <b className="text-fg">${total.toFixed(2)}</b> spent
          </span>
        </div>
        <button type="button" className={ghostButton} onClick={() => setAccountsOpen(true)}>
          Models
        </button>
        <button type="button" className={health.data?.stop ? dangerButton : ghostButton} onClick={() => toggle.mutate()}>
          {health.data?.stop ? "Resume" : "Stop all"}
        </button>
      </header>
      <div className="px-6 pt-4 max-[700px]:px-3.5">
        <NewQuest />
      </div>
      <main className="px-6 pt-4 pb-8 max-[700px]:px-3.5">
        <Board quests={list} onOpen={setOpen} open={open} />
      </main>
      {accountsOpen && (
        <>
          <button type="button" aria-label="Close models" className={backdrop} onClick={() => setAccountsOpen(false)} />
          <AccountsPanel onClose={() => setAccountsOpen(false)} />
        </>
      )}
      {open && (
        <>
          <button type="button" aria-label="Close quest" className={backdrop} onClick={() => setOpen(null)} />
          <Detail id={open} onClose={() => setOpen(null)} />
        </>
      )}
    </div>
  );
}
