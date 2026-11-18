import { useEffect, useRef, useState } from "react";
import { liveAgent, liveLine, livePanel, liveText, liveTone, sectionTitle } from "./ui";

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
    if (lines.length > 0 || running) end.current?.scrollIntoView({ block: "nearest" });
  }, [lines.length, running]);
  if (lines.length === 0 && !running) return null;
  const agent = lines[lines.length - 1]?.agent ?? "agent";
  return (
    <>
      <h3 className={sectionTitle}>
        <span aria-hidden="true" className={running ? "size-1.5 animate-pulse bg-ok" : "size-1.5 bg-line-2"} />
        Live feed
      </h3>
      <div className={livePanel}>
        {lines.length === 0 && <div className="text-dim">Waiting for agent activity…</div>}
        {lines.map((l, i) => (
          <div key={`${String(l.ts)}-${String(i)}`} className={liveLine}>
            <span className={liveAgent}>{l.agent}</span>
            <span className={`${liveText} ${liveTone[l.kind]}`}>{l.text}</span>
          </div>
        ))}
        {running && (
          <div className={`${liveLine} text-muted`}>
            <span className={liveAgent}>{agent}</span>
            <span className={`${liveText} italic`}>
              is typing
              <span>
                <span className="animate-blink">.</span>
                <span className="animate-blink [animation-delay:0.2s]">.</span>
                <span className="animate-blink [animation-delay:0.4s]">.</span>
              </span>
            </span>
          </div>
        )}
        <div ref={end} />
      </div>
    </>
  );
}
