import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type PlanQuestion, type Quest, type QuestDetail } from "./api";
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
        {data.lane === "needs_you" && data.planState !== "asking" && (
          <button onClick={() => act.mutate("approve")}>{data.planState === "approval" ? "Approve plan" : "Approve"}</button>
        )}
        {data.lane === "needs_you" && data.planState !== "asking" && data.planState !== "approval" && (
          <button onClick={() => act.mutate("retry")}>Re-arise</button>
        )}
        <button onClick={() => act.mutate("reject")}>Reject</button>
        <button onClick={() => act.mutate("stop")}>Stop</button>
        {data.pr && (
          <a href={data.pr.url} target="_blank" rel="noreferrer">
            Open PR
          </a>
        )}
        {data.worktree && <a href={`opencode://open?directory=${encodeURIComponent(data.worktree)}`}>Open in OpenCode</a>}
      </div>
      <PlanPanel data={data} />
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

const CUSTOM = "custom";

interface Pick {
  choice: string;
  custom: string;
}

function initialPicks(questions: PlanQuestion[]): Record<number, Pick> {
  return Object.fromEntries(questions.map((q) => [q.number, { choice: q.recommended ?? q.options[0]?.key ?? CUSTOM, custom: "" }]));
}

function composeAnswers(questions: PlanQuestion[], picks: Record<number, Pick>): string {
  return questions
    .map((q) => {
      const pick = picks[q.number];
      if (pick === undefined) return "";
      return pick.choice === CUSTOM ? `${q.number}:${pick.custom.trim()}` : `${q.number}${pick.choice}`;
    })
    .join("; ");
}

function QuestionForm({
  questions,
  onSubmit,
  pending,
}: {
  questions: PlanQuestion[];
  onSubmit: (answers: string) => void;
  pending: boolean;
}) {
  const [picks, setPicks] = useState(() => initialPicks(questions));
  const complete = questions.every((q) => {
    const pick = picks[q.number];
    return pick !== undefined && (pick.choice !== CUSTOM || pick.custom.trim() !== "");
  });
  const update = (n: number, patch: Partial<Pick>) =>
    setPicks((prev) => ({ ...prev, [n]: { choice: CUSTOM, custom: "", ...prev[n], ...patch } }));
  return (
    <div className="questions">
      {questions.map((q) => (
        <fieldset key={q.number}>
          <legend>
            {q.number}. {q.text}
          </legend>
          {q.options.map((o) => (
            <label key={o.key}>
              <input
                type="radio"
                name={`q${q.number}`}
                checked={picks[q.number]?.choice === o.key}
                onChange={() => update(q.number, { choice: o.key })}
              />
              {o.key}) {o.label}
              {q.recommended === o.key ? " (recommended)" : ""}
            </label>
          ))}
          <label>
            <input
              type="radio"
              name={`q${q.number}`}
              checked={picks[q.number]?.choice === CUSTOM}
              onChange={() => update(q.number, { choice: CUSTOM })}
            />
            Type your own answer
          </label>
          {picks[q.number]?.choice === CUSTOM && (
            <input
              className="custom"
              value={picks[q.number]?.custom ?? ""}
              onChange={(e) => update(q.number, { choice: CUSTOM, custom: e.target.value })}
              placeholder="Your answer"
            />
          )}
        </fieldset>
      ))}
      <button disabled={!complete || pending} onClick={() => onSubmit(composeAnswers(questions, picks))}>
        Send answers
      </button>
    </div>
  );
}

function PlanPanel({ data }: { data: QuestDetail }) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const done = () => {
    setText("");
    void qc.invalidateQueries();
  };
  const answer = useMutation({ mutationFn: (answers: string) => api.answer(data.id, answers), onSuccess: done });
  const feedback = useMutation({ mutationFn: () => api.feedback(data.id, text), onSuccess: done });
  if (data.planState === "asking") {
    return (
      <section className="plan">
        <h3>Bellion asks (round {data.questionRounds})</h3>
        {data.questions.length > 0 ? (
          <QuestionForm
            key={data.questionRounds}
            questions={data.questions}
            onSubmit={(a) => answer.mutate(a)}
            pending={answer.isPending}
          />
        ) : (
          <>
            <pre>{data.pendingQuestions}</pre>
            <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Your answers" />
            <button disabled={text.trim() === ""} onClick={() => answer.mutate(text)}>
              Send answers
            </button>
          </>
        )}
        <div className="actions">
          <button onClick={() => answer.mutate("yes all")}>Accept recommendations</button>
        </div>
        {answer.error && <span className="reason">{answer.error.message}</span>}
      </section>
    );
  }
  if (data.planState === "approval") {
    return (
      <section className="plan">
        <h3>Proposed plan (revision {data.revisionRounds})</h3>
        <pre>{data.planText}</pre>
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Request changes to the plan…" />
        <div className="actions">
          <button disabled={text.trim() === ""} onClick={() => feedback.mutate()}>
            Request changes
          </button>
        </div>
        {feedback.error && <span className="reason">{feedback.error.message}</span>}
      </section>
    );
  }
  return null;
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
