import { type Question, parseQuestions } from "@arise/sdk/plugin";

export interface PlanView {
  state: string;
  text: string | null;
  pendingQuestions: string | null;
  questions: Question[];
  questionRounds: number;
  revisionRounds: number;
}

function str(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

function num(v: unknown): number {
  return typeof v === "number" ? v : 0;
}

export function planView(facts: Record<string, unknown>): PlanView | null {
  const state = str(facts["plan.state"]);
  if (state === null) return null;
  const asking = state === "asking" ? str(facts["plan.questions"]) : null;
  return {
    state,
    text: str(facts["plan.text"]),
    pendingQuestions: asking,
    questions: asking === null ? [] : parseQuestions(asking),
    questionRounds: num(facts["plan.questionRounds"]),
    revisionRounds: num(facts["plan.revisionRounds"]),
  };
}
