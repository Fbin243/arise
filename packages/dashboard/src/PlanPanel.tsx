import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type PlanQuestion, type QuestDetail } from "./api";

interface Answer {
  part: string;
  label: string;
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
  const [custom, setCustom] = useState("");
  const [typing, setTyping] = useState(false);
  const current = questions.find((q) => answers[q.number] === undefined);
  const record = (q: PlanQuestion, answer: Answer) => {
    const next = { ...answers, [q.number]: answer };
    setAnswers(next);
    setCustom("");
    setTyping(false);
    if (questions.every((item) => next[item.number] !== undefined)) {
      onSubmit(questions.map((item) => next[item.number]?.part ?? "").join("; "));
    }
  };
  return (
    <div className="questions">
      {questions.map((q) => {
        const answer = answers[q.number];
        if (answer === undefined && q !== current) return null;
        return (
          <fieldset key={q.number} className={answer === undefined ? "current" : "done"}>
            <legend>
              {answer === undefined ? "" : "✅ "}Q{q.number}/{questions.length} {q.text}
            </legend>
            {answer !== undefined && <div className="answer">→ {answer.label}</div>}
            {answer === undefined &&
              q.options.map((o) => (
                <button
                  key={o.key}
                  className="option"
                  disabled={pending}
                  onClick={() => record(q, { part: `${q.number}${o.key}`, label: `${o.key}) ${o.label}` })}
                >
                  {o.key}) {o.label}
                  {q.recommended === o.key ? " ⭐ recommended" : ""}
                </button>
              ))}
            {answer === undefined && !typing && (
              <button className="option" disabled={pending} onClick={() => setTyping(true)}>
                ✍️ Type your own answer
              </button>
            )}
            {answer === undefined && typing && (
              <div className="custom-row">
                <input className="custom" autoFocus value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Your answer" />
                <button
                  className="primary"
                  disabled={custom.trim() === "" || pending}
                  onClick={() => record(q, { part: `${q.number}: ${custom.trim()}`, label: custom.trim() })}
                >
                  OK
                </button>
              </div>
            )}
          </fieldset>
        );
      })}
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
