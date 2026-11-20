import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, problemsOf } from "../api";
import type { QuestStep } from "../api-types";
import { formatDuration } from "../lanes";
import { limitNote } from "../progress";
import { Badge, type BadgeTone } from "./Badge";
import { useToast } from "./Toast";
import { button, dangerButton, field, ghostButton, muted, panelHeader } from "../ui";

const tone: Record<QuestStep["status"], BadgeTone> = {
  pending: "neutral",
  running: "accent",
  success: "ok",
  fail: "bad",
  changes: "warn",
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
        <svg
          aria-hidden="true"
          width="10"
          height="10"
          viewBox="0 0 10 10"
          className="shrink-0 transition-transform duration-150 group-open:rotate-90"
        >
          <path d="M3 1 L8 5 L3 9" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
        <span className="font-medium">{step.id}</span>
        <Badge tone={tone[step.status]}>{step.status}</Badge>
        {step.kind && <span className="font-mono text-2xs text-muted">{step.kind}</span>}
        {step.bot && <Badge tone="accent">{step.bot}</Badge>}
      </summary>
      <dl className="my-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 font-mono text-2xs text-muted">
        <dt className={muted}>attempts</dt>
        <dd>{step.attempts}</dd>
        {step.retries > 0 && (
          <>
            <dt className={muted}>transient retries</dt>
            <dd>{step.retries}</dd>
          </>
        )}
        {step.resumes > 0 && (
          <>
            <dt className={muted}>auto resumes</dt>
            <dd>{step.resumes}</dd>
          </>
        )}
        {(step.loops.fail > 0 || step.loops.changes > 0 || step.loops.timeout > 0) && (
          <>
            <dt className={muted}>loops</dt>
            <dd>
              fail {step.loops.fail} · changes {step.loops.changes} · timeout {step.loops.timeout}
            </dd>
          </>
        )}
        {limit && (
          <>
            <dt className={muted}>time</dt>
            <dd>{limit}</dd>
          </>
        )}
        {step.needs.length > 0 && (
          <>
            <dt className={muted}>after</dt>
            <dd>{step.needs.join(", ")}</dd>
          </>
        )}
      </dl>
      {step.detail && <p className="mb-2 text-xs wrap-anywhere whitespace-pre-wrap text-muted">{step.detail}</p>}
      {step.kind !== null && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={button} disabled={locked || retry.isPending} onClick={() => retry.mutate()}>
            Retry step
          </button>
          <button
            type="button"
            className={ghostButton}
            disabled={locked}
            aria-pressed={mode === "skip"}
            onClick={() => setMode(mode === "skip" ? null : "skip")}
          >
            Skip
          </button>
          <button
            type="button"
            className={ghostButton}
            disabled={locked}
            aria-pressed={mode === "goto"}
            onClick={() => setMode(mode === "goto" ? null : "goto")}
          >
            Go to here
          </button>
          {running && !finished && (
            <button type="button" className={dangerButton} disabled={interrupt.isPending} onClick={() => interrupt.mutate()}>
              Interrupt
            </button>
          )}
        </div>
      )}
      {mode !== null && (
        <form
          className={`${panelHeader} static mx-0 mt-2 flex items-center gap-2 border border-line bg-bg px-2 py-2`}
          onSubmit={(ev) => {
            ev.preventDefault();
            if (mode === "skip") skip.mutate();
            else go.mutate();
          }}
        >
          <input
            className={`${field} flex-1`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={mode === "skip" ? "Why it is skipped (recorded on the timeline)" : "Guidance for the step (optional)"}
            aria-label={mode === "skip" ? "Skip reason" : "Guidance"}
          />
          <button type="submit" className={button} disabled={skip.isPending || go.isPending}>
            {mode === "skip" ? "Mark successful" : "Reset and continue"}
          </button>
        </form>
      )}
    </details>
  );
}
