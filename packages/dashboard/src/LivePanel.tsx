import { useEffect, useRef, useState } from "react";
import { Collapsible } from "./components/Collapsible";
import { liveAgent, liveLine, livePanel, liveText, liveTone } from "./ui";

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
  const box = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const size = lines.length + (running ? 1 : 0);
  useEffect(() => {
    const el = box.current;
    if (el && pinned.current && size >= 0) el.scrollTop = el.scrollHeight;
  }, [size]);
  if (lines.length === 0 && !running) return null;
  const agent = lines[lines.length - 1]?.agent ?? "agent";
  return (
    <Collapsible
      title={
        <>
          <span aria-hidden="true" className={running ? "size-1.5 shrink-0 animate-pulse bg-ok" : "size-1.5 shrink-0 bg-line-2"} />
          Live feed
        </>
      }
    >
      <div
        ref={box}
        className={livePanel}
        role="log"
        aria-live="off"
        aria-label="Live feed"
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
      >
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
      </div>
    </Collapsible>
  );
}
