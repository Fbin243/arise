import { useState } from "react";
import type { QuestDetail } from "../api";
import { formatDuration } from "../lanes";
import { currentStep, pauseNote } from "../progress";
import { Stepper } from "../pages/QuestBoard";
import { reason } from "../ui";
import { Collapsible } from "./Collapsible";
import { QuestDag } from "./QuestDag";
import { StepPanel } from "./StepPanel";

export function QuestProgress({ data, now }: { data: QuestDetail; now: number }) {
  const [picked, setPicked] = useState<string | null>(null);
  const known = data.steps.filter((s) => s.kind !== null);
  if (known.length === 0) return <Stepper stage={data.stage} progress={data.progress} />;
  const focus = known.find((s) => s.id === picked) ?? currentStep(known);
  const finished = data.stage === "done" || data.stage === "failed";
  return (
    <Collapsible title="Progress">
      {data.pause && <p className={`${reason} mb-3 border-warn bg-warn/8 text-warn`}>{pauseNote(data.pause, now, formatDuration)}</p>}
      <QuestDag steps={data.steps} now={now} selected={focus?.id ?? null} onSelect={setPicked} />
      {focus && <StepPanel questId={data.id} step={focus} now={now} running={data.activity === "active"} finished={finished} />}
    </Collapsible>
  );
}
