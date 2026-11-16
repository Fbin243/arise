import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Quest, type QuestDetail } from "./api";
import { LANES, formatDuration, groupByLane, isNaming } from "./lanes";
import { useLiveUpdates } from "./live";

function Card({ q, onOpen }: { q: Quest; onOpen: () => void }) {
  return (
    <button className="card" onClick={onOpen}>
      <div className={isNaming(q) ? "title shimmer" : "title"}>{q.title}</div>
      <div className="meta">
        <span className={`pill ${q.status}`}>{q.status.replace(/_/g, " ")}</span>
        <span>${q.costUsd.toFixed(2)}</span>
        {q.pr && <span>PR #{q.pr.number}</span>}
      </div>
      {q.needsHumanReason && <div className="reason">{q.needsHumanReason}</div>}
    </button>
  );
}

function Board({ quests, onOpen }: { quests: Quest[]; onOpen: (id: string) => void }) {
  const groups = groupByLane(quests);
  return (
    <div className="board">
      {LANES.map((l) => (
        <section key={l.id} className={`lane ${l.id}`}>
          <h2>
            {l.title} <span className="count">{groups[l.id].length}</span>
          </h2>
          {groups[l.id].map((q) => (
            <Card key={q.id} q={q} onOpen={() => onOpen(q.id)} />
          ))}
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
  if (!data) return <aside className="detail">Loading…</aside>;
  return (
    <aside className="detail">
      <header>
        <h2>{data.title}</h2>
        <button onClick={onClose}>Close</button>
      </header>
      <p className="muted">
        {data.branch} · {data.stage} · {data.status.replace(/_/g, " ")} · ${data.costUsd.toFixed(2)}
        {data.startedAt !== null ? ` · ${formatDuration((data.stage === "done" ? data.updatedAt : now) - data.startedAt)}` : ""}
      </p>
      {data.needsHumanReason && <p className="reason">{data.needsHumanReason}</p>}
      <div className="actions">
        {data.lane === "needs_you" && <button onClick={() => act.mutate("approve")}>Approve</button>}
        {data.lane === "needs_you" && <button onClick={() => act.mutate("retry")}>Re-arise</button>}
        <button onClick={() => act.mutate("reject")}>Reject</button>
        <button onClick={() => act.mutate("stop")}>Stop</button>
        {data.pr && (
          <a href={data.pr.url} target="_blank" rel="noreferrer">
            Open PR
          </a>
        )}
        {data.worktree && <a href={`opencode://open?directory=${encodeURIComponent(data.worktree)}`}>Open in OpenCode</a>}
      </div>
      <Costs data={data} />
      <h3>Timeline</h3>
      <ol className="timeline">
        {data.events.map((e, i) => {
          const prev = i > 0 ? data.events.at(i - 1) : undefined;
          return (
            <li key={e.id}>
              <time>{new Date(e.ts).toLocaleTimeString()}</time>
              <b>{e.kind}</b>
              {prev && <span className="muted"> +{formatDuration(e.ts - prev.ts)}</span>}
              <pre>{e.detail}</pre>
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
        <button type="submit">Send</button>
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
  const repos = useQuery({ queryKey: ["repos"], queryFn: api.repos });
  const start = useMutation({
    mutationFn: () => api.start(repo === "" ? (repos.data?.[0]?.name ?? "") : repo, prompt),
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
      <input value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Describe a quest…" />
      <button type="submit" disabled={start.isPending}>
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
  const quests = useQuery({ queryKey: ["quests"], queryFn: api.quests, refetchInterval: 15000 });
  const health = useQuery({ queryKey: ["health"], queryFn: api.health, refetchInterval: 5000 });
  const toggle = useMutation({
    mutationFn: () => (health.data?.stop ? api.resume() : api.stopAll()),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["health"] }),
  });
  const total = (quests.data ?? []).reduce((s, q) => s + q.costUsd, 0);
  return (
    <div className="app">
      <header className="top">
        <h1>Arise</h1>
        <NewQuest />
        <span className="muted">${total.toFixed(2)} total</span>
        <button className={health.data?.stop ? "danger" : ""} onClick={() => toggle.mutate()}>
          {health.data?.stop ? "Resume" : "Stop all"}
        </button>
      </header>
      <main className={open ? "with-detail" : ""}>
        <Board quests={quests.data ?? []} onOpen={setOpen} />
        {open && <Detail id={open} onClose={() => setOpen(null)} />}
      </main>
    </div>
  );
}
