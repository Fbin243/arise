import { shortTitle } from "../title";
import { memo, useEffect, useMemo, useState } from "react";
import { prOf, type Lane, type Quest } from "../api";
import type { StepStatus } from "../api";
import type { FindRow } from "../paging-find";
import { progressStates, type StepTone } from "../progress";
import { LANES, STAGES, groupByLane, isNaming, stageIndex, stageState, timeAgo } from "../lanes";
import { cardEdge, chip, ghostButton, label, laneMark, laneText, muted, pill, reason, statusLabel, stepTone } from "../ui";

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

function Age({ updatedAt }: { updatedAt: number }) {
  const now = useNow();
  return <span className={`ml-auto min-w-0 max-w-full truncate ${muted}`}>{timeAgo(updatedAt, now)}</span>;
}

const Card = memo(function Card({ q, onOpen, active, find }: {
  q: Quest; onOpen: (id: string) => void; active: boolean; find?: FindRow | undefined;
}) {
  const running = q.activity === "active";
  const pr = prOf(q);
  const edge = active ? "border-accent border-l-accent bg-accent/6" : `border-line ${cardEdge[q.lane]} bg-panel hover:border-line-2`;
  return (
    <button
      type="button"
      {...find}
      data-nav-item={q.id}
      className={`block min-w-0 w-full cursor-pointer border border-l-2 p-2 @min-[800px]:p-3 text-left transition-colors duration-150 ${edge}`}
      onClick={() => onOpen(q.id)}
    >
      <div className="mb-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-2xs">
        <span aria-hidden="true" className={running ? "size-1.5 animate-pulse bg-ok" : "size-1.5 bg-line-2"} />
        <span className="min-w-0 max-w-full truncate font-mono text-muted" title={q.id}>{q.id.slice(0, 8)}</span>
        {running && <span className="sr-only">running</span>}
        {q.costUsd > 0 && <span className="min-w-0 max-w-full truncate font-mono text-fg" title={`$${q.costUsd.toFixed(2)}`}>${q.costUsd.toFixed(2)}</span>}
        <Age updatedAt={q.updatedAt} />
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
        <span className={`min-w-0 max-w-full wrap-anywhere ${pill(q.status)}`}>{statusLabel(q.status)}</span>
        {pr && <span className={`min-w-0 max-w-full wrap-anywhere ${chip}`}>PR #{pr.number}</span>}
        {q.doctor?.stuck.length ? <span className={reason}>Stuck</span> : null}
      </div>
      {q.lane === "needs_you" && q.needsHumanReason && <div className={reason}>{q.needsHumanReason}</div>}
      {q.doctor?.stuck[0] && <div className={reason}>{q.doctor.stuck[0].detail}</div>}
    </button>
  );
});

export const LANE_PAGE = 10;

const FIRST_LIMITS: Record<Lane, number> = {
  needs_you: LANE_PAGE, working: LANE_PAGE, waiting: LANE_PAGE, done: LANE_PAGE, terminated: LANE_PAGE,
};

export function laneShown(lane: readonly Quest[], limit: number, reveal: string | null): number {
  const at = reveal === null ? -1 : lane.findIndex((q) => q.id === reveal);
  return Math.min(lane.length, Math.max(limit, at + 1));
}

export function Board({ quests, onOpen, open, busy = false, findProps, reveal = null }: {
  quests: Quest[];
  onOpen: (id: string) => void;
  open: string | null;
  busy?: boolean;
  findProps?: (quest: Quest) => FindRow;
  reveal?: string | null;
}) {
  const groups = useMemo(() => groupByLane(quests), [quests]);
  const [limits, setLimits] = useState(FIRST_LIMITS);
  return (
    <div className="@container min-w-0" aria-busy={busy || undefined}>
      <div className="grid min-w-0 grid-cols-1 @min-[480px]:grid-cols-5 items-start gap-3" aria-label="Quest board">
        {LANES.map((l) => {
          const lane = groups[l.id];
          const count = lane.length;
          const shown = laneShown(lane, limits[l.id], reveal);
          const hidden = count - shown;
          return (
            <section key={l.id} className="min-h-40 min-w-0 border border-line bg-bg-2" aria-label={l.title}>
              <h2 className={`${label} flex items-center gap-1 border-b border-line px-2 py-2.5 @min-[800px]:gap-2 @min-[800px]:px-3`}>
                <span aria-hidden="true" className={`size-1.5 ${laneMark[l.id]}`} />
                <span className={`min-w-0 flex-1 wrap-anywhere ${count > 0 ? laneText[l.id] : ""}`}>{l.title}</span>
                <span className={`ml-auto shrink-0 font-mono tracking-normal ${count > 0 ? "text-fg" : "text-dim"}`}>
                  {String(count).padStart(2, "0")}
                </span>
              </h2>
              <div className="flex flex-col gap-2 p-2">
                {lane.slice(0, shown).map((q) => (
                  <Card key={q.id} q={q} active={open === q.id} onOpen={onOpen} find={findProps?.(q)} />
                ))}
                {count === 0 && <div className="py-5 text-center font-mono text-2xs text-dim">No quests</div>}
                {hidden > 0 && (
                  <button
                    type="button"
                    className={`${ghostButton} justify-center`}
                    aria-label={`Show more in ${l.title}`}
                    onClick={() => setLimits((previous) => ({ ...previous, [l.id]: shown + LANE_PAGE }))}
                  >
                    {`Show more (${String(hidden)})`}
                  </button>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

export function useNow(enabled = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [enabled]);
  return now;
}
