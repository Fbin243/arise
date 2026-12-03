import { useMutation, useQueryClient } from "@tanstack/react-query";
import { memo, useState } from "react";
import { api, type PlanQuestion, type QuestDetail } from "./api";
import { ActionLabel } from "./components/Icon";
import { Markdown } from "./components/Markdown";
import { actions, button, field, ghostButton, option, planBox, planPre, planTitle, primaryButton, questionSet, reason } from "./ui";

interface Answer {
  part: string;
  label: string;
}

function CustomAnswer({ pending, onSubmit }: { pending: boolean; onSubmit: (value: string) => void }) {
  const [custom, setCustom] = useState("");
  return (
    <div className="mt-1.5 flex gap-2">
      <input
        ref={(el) => el?.focus()}
        className={`${field} flex-1`}
        value={custom}
        onChange={(e) => setCustom(e.target.value)}
        placeholder="Your answer"
        aria-label="Your answer"
      />
      <button type="button" className={primaryButton} disabled={custom.trim() === "" || pending} onClick={() => onSubmit(custom.trim())}>
        <ActionLabel icon="check" label="OK" showLabel />
      </button>
    </div>
  );
}

function QuestionForm({
  questions,
  onSubmit,
  pending,
}: {
  questions: PlanQuestion[];
  onSubmit: (answers: string) => void;
  pending: boolean;
}) {
  const [answers, setAnswers] = useState<Record<number, Answer>>({});
  const [typing, setTyping] = useState(false);
  const current = questions.find((q) => answers[q.number] === undefined);
  const record = (q: PlanQuestion, answer: Answer) => {
    const next = { ...answers, [q.number]: answer };
    setAnswers(next);
    setTyping(false);
    if (questions.every((item) => next[item.number] !== undefined)) {
      onSubmit(questions.map((item) => next[item.number]?.part ?? "").join("; "));
    }
  };
  return (
    <div>
      {questions.map((q) => {
        const answer = answers[q.number];
        if (answer === undefined && q !== current) return null;
        return (
          <fieldset key={q.number} className={`${questionSet} ${answer === undefined ? "" : "opacity-75"}`}>
            <legend className="px-1.5 font-medium wrap-anywhere">
              <span className="mr-2 font-mono text-xs text-warn">
                Q{q.number}/{questions.length}
              </span>
              {q.text}
            </legend>
            {answer !== undefined && (
              <div className="flex items-baseline gap-2 py-1 text-ok">
                <span className="font-display text-3xs font-semibold tracking-[0.16em] uppercase">Answered</span>
                <span>{answer.label}</span>
              </div>
            )}
            {answer === undefined &&
              q.options.map((o) => (
                <button
                  key={o.key}
                  type="button"
                  className={option}
                  disabled={pending}
                  onClick={() => record(q, { part: `${q.number}${o.key}`, label: `${o.key}) ${o.label}` })}
                >
                  <span className="mr-2 font-mono text-accent">{o.key})</span>
                  {o.label}
                  {q.recommended === o.key && (
                    <span className="ml-2 border border-accent/50 px-1.5 font-display text-3xs font-semibold tracking-[0.12em] text-accent uppercase">
                      Recommended
                    </span>
                  )}
                </button>
              ))}
            {answer === undefined && !typing && (
              <button type="button" className={option} disabled={pending} onClick={() => setTyping(true)}>
                <ActionLabel icon="edit" label="Type your own answer" showLabel />
              </button>
            )}
            {answer === undefined && typing && (
              <CustomAnswer pending={pending} onSubmit={(value) => record(q, { part: `${q.number}: ${value}`, label: value })} />
            )}
          </fieldset>
        );
      })}
    </div>
  );
}

const PlanPreview = memo(function PlanPreview({ text, revision }: { text: string; revision: number }) {
  const [raw, setRaw] = useState(false);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className={planTitle}>Plan · revision {revision}</h3>
        <button
          type="button"
          className={`${ghostButton} focus-visible:border-accent aria-pressed:border-accent aria-pressed:text-accent`}
          aria-pressed={raw}
          onClick={() => setRaw((previous) => !previous)}
        >
          Raw text
        </button>
      </div>
      <div
        role="region"
        aria-label="Plan preview"
        tabIndex={0}
        className="min-w-0 max-w-full max-h-[min(60dvh,40rem)] overflow-y-auto border border-line bg-bg p-2.5 focus-visible:outline-accent"
      >
        {raw ? <pre className="text-sm whitespace-pre-wrap wrap-anywhere">{text}</pre> : <Markdown text={text} />}
      </div>
    </>
  );
});

export function PlanPanel({ data }: { data: QuestDetail }) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const done = () => {
    setText("");
    void qc.invalidateQueries();
  };
  const answer = useMutation({ mutationFn: (answers: string) => api.answer(data.id, answers), onSuccess: done });
  const feedback = useMutation({ mutationFn: () => api.feedback(data.id, text), onSuccess: done });
  const plan = data.plan;
  if (plan === null) return null;
  if (plan.state === "asking") {
    return (
      <section className={planBox}>
        <h3 className={`${planTitle} mb-3`}>Questions · round {plan.questionRounds}</h3>
        {plan.questions.length > 0 ? (
          <QuestionForm
            key={plan.questionRounds}
            questions={plan.questions}
            onSubmit={(a) => answer.mutate(a)}
            pending={answer.isPending}
          />
        ) : (
          <div className="flex flex-col gap-2">
            <pre className={planPre}>{plan.pendingQuestions}</pre>
            <textarea
              className={`${field} min-h-18 w-full`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Your answers"
              aria-label="Your answers"
            />
            <button type="button" className={primaryButton} disabled={text.trim() === ""} onClick={() => answer.mutate(text)}>
              <ActionLabel icon="send" label="Send answers" showLabel />
            </button>
          </div>
        )}
        <div className={actions}>
          <button type="button" className={button} onClick={() => answer.mutate("yes all")}>
            <ActionLabel icon="approve" label="Accept recommendations" showLabel />
          </button>
        </div>
        {answer.error && <span className={reason}>{answer.error.message}</span>}
      </section>
    );
  }
  if (plan.state === "approval") {
    return (
      <section className={`${planBox} min-w-0`}>
        <PlanPreview key={plan.revisionRounds} revision={plan.revisionRounds} text={plan.text ?? ""} />
        <textarea
          className={`${field} mt-2 min-h-18 w-full`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Request changes to the plan"
          aria-label="Request changes to the plan"
        />
        <div className={actions}>
          <button type="button" className={button} disabled={text.trim() === ""} onClick={() => feedback.mutate()}>
            <ActionLabel icon="edit" label="Request changes" showLabel />
          </button>
        </div>
        {feedback.error && <span className={reason}>{feedback.error.message}</span>}
      </section>
    );
  }
  return null;
}
