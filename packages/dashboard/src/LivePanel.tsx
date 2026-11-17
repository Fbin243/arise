import { useEffect, useRef, useState } from "react";

export interface ActivityLine {
  questId: string;
  agent: string;
  kind: "tool" | "text" | "reasoning" | "result" | "step" | "error";
  text: string;
  ts: number;
}

const KEEP = 120;

function useActivity(questId: string): ActivityLine[] {
  const [lines, setLines] = useState<ActivityLine[]>([]);
  useEffect(() => {
    let alive = true;
    void fetch(`/api/quests/${questId}/activity`)
      .then((r) => r.json() as Promise<ActivityLine[]>)
      .then((initial) => {
        if (alive) setLines((cur) => [...initial, ...cur].slice(-KEEP));
      });
    const es = new EventSource("/api/events");
    es.addEventListener("activity", (ev) => {
      const line = JSON.parse((ev as MessageEvent<string>).data) as ActivityLine;
      if (line.questId === questId) setLines((cur) => [...cur, line].slice(-KEEP));
    });
    return () => {
      alive = false;
      es.close();
    };
  }, [questId]);
  return lines;
}

export function LivePanel({ questId, running }: { questId: string; running: boolean }) {
  const lines = useActivity(questId);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [lines.length, running]);
  if (lines.length === 0 && !running) return null;
  const agent = lines[lines.length - 1]?.agent ?? "agent";
  return (
    <>
      <h3 className="section">Live</h3>
      <div className="live">
        {lines.length === 0 && <div className="live-empty">Waiting for agent activity...</div>}
        {lines.map((l, i) => (
          <div key={`${String(l.ts)}-${String(i)}`} className={`live-line live-${l.kind}`}>
            <span className="live-agent">{l.agent}</span>
            <span className="live-text">{l.text}</span>
          </div>
        ))}
        {running && (
          <div className="live-line live-typing">
            <span className="live-agent">{agent}</span>
            <span className="live-text">
              is typing
              <span className="live-dots">
                <span>.</span>
                <span>.</span>
                <span>.</span>
              </span>
            </span>
          </div>
        )}
        <div ref={end} />
      </div>
    </>
  );
}
