import { useMutation, useQueryClient } from "@tanstack/react-query";
import { memo, useId, useRef, useState } from "react";
import { api } from "./api";
import { ExternalLink } from "./components/ExternalLink";
import { ActionLabel } from "./components/Icon";
import { Markdown } from "./components/Markdown";
import type { Decision } from "./decision-context";
import { DecisionQuestions } from "./DecisionQuestions";
import { actions, button, field, ghostButton, planBox, planTitle, primaryButton, reason } from "./ui";

type Submission = { kind: "approve" | "reject" } | { kind: "answer" | "feedback"; text: string };
type Feedback = { draft: string; setDraft: (value: string) => void; clear: (submitted: string) => void };

function send(id: string, submission: Submission) {
  switch (submission.kind) {
    case "approve": return api.approve(id);
    case "reject": return api.reject(id);
    case "answer": return api.answer(id, submission.text);
    case "feedback": return api.feedback(id, submission.text);
  }
}

function useDecisionSubmission(id: string, clearFeedback: Feedback["clear"]) {
  const client = useQueryClient();
  const locked = useRef(false);
  const mutation = useMutation({
    mutationFn: (submission: Submission) => send(id, submission),
    onError: () => { locked.current = false; },
    onSuccess: async (_data, submission) => {
      if (submission.kind === "feedback") clearFeedback(submission.text);
      await Promise.all([
        client.invalidateQueries({ queryKey: ["quest", id] }),
        client.invalidateQueries({ queryKey: ["quests"] }),
        client.invalidateQueries({ queryKey: ["transcript", id] }),
        client.invalidateQueries({ queryKey: ["timeline", id] }),
        client.invalidateQueries({ queryKey: ["runtime-forms", id] }),
      ]);
    },
  });
  return {
    busy: mutation.isPending || mutation.isSuccess,
    status: mutation.status,
    error: mutation.error?.message,
    submit: (submission: Submission) => {
      if (locked.current) return;
      locked.current = true;
      mutation.mutate(submission);
    },
  };
}

const ReviewText = memo(function ReviewText({ text, raw }: { text: string; raw: boolean }) {
  if (text.trim() === "") return <p className="text-sm text-muted">No additional details were supplied.</p>;
  return raw ? <pre className="text-sm whitespace-pre-wrap wrap-anywhere">{text}</pre> : <Markdown text={text} />;
});

function ReviewTarget({ decision }: { decision: Decision }) {
  if (decision.kind === "pipeline") return <p className="mb-2 text-sm">Approve step <strong>{decision.step}</strong>.</p>;
  if (decision.kind === "plan") return null;
  if (decision.kind !== "pr") return null;
  const label = `PR #${decision.number}`;
  return (
    <div className="mb-2 text-sm">
      <p>Approve <ExternalLink href={decision.url}>{label}</ExternalLink> · {decision.target}</p>
      {decision.reason && <p className="whitespace-pre-wrap">{decision.reason}</p>}
    </div>
  );
}

type Controls = ReturnType<typeof useDecisionSubmission>;

function DecisionFooter({ decision, controls, feedback }: { decision: Decision; controls: Controls; feedback: Feedback }) {
  const rejectHint = useId();
  const approveHint = useId();
  return (
    <footer>
      {decision.kind === "plan" && (
        <textarea
          className={`${field} mt-2 h-18 max-h-[20dvh] w-full resize-y`}
          aria-label="Request changes to the plan"
          placeholder="Request changes to the plan"
          value={feedback.draft}
          disabled={controls.busy}
          onChange={(e) => feedback.setDraft(e.target.value)}
        />
      )}
      <div className={actions}>
        <button type="button" className={primaryButton} disabled={controls.busy}
          aria-describedby={decision.kind === "questions" ? approveHint : undefined}
          onClick={() => controls.submit(decision.kind === "questions" ? { kind: "answer", text: "yes all" } : { kind: "approve" })}>
          <ActionLabel icon="approve" label="Approve" showLabel />
        </button>
        <button type="button" className={ghostButton} aria-describedby={rejectHint} disabled={controls.busy}
          onClick={() => controls.submit({ kind: "reject" })}>
          <ActionLabel icon="close" label="Reject" showLabel />
        </button>
        {decision.kind === "plan" && (
          <button type="button" className={button} disabled={controls.busy || feedback.draft.trim() === ""}
            onClick={() => controls.submit({ kind: "feedback", text: feedback.draft })}>
            <ActionLabel icon="edit" label="Request changes" showLabel />
          </button>
        )}
      </div>
      <p className="mt-2 text-sm text-muted">
        {decision.kind === "questions" && <span id={approveHint}>Approve accepts the recommendations. </span>}
        <span id={rejectHint}>Reject stops the quest.</span>
      </p>
      <p role="status" className="text-sm text-muted">
        {controls.status === "pending" && "Submitting decision…"}
        {controls.status === "success" && "Decision submitted. Waiting for the quest to update…"}
      </p>
      {controls.error !== undefined && <p role="alert" className={`${reason} wrap-anywhere`}>{controls.error}</p>}
    </footer>
  );
}

function DecisionRequest({ id, decision, feedback }: { id: string; decision: Decision; feedback: Feedback }) {
  const headingId = useId();
  const controls = useDecisionSubmission(id, feedback.clear);
  const [raw, setRaw] = useState(false);
  return (
    <section className={`${planBox} min-w-0`} aria-labelledby={headingId}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 id={headingId} className={`${planTitle} wrap-anywhere`}>{decision.heading}</h3>
        {decision.kind === "plan" && (
          <button type="button"
            className={`${ghostButton} focus-visible:border-accent aria-pressed:border-accent aria-pressed:text-accent`}
            aria-pressed={raw} onClick={() => setRaw((previous) => !previous)}>
            Raw text
          </button>
        )}
      </div>
      <div role="region" aria-label={decision.kind === "plan" ? "Plan preview" : "Decision details"} tabIndex={0}
        className="min-w-0 max-w-full max-h-[min(50dvh,40rem)] overflow-y-auto wrap-anywhere border border-line bg-bg p-2.5 focus-visible:outline-accent [&_pre]:whitespace-pre-wrap">
        <ReviewTarget decision={decision} />
        {decision.kind === "questions"
          ? <DecisionQuestions plan={decision.plan} pending={controls.busy} onSubmit={(text) => controls.submit({ kind: "answer", text })} />
          : <ReviewText text={decision.text} raw={raw} />}
      </div>
      <DecisionFooter decision={decision} controls={controls} feedback={feedback} />
    </section>
  );
}

export function DecisionPanel({ id, decision }: { id: string; decision: Decision }) {
  const [draft, setDraft] = useState("");
  const clear = (submitted: string) => setDraft((current) => current === submitted ? "" : current);
  return <DecisionRequest key={`${id}:${decision.key}`} id={id} decision={decision} feedback={{ draft, setDraft, clear }} />;
}
