import { memo, useMemo, useRef } from "react";
import type { QuestStep } from "../api";
import { textFormat } from "../log-format";
import { transcriptIoLabel } from "../ui";
import { CodeBlock } from "./LogBlock";
import { useFindDocuments } from "../page-find-index";
import { StepOutput } from "./StepOutput";

export type IoStep = Pick<QuestStep, "id" | "input" | "outputs" | "detail" | "outputFile">;

export function hasStepIo(step: IoStep): boolean {
  return step.input !== null || step.outputs !== null || step.detail !== null || step.outputFile !== null;
}

function IoBlock({ label, text, document }: { label: string; text: string; document: string }) {
  const block = textFormat(text);
  return (
    <div>
      <div className={transcriptIoLabel}>{label}<span className="ml-2 font-normal normal-case text-dim">{block.kind === "text" ? "" : block.language}</span></div>
      <CodeBlock block={block} document={document} />
    </div>
  );
}

export const StepIo = memo(function StepIo({ questId, step, expanded = true, onExpand }: { questId: string; step: IoStep; expanded?: boolean; onExpand?: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const documents = useMemo(() => [
    { key: `step-io:${step.id}:input`, text: step.input ?? "" },
    { key: `step-io:${step.id}:output`, text: step.detail ?? "" },
    { key: `step-io:${step.id}:outputs`, text: step.outputs ?? "" },
  ], [step.id, step.input, step.detail, step.outputs]);
  useFindDocuments(root, documents, () => onExpand?.());
  return (
    <div ref={root} data-step-io={hasStepIo(step) ? step.id : undefined} className="ml-13 mr-3 min-w-0">
      {expanded && <>
      {step.input !== null && <IoBlock label="Input" text={step.input} document={`step-io:${step.id}:input`} />}
      {step.detail !== null && <IoBlock label="Output" text={step.detail} document={`step-io:${step.id}:output`} />}
      {step.outputs !== null && <IoBlock label="Outputs" text={step.outputs} document={`step-io:${step.id}:outputs`} />}
      {step.outputFile !== null && <StepOutput questId={questId} stepId={step.id} reference={step.outputFile.reference} />}
      </>}
    </div>
  );
});
