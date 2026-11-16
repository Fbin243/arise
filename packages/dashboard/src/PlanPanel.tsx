import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type PlanQuestion, type QuestDetail } from "./api";

const CUSTOM = "custom";

interface Pick {
  choice: string;
  custom: string;
}

function initialPicks(questions: PlanQuestion[]): Record<number, Pick> {
  return Object.fromEntries(questions.map((q) => [q.number, { choice: q.recommended ?? q.options[0]?.key ?? CUSTOM, custom: "" }]));
}

function composeAnswers(questions: PlanQuestion[], picks: Record<number, Pick>): string {
  return questions
    .map((q) => {
      const pick = picks[q.number];
      if (pick === undefined) return "";
      return pick.choice === CUSTOM ? `${q.number}:${pick.custom.trim()}` : `${q.number}${pick.choice}`;
    })
    .join("; ");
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
  const [picks, setPicks] = useState(() => initialPicks(questions));
  const complete = questions.every((q) => {
    const pick = picks[q.number];
    return pick !== undefined && (pick.choice !== CUSTOM || pick.custom.trim() !== "");
  });
  const update = (n: number, patch: Partial<Pick>) =>
    setPicks((prev) => ({ ...prev, [n]: { choice: CUSTOM, custom: "", ...prev[n], ...patch } }));
  return (
    <div className="questions">
      {questions.map((q) => (
        <fieldset key={q.number}>
          <legend>
            {q.number}. {q.text}
          </legend>
          {q.options.map((o) => (
            <label key={o.key}>
              <input
                type="radio"
                name={`q${q.number}`}
                checked={picks[q.number]?.choice === o.key}
                onChange={() => update(q.number, { choice: o.key })}
              />
              {o.key}) {o.label}
              {q.recommended === o.key ? " (recommended)" : ""}
            </label>
          ))}
          <label>
            <input
              type="radio"
              name={`q${q.number}`}
              checked={picks[q.number]?.choice === CUSTOM}
              onChange={() => update(q.number, { choice: CUSTOM })}
            />
            Type your own answer
          </label>
          {picks[q.number]?.choice === CUSTOM && (
            <input
              className="custom"
              value={picks[q.number]?.custom ?? ""}
              onChange={(e) => update(q.number, { choice: CUSTOM, custom: e.target.value })}
              placeholder="Your answer"
            />
          )}
        </fieldset>
      ))}
      <button className="primary" disabled={!complete || pending} onClick={() => onSubmit(composeAnswers(questions, picks))}>
        Send answers
      </button>
    </div>
  );
}

export function PlanPanel({ data }: { data: QuestDetail }) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const done = () => {
    setText("");
    void qc.invalidateQueries();
  };
  const answer = useMutation({ mutationFn: (answers: string) => api.answer(data.id, answers), onSuccess: done });
  const feedback = useMutation({ mutationFn: () => api.feedback(data.id, text), onSuccess: done });
  if (data.planState === "asking") {
    return (
      <section className="plan">
        <h3>Bellion asks (round {data.questionRounds})</h3>
        {data.questions.length > 0 ? (
          <QuestionForm
            key={data.questionRounds}
            questions={data.questions}
            onSubmit={(a) => answer.mutate(a)}
            pending={answer.isPending}
          />
        ) : (
          <>
            <pre>{data.pendingQuestions}</pre>
            <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Your answers" />
            <button className="primary" disabled={text.trim() === ""} onClick={() => answer.mutate(text)}>
              Send answers
            </button>
          </>
        )}
        <div className="actions">
          <button onClick={() => answer.mutate("yes all")}>Accept recommendations</button>
        </div>
        {answer.error && <span className="reason">{answer.error.message}</span>}
      </section>
    );
  }
  if (data.planState === "approval") {
    return (
      <section className="plan">
        <h3>Proposed plan (revision {data.revisionRounds})</h3>
        <pre>{data.planText}</pre>
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Request changes to the plan…" />
        <div className="actions">
          <button disabled={text.trim() === ""} onClick={() => feedback.mutate()}>
            Request changes
          </button>
        </div>
        {feedback.error && <span className="reason">{feedback.error.message}</span>}
      </section>
    );
  }
  return null;
}
