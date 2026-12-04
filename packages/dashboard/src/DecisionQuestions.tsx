import { useState } from "react";
import type { PlanQuestion, PlanView } from "./api";
import { ActionLabel } from "./components/Icon";
import { Markdown } from "./components/Markdown";
import { field, option, primaryButton, questionSet } from "./ui";

interface Answer {
  part: string;
  label: string;
}

function focusAnswer(input: HTMLInputElement | null) {
  input?.focus();
}

function CustomAnswer({ pending, onSubmit }: { pending: boolean; onSubmit: (value: string) => void }) {
  const [custom, setCustom] = useState("");
  return (
    <div className="mt-1.5 flex flex-wrap gap-2">
      <input
        ref={focusAnswer}
        className={`${field} min-w-0 flex-1`}
        disabled={pending}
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

function Recommendation({ question }: { question: PlanQuestion }) {
  const option = question.options.find((item) => item.key === question.recommended);
  const text = option?.label ?? question.recommended;
  if (!text) return null;
  return <p className="py-1 text-sm text-muted">Recommended: {text}</p>;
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
  const payload = (items: Record<number, Answer>) => questions.map((item) => items[item.number]?.part ?? "").join("; ");
  const record = (q: PlanQuestion, answer: Answer) => {
    const next = { ...answers, [q.number]: answer };
    setAnswers(next);
    setTyping(false);
    if (questions.every((item) => next[item.number] !== undefined)) {
      onSubmit(payload(next));
    }
  };
  return (
    <div>
      {questions.map((q) => {
        const answer = answers[q.number];
        const isCurrent = q === current;
        const hasRecommendedOption = q.options.some((item) => item.key === q.recommended);
        return (
          <fieldset key={q.number} className={`${questionSet} min-w-0 ${answer === undefined ? "" : "opacity-75"}`}>
            <legend className="px-1.5 font-medium wrap-anywhere">
              <span className="mr-2 font-mono text-xs text-warn">
                Q{q.number}/{questions.length}
              </span>
              {q.text}
            </legend>
            {answer !== undefined && (
              <div className="flex items-baseline gap-2 py-1 text-ok">
                <span className="font-display text-3xs font-semibold tracking-[0.16em] uppercase">Answered</span>
                <span className="min-w-0 wrap-anywhere">{answer.label}</span>
              </div>
            )}
            {isCurrent &&
              q.options.map((o) => (
                <button
                  key={o.key}
                  type="button"
                  className={`${option} wrap-anywhere`}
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
            {(!isCurrent || !hasRecommendedOption) && <Recommendation question={q} />}
            {isCurrent && !typing && (
              <button type="button" className={option} disabled={pending} onClick={() => setTyping(true)}>
                <ActionLabel icon="edit" label="Type your own answer" showLabel />
              </button>
            )}
            {isCurrent && typing && (
              <CustomAnswer pending={pending} onSubmit={(value) => record(q, { part: `${q.number}: ${value}`, label: value })} />
            )}
          </fieldset>
        );
      })}
      {current === undefined && <SendAnswers disabled={pending} onClick={() => onSubmit(payload(answers))} />}
    </div>
  );
}

function SendAnswers({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" className={primaryButton} disabled={disabled} onClick={onClick}>
      <ActionLabel icon="send" label="Send answers" showLabel />
    </button>
  );
}

function FreeformAnswers({ text: questions, pending, onSubmit }: { text: string | null; pending: boolean; onSubmit: (text: string) => void }) {
  const [text, setText] = useState("");
  return (
    <div className="flex flex-col gap-2">
      <div aria-label="Open questions" className="border border-line bg-bg p-2.5 text-sm wrap-anywhere"><Markdown text={questions?.trim() ? questions : "No question details were supplied."} /></div>
      <textarea
        className={`${field} min-h-18 w-full`}
        value={text}
        disabled={pending}
        onChange={(e) => setText(e.target.value)}
        placeholder="Your answers"
        aria-label="Your answers"
      />
      <SendAnswers disabled={text.trim() === "" || pending} onClick={() => onSubmit(text)} />
    </div>
  );
}

export function DecisionQuestions({ plan, pending, onSubmit }: { plan: PlanView; pending: boolean; onSubmit: (text: string) => void }) {
  if (plan.questions.length > 0) return <QuestionForm questions={plan.questions} pending={pending} onSubmit={onSubmit} />;
  return <FreeformAnswers text={plan.pendingQuestions} pending={pending} onSubmit={onSubmit} />;
}
