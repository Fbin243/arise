export type PlanReply = { kind: "research"; asks: string[] } | { kind: "questions"; body: string } | { kind: "plan"; body: string };

function after(text: string, marker: string): string | undefined {
  const lines = text.split("\n");
  const idx = lines.findIndex((l) => l.trim().toUpperCase().startsWith(marker));
  if (idx < 0) return undefined;
  const first = (lines[idx] ?? "").trim().slice(marker.length).trim();
  return [first, ...lines.slice(idx + 1)].join("\n").trim();
}

export function parsePlanReply(text: string): PlanReply {
  const asks = text
    .split("\n")
    .filter((l) => l.startsWith("RESEARCH:"))
    .map((l) => l.slice("RESEARCH:".length).trim());
  if (asks.length > 0) return { kind: "research", asks };
  const questions = after(text, "QUESTIONS:");
  if (questions !== undefined && questions !== "") return { kind: "questions", body: questions };
  return { kind: "plan", body: after(text, "PLAN:") ?? text.trim() };
}

export interface QuestionOption {
  key: string;
  label: string;
}

export interface Question {
  number: number;
  text: string;
  options: QuestionOption[];
  recommended: string | null;
}

const QUESTION_LINE = /^\s*(\d+)[.)]\s+(.*)$/;
const OPTION_LINE = /^\s*([A-Za-z])[.)]\s+(.*)$/;
const RECOMMENDED_LINE = /^\s*Recommended:\s*(.*)$/i;
const ANSWER_SEGMENT = /^(\d+)\s*(?:[:=]\s*(.+)|([A-Za-z]))$/;

function recommendedKey(options: QuestionOption[], recommended: string): string | null {
  const head = /^([A-Za-z])(?:[.):\s]|$)/.exec(recommended.trim())?.[1]?.toUpperCase();
  const byKey = options.find((o) => o.key === head);
  if (byKey !== undefined) return byKey.key;
  const byLabel = options.find((o) => o.label.toLowerCase() === recommended.trim().toLowerCase());
  return byLabel?.key ?? null;
}

export function parseQuestions(body: string): Question[] {
  const questions: Question[] = [];
  let current: Question | undefined;
  for (const line of body.split("\n")) {
    const q = QUESTION_LINE.exec(line);
    const o = OPTION_LINE.exec(line);
    const r = RECOMMENDED_LINE.exec(line);
    if (q !== null) {
      current = { number: Number(q[1]), text: q[2] ?? "", options: [], recommended: null };
      questions.push(current);
    } else if (current !== undefined && o !== null) {
      current.options.push({ key: (o[1] ?? "").toUpperCase(), label: (o[2] ?? "").trim() });
    } else if (current !== undefined && r !== null) {
      const raw = (r[1] ?? "").trim();
      current.recommended = recommendedKey(current.options, raw) ?? raw;
    } else if (current !== undefined && line.trim() !== "" && current.options.length === 0) {
      current.text = `${current.text} ${line.trim()}`;
    }
  }
  return questions;
}

function answerFor(question: Question, option: string | undefined, custom: string | undefined): string {
  if (custom !== undefined) return custom.trim();
  const key = (option ?? question.recommended ?? "").toUpperCase();
  const found = question.options.find((o) => o.key === key);
  return found?.label ?? question.recommended ?? "no preference";
}

export function expandAnswers(questions: Question[], input: string): string {
  const segments = input
    .split(/[;\n]/)
    .map((x) => x.trim())
    .filter((x) => x !== "");
  const matches = segments.map((x) => ANSWER_SEGMENT.exec(x));
  if (questions.length === 0 || segments.length === 0 || matches.some((m) => m === null)) return input;
  const chosen = new Map<number, { option?: string; custom?: string }>();
  for (const m of matches) {
    if (m === null) continue;
    chosen.set(Number(m[1]), { option: m[3], custom: m[2] });
  }
  return questions
    .map((q) => {
      const pick = chosen.get(q.number);
      return `${q.number}. ${q.text} -> ${answerFor(q, pick?.option, pick?.custom)}`;
    })
    .join("\n");
}

const FORMS = [
  "Reply in exactly one of two forms.",
  'Form 1, when you need user decisions: the first line is "QUESTIONS:" followed by numbered questions ("1. ..."). Under every question list 2 to 4 selectable options on their own lines ("A) ...", "B) ...") and end it with a line "Recommended: <option letter>". Never list a "type your own answer" option; the user interface always adds it.',
  'Form 2, when you are ready: the first line is "PLAN:" followed by a short summary of the agreed decisions and a detailed step-by-step implementation plan.',
  'To request research instead, reply with lines that each start with "RESEARCH:".',
].join("\n");

export function planningPrompt(mode: "grill" | "direct" | "auto", prompt: string): string {
  const style = {
    grill: "Read the code first, then ask at least one round of questions before planning.",
    auto: "Read the code first. Ask questions only when the task is ambiguous or has material trade-offs; otherwise reply with the plan.",
    direct: "Read the code first. Do not ask questions; reply with the plan.",
  }[mode];
  return `Plan this task for the repository in the working directory.\n${style}\n${FORMS}\n\nTask:\n${prompt}`;
}

export function finalizePrompt(): string {
  return `The question budget is used up. Reply now with Form 2 (PLAN:), stating the assumptions you made.`;
}
