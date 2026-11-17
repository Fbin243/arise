import { useEffect, useState } from "react";
import type { Quest } from "../api";
import { LANES, STAGES, groupByLane, isNaming, stageIndex, stageState, timeAgo } from "../lanes";
import { cardEdge, chip, chipCost, laneBorder, laneDot, muted, pill, reason, statusLabel, stepTone } from "../ui";

export function Stepper({ stage }: { stage: string }) {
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
        <span className={pill(q.status)}>{statusLabel(q.status)}</span>
        {q.pr && <span className={chip}>PR #{q.pr.number}</span>}
        <span className={chipCost}>${q.costUsd.toFixed(2)}</span>
      </div>
      {q.needsHumanReason && <div className={reason}>{q.needsHumanReason}</div>}
    </button>
  );
}

export function Board({ quests, onOpen, open }: { quests: Quest[]; onOpen: (id: string) => void; open: string | null }) {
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

export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
