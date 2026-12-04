import { useState, type ReactNode } from "react";
import { ActionLabel, Icon } from "./Icon";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, problemsOf } from "../api";
import type { QuestStep } from "../api";
import { formatDuration } from "../lanes";
import { limitNote } from "../progress";
import { Badge, type BadgeTone } from "./Badge";
import { useToast } from "./Toast";
import { button, dangerButton, ghostButton, muted, panelHeader } from "../ui";
import { PromptArea } from "./PromptArea";
import { StepOutput } from "./StepOutput";
import { Markdown } from "./Markdown";

const tone: Record<QuestStep["status"], BadgeTone> = {
  pending: "neutral",
  running: "accent",
  success: "ok",
  fail: "bad",
  revise: "warn",
  wait: "warn",
  halted: "bad",
  timeout: "bad",
};

interface Props {
  questId: string;
  step: QuestStep;
  now: number;
  running: boolean;
  finished: boolean;
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      <dt className={muted}>{name}</dt>
      <dd>{children}</dd>
    </>
  );
}

function StepFacts({ step, limit }: { step: Props["step"]; limit: string | null }) {
  const looped = step.loops.fail > 0 || step.loops.revise > 0 || step.loops.timeout > 0;
  return (
    <dl className="my-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 font-mono text-2xs text-muted">
      <Fact name="attempts">{step.attempts}</Fact>
      {step.retries > 0 && <Fact name="transient retries">{step.retries}</Fact>}
      {step.resumes > 0 && <Fact name="auto resumes">{step.resumes}</Fact>}
      {looped && (
        <Fact name="loops">
          fail {step.loops.fail} · revise {step.loops.revise} · timeout {step.loops.timeout}
        </Fact>
      )}
      {limit && <Fact name="time">{limit}</Fact>}
      {step.needs.length > 0 && <Fact name="after">{step.needs.join(", ")}</Fact>}
    </dl>
  );
}

type Mode = "skip" | "goto" | null;

export function StepPanel({ questId, step, now, running, finished }: Props) {
  const qc = useQueryClient();
  const toast = useToast();
  const [mode, setMode] = useState<Mode>(null);
  const [text, setText] = useState("");
  const done = () => {
    setMode(null);
    setText("");
    void qc.invalidateQueries();
  };
  const fail = (err: Error) => toast.push("error", problemsOf(err).join("; "));
  const retry = useMutation({ mutationFn: () => api.retryStep(questId, step.id), onSuccess: done, onError: fail });
  const skip = useMutation({ mutationFn: () => api.skipStep(questId, step.id, text), onSuccess: done, onError: fail });
  const go = useMutation({ mutationFn: () => api.gotoStep(questId, step.id, text), onSuccess: done, onError: fail });
  const interrupt = useMutation({ mutationFn: () => api.interrupt(questId), onSuccess: done, onError: fail });
  const limit = limitNote(step, now, formatDuration);
  const locked = finished || running;
  return (
    <details className="group mt-3 border border-line bg-panel p-3" open aria-label={`Step ${step.id}`}>
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 text-md select-none [&::-webkit-details-marker]:hidden">
        <Icon name="right" className="transition-transform duration-150 group-open:rotate-90" />
        <span className="font-medium">{step.id}</span>
        <Badge tone={tone[step.status]}>{step.status}</Badge>
        {step.kind && <span className="font-mono text-2xs text-muted">{step.kind}</span>}
        {step.bot && <Badge tone="accent">{step.bot}</Badge>}
      </summary>
      <StepFacts step={step} limit={limit} />
      {step.detail && <div className="mb-2"><Markdown text={step.detail} /></div>}
      {step.outputFile && <StepOutput key={`${questId}:${step.id}:${step.outputFile.reference}`} questId={questId} stepId={step.id} reference={step.outputFile.reference} />}
      {step.kind !== null && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={button} disabled={locked || retry.isPending} onClick={() => retry.mutate()}>
            <ActionLabel icon="refresh" label="Retry step" />
          </button>
          <button
            type="button"
            className={ghostButton}
            disabled={locked}
            aria-pressed={mode === "skip"}
            onClick={() => setMode(mode === "skip" ? null : "skip")}
          >
            <ActionLabel icon="skip" label="Skip" />
          </button>
          <button
            type="button"
            className={ghostButton}
            disabled={finished}
            title={running ? "Stops the current work and continues from this step" : undefined}
            aria-pressed={mode === "goto"}
            onClick={() => setMode(mode === "goto" ? null : "goto")}
          >
            <ActionLabel icon="forward" label="Go to here" />
          </button>
          {running && !finished && (
            <button type="button" className={dangerButton} disabled={interrupt.isPending} onClick={() => interrupt.mutate()}>
              <ActionLabel icon="stop" label="Interrupt" />
            </button>
          )}
        </div>
      )}
      {mode !== null && (
        <form
          className={`${panelHeader} static mx-0 mt-2 flex items-end gap-2 border border-line bg-bg px-2 py-2`}
          onSubmit={(ev) => {
            ev.preventDefault();
            if (mode === "skip") skip.mutate();
            else go.mutate();
          }}
        >
          <PromptArea
            className="flex-1"
            value={text}
            onChange={setText}
            placeholder={mode === "skip" ? "Why it is skipped (recorded on the timeline)" : "Guidance for the step (optional)"}
            label={mode === "skip" ? "Skip reason" : "Guidance"}
          />
          <button type="submit" className={button} disabled={skip.isPending || go.isPending}>
            <ActionLabel icon={mode === "skip" ? "check" : "reset"} label={mode === "skip" ? "Mark successful" : "Reset and continue"} showLabel />
          </button>
        </form>
      )}
    </details>
  );
}
