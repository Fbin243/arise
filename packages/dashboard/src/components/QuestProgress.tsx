import type { QuestDetail } from "../api";
import { formatDuration } from "../lanes";
import { currentStep, pauseNote } from "../progress";
import { Stepper } from "../pages/QuestBoard";
import { ghostButton, isQuestLive, reason } from "../ui";
import { Collapsible } from "./Collapsible";
import { QuestDag } from "./QuestDag";
import { StepPanel } from "./StepPanel";

interface Props {
  data: QuestDetail;
  now: number;
  picked: string | null;
  onPick: (id: string | null) => void;
}

export function QuestProgress({ data, now, picked, onPick }: Props) {
  const known = data.steps.filter((s) => s.kind !== null);
  if (known.length === 0) return <Stepper stage={data.stage} progress={data.progress} />;
  const focus = known.find((s) => s.id === picked) ?? currentStep(known);
  const finished = data.stage === "done" || data.stage === "failed";
  return (
    <Collapsible title="Pipeline">
      {data.pause && <p className={`${reason} mb-3 border-warn bg-warn/8 text-warn`}>{pauseNote(data.pause, now, formatDuration)}</p>}
      <QuestDag steps={data.steps} now={now} selected={focus?.id ?? null} onSelect={(id) => onPick(id === picked ? null : id)} />
      {picked !== null && focus?.id === picked && (
        <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
          <span>Focused on <span className="font-mono text-fg">{picked}</span>: logs, timeline and events show only this step.</span>
          <button type="button" className={ghostButton} onClick={() => onPick(null)}>Show all</button>
        </p>
      )}
      {focus && <StepPanel questId={data.id} step={focus} now={now} running={isQuestLive(data)} finished={finished} />}
    </Collapsible>
  );
}
