import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Quest, type QuestDetail } from "./api";
import { LANES, STAGES, formatDuration, groupByLane, isNaming, stageClass as stepClass, stageIndex, timeAgo, toneOf } from "./lanes";
import { LivePanel } from "./LivePanel";
import { TranscriptPanel } from "./TranscriptPanel";
import { AccountsPanel } from "./AccountsPanel";
import { PlanPanel } from "./PlanPanel";
import { useLiveUpdates } from "./live";

function Stepper({ stage }: { stage: string }) {
  const at = stageIndex(stage);
  return (
    <div className="stepper">
      {STAGES.map((st, i) => (
        <span key={st.id} className={stepClass(i, at)} title={st.label} />
      ))}
    </div>
  );
}

function Card({ q, now, onOpen, active }: { q: Quest; now: number; onOpen: () => void; active: boolean }) {
  const running = q.activity === "active";
  return (
    <button className={active ? `card ${q.lane} selected` : `card ${q.lane}`} onClick={onOpen}>
      <div className="card-head">
        <span className={running ? "dot live" : "dot"} />
        <span className="id">{q.id.slice(0, 8)}</span>
        <span className="muted ago">{timeAgo(q.updatedAt, now)}</span>
      </div>
      <div className={isNaming(q) ? "title shimmer" : "title"}>{q.title}</div>
      {q.branch && <div className="branch">{q.branch}</div>}
      <Stepper stage={q.stage} />
      <div className="meta">
        <span className={`pill ${q.status}`}>{q.status.replace(/_/g, " ")}</span>
        {q.pr && <span className="chip">PR #{q.pr.number}</span>}
        <span className="chip cost">${q.costUsd.toFixed(2)}</span>
      </div>
      {q.needsHumanReason && <div className="reason">{q.needsHumanReason}</div>}
    </button>
  );
}

function Board({ quests, onOpen, open }: { quests: Quest[]; onOpen: (id: string) => void; open: string | null }) {
  const groups = groupByLane(quests);
  const now = useNow();
  return (
    <div className="board">
      {LANES.map((l) => (
        <section key={l.id} className={`lane ${l.id}`}>
          <h2>
            <span className="lane-dot" />
            {l.title}
            <span className="count">{groups[l.id].length}</span>
          </h2>
          <div className="lane-body">
            {groups[l.id].map((q) => (
              <Card key={q.id} q={q} now={now} active={open === q.id} onOpen={() => onOpen(q.id)} />
            ))}
            {groups[l.id].length === 0 && <div className="empty">Nothing here</div>}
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
  if (!data) return <aside className="detail">Loading…</aside>;
  const blocked = data.lane === "needs_you" && data.planState !== "asking" && data.planState !== "approval";
  const needsGuidance = blocked && !data.pr;
  const canApprove = data.lane === "needs_you" && (data.pr !== null || data.planState === "approval");
  return (
    <aside className="detail">
      <header>
        <div>
          <span className={`pill ${data.status}`}>{data.status.replace(/_/g, " ")}</span>
          <h2>{data.title}</h2>
        </div>
        <button className="ghost" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </header>
      <Stepper stage={data.stage} />
      <p className="muted facts">
        <span>{data.branch}</span>
        <span>${data.costUsd.toFixed(2)}</span>
        {data.startedAt !== null && <span>{formatDuration((data.stage === "done" ? data.updatedAt : now) - data.startedAt)}</span>}
      </p>
      {data.needsHumanReason && <p className="reason">{data.needsHumanReason}</p>}
      <div className="actions">
        {canApprove && (
          <button className="primary" onClick={() => act.mutate("approve")}>
            {data.planState === "approval" ? "Approve plan" : "Approve"}
          </button>
        )}
        {blocked && <button onClick={() => act.mutate("retry")}>Re-arise</button>}
        <button className="danger" onClick={() => act.mutate("reject")}>
          Reject
        </button>
        <button className="danger" onClick={() => act.mutate("stop")}>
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
          className="guidance"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (guidance.trim()) resume.mutate(guidance);
          }}
        >
          <textarea value={guidance} onChange={(e) => setGuidance(e.target.value)} placeholder="Guidance for the agent…" rows={3} />
          <button type="submit" className="primary" disabled={resume.isPending}>
            Resume
          </button>
          {resume.error && <span className="reason">{resume.error.message}</span>}
        </form>
      )}
      <LivePanel key={data.id} questId={data.id} running={data.activity === "active"} />
      <TranscriptPanel key={data.id} questId={data.id} />
      <PlanPanel data={data} />
      <Costs data={data} />
      <h3 className="section">Timeline</h3>
      <ol className="timeline">
        {data.events.map((e, i) => {
          const prev = i > 0 ? data.events.at(i - 1) : undefined;
          return (
            <li key={e.id} className={`tone-${toneOf(e.kind)}`}>
              <div className="event-head">
                <b>{e.kind}</b>
                <time>{new Date(e.ts).toLocaleTimeString()}</time>
                {prev && <span className="muted">+{formatDuration(e.ts - prev.ts)}</span>}
              </div>
              {e.detail !== "" && <pre>{e.detail}</pre>}
            </li>
          );
        })}
      </ol>
      <form
        className="steer"
        onSubmit={(ev) => {
          ev.preventDefault();
          if (text.trim()) steer.mutate(text);
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Steer the agent…" />
        <button type="submit" className="primary">
          Send
        </button>
      </form>
    </aside>
  );
}

function Costs({ data }: { data: QuestDetail }) {
  if (!data.costs.length) return null;
  return (
    <table className="costs">
      <thead>
        <tr>
          <th>Agent</th>
          <th>Runs</th>
          <th>Tokens</th>
          <th>Cost</th>
        </tr>
      </thead>
      <tbody>
        {data.costs.map((c) => (
          <tr key={c.agent}>
            <td>{c.agent}</td>
            <td>{c.runs}</td>
            <td>{c.tokens}</td>
            <td>${c.usd.toFixed(3)}</td>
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
      className="new"
      onSubmit={(e) => {
        e.preventDefault();
        if (prompt.trim()) start.mutate();
      }}
    >
      <select value={repo} onChange={(e) => setRepo(e.target.value)}>
        {repos.data?.map((r) => (
          <option key={r.id} value={r.name}>
            {r.name}
          </option>
        ))}
      </select>
      <select value={planMode} onChange={(e) => setPlanMode(e.target.value)}>
        <option value="auto">auto plan</option>
        <option value="grill">grill me</option>
        <option value="direct">direct</option>
      </select>
      <input value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Describe a quest…" />
      <button type="submit" className="primary" disabled={start.isPending}>
        Start
      </button>
      {start.error && <span className="reason">{start.error.message}</span>}
    </form>
  );
}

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
  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <span className="logo">A</span>
          <h1>Arise</h1>
        </div>
        <div className="stats">
          <span className={needs > 0 ? "stat alert" : "stat"}>
            <b>{needs}</b> need you
          </span>
          <span className="stat">
            <b>{hunting}</b> hunting
          </span>
          <span className="stat">
            <b>${total.toFixed(2)}</b> spent
          </span>
        </div>
        <button className="ghost" onClick={() => setAccountsOpen(true)}>
          Models
        </button>
        <button className={health.data?.stop ? "danger" : "ghost"} onClick={() => toggle.mutate()}>
          {health.data?.stop ? "Resume" : "Stop all"}
        </button>
      </header>
      <div className="composer">
        <NewQuest />
      </div>
      <main>
        <Board quests={list} onOpen={setOpen} open={open} />
      </main>
      {accountsOpen && (
        <>
          <div className="backdrop" onClick={() => setAccountsOpen(false)} />
          <AccountsPanel onClose={() => setAccountsOpen(false)} />
        </>
      )}
      {open && (
        <>
          <div className="backdrop" onClick={() => setOpen(null)} />
          <Detail id={open} onClose={() => setOpen(null)} />
        </>
      )}
    </div>
  );
}
