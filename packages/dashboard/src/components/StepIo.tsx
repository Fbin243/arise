import { memo } from "react";
import type { QuestStep } from "../api";
import { textFormat } from "../log-format";
import { transcriptIoLabel } from "../ui";
import { CodeBlock } from "./LogBlock";
import { Icon } from "./Icon";
import { StepOutput } from "./StepOutput";

export type IoStep = Pick<QuestStep, "id" | "input" | "outputs" | "detail" | "outputFile">;

export function hasStepIo(step: IoStep): boolean {
  return step.input !== null || step.outputs !== null || step.detail !== null || step.outputFile !== null;
}

function ioSummary(step: IoStep): string {
  const output = step.detail !== null || step.outputs !== null || step.outputFile !== null;
  if (step.input !== null && output) return "Input and output";
  return step.input !== null ? "Input" : "Output";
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

export const StepIo = memo(function StepIo({ questId, step }: { questId: string; step: IoStep }) {
  if (!hasStepIo(step)) return null;
  return (
    <details data-step-io={step.id} className="group ml-13 mr-3 min-w-0">
      <summary className="flex cursor-pointer list-none items-center gap-1 text-3xs text-muted select-none [&::-webkit-details-marker]:hidden">
        <Icon name="right" className="transition-transform duration-150 group-open:rotate-90" />
        {ioSummary(step)}
      </summary>
      {step.input !== null && <IoBlock label="Input" text={step.input} document={`step-io:${step.id}:input`} />}
      {step.detail !== null && <IoBlock label="Output" text={step.detail} document={`step-io:${step.id}:output`} />}
      {step.outputs !== null && <IoBlock label="Outputs" text={step.outputs} document={`step-io:${step.id}:outputs`} />}
      {step.outputFile !== null && <StepOutput questId={questId} stepId={step.id} reference={step.outputFile.reference} />}
    </details>
  );
});
