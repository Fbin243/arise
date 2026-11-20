import { shortTitle } from "../title";
import { useEffect, useState } from "react";
import { prOf, type Quest } from "../api";
import type { StepStatus } from "../api-types";
import { progressStates, type StepTone } from "../progress";
import { LANES, STAGES, groupByLane, isNaming, stageIndex, stageState, timeAgo } from "../lanes";
import { cardEdge, chip, label, laneMark, laneText, muted, pill, reason, statusLabel, stepTone } from "../ui";

const progressTone: Record<StepTone, string> = {
  ok: "bg-ok",
  bad: "bg-bad",
  warn: "bg-warn",
  accent: "animate-pulse bg-accent",
  idle: "bg-line-2",
};

export function Stepper({ stage, progress }: { stage: string; progress?: { id: string; status: StepStatus }[] | undefined }) {
  if (progress !== undefined && progress.length > 0) {
    const tones = progressStates(progress);
    return (
      <div className="my-2 flex gap-0.75" role="img" aria-label={`Pipeline progress, ${stage}`}>
        {progress.map((st, i) => (
          <span key={st.id} className={`h-1 flex-1 ${progressTone[tones[i] ?? "idle"]}`} title={`${st.id}: ${st.status}`} />
        ))}
      </div>
    );
  }
  const at = stageIndex(stage);
  const current = STAGES[at]?.label;
  return (
    <div className="my-2 flex gap-0.75" role="img" aria-label={current ? `Stage ${current}` : "Not started"}>
      {STAGES.map((st, i) => (
        <span key={st.id} className={`h-1 flex-1 ${stepTone[stageState(i, at)]}`} title={st.label} />
      ))}
    </div>
  );
}

function Card({ q, now, onOpen, active }: { q: Quest; now: number; onOpen: () => void; active: boolean }) {
  const running = q.activity === "active";
  const pr = prOf(q);
  const edge = active ? "border-accent border-l-accent bg-accent/6" : `border-line ${cardEdge[q.lane]} bg-panel hover:border-line-2`;
  return (
    <button
      type="button"
      data-nav-item={q.id}
      className={`block w-full cursor-pointer border border-l-2 p-3 text-left transition-colors duration-150 ${edge}`}
      onClick={onOpen}
    >
      <div className="mb-1.5 flex items-center gap-2 text-2xs">
        <span aria-hidden="true" className={running ? "size-1.5 animate-pulse bg-ok" : "size-1.5 bg-line-2"} />
        <span className="font-mono text-muted">{q.id.slice(0, 8)}</span>
        {running && <span className="sr-only">running</span>}
        {q.costUsd > 0 && <span className="font-mono text-fg">${q.costUsd.toFixed(2)}</span>}
        <span className={`ml-auto shrink-0 ${muted}`}>{timeAgo(q.updatedAt, now)}</span>
      </div>
      <div
        className={
          isNaming(q)
            ? "mb-1 animate-pulse leading-snug font-medium wrap-anywhere text-muted"
            : "mb-1 leading-snug font-medium wrap-anywhere"
        }
      >
        {shortTitle(q.title)}
      </div>
      {q.branch && (
        <div className="mb-2 truncate font-mono text-2xs text-dim" title={q.branch}>
          {q.branch}
        </div>
      )}
      <Stepper stage={q.stage} progress={q.progress} />
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className={pill(q.status)}>{statusLabel(q.status)}</span>
        {pr && <span className={chip}>PR #{pr.number}</span>}
      </div>
      {q.lane === "needs_you" && q.needsHumanReason && <div className={reason}>{q.needsHumanReason}</div>}
    </button>
  );
}

export function Board({ quests, onOpen, open }: { quests: Quest[]; onOpen: (id: string) => void; open: string | null }) {
  const groups = groupByLane(quests);
  const now = useNow();
  return (
    <div className="grid grid-cols-[repeat(5,minmax(var(--lane-min,200px),1fr))] items-start gap-3 overflow-x-auto pb-2 max-[1100px]:grid-cols-[repeat(5,calc(var(--lane-min,200px)_+_60px))] max-[700px]:grid-cols-1">
      {LANES.map((l) => {
        const count = groups[l.id].length;
        return (
          <section key={l.id} className="min-h-40 border border-line bg-bg-2" aria-label={l.title}>
            <h2 className={`${label} flex items-center gap-2 border-b border-line px-3 py-2.5`}>
              <span aria-hidden="true" className={`size-1.5 ${laneMark[l.id]}`} />
              <span className={count > 0 ? laneText[l.id] : ""}>{l.title}</span>
              <span className={`ml-auto font-mono tracking-normal ${count > 0 ? "text-fg" : "text-dim"}`}>
                {String(count).padStart(2, "0")}
              </span>
            </h2>
            <div className="flex flex-col gap-2 p-2">
              {groups[l.id].map((q) => (
                <Card key={q.id} q={q} now={now} active={open === q.id} onOpen={() => onOpen(q.id)} />
              ))}
              {count === 0 && <div className="py-5 text-center font-mono text-2xs text-dim">No quests</div>}
            </div>
          </section>
        );
      })}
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
