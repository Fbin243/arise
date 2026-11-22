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
    if (q !== null) {
      current = { number: Number(q[1]), text: q[2] ?? "", options: [], recommended: null };
      questions.push(current);
    } else if (current !== undefined) {
      extend(current, line);
    }
  }
  return questions;
}

function extend(current: Question, line: string): void {
  const o = OPTION_LINE.exec(line);
  const r = RECOMMENDED_LINE.exec(line);
  if (o !== null) {
    current.options.push({ key: (o[1] ?? "").toUpperCase(), label: (o[2] ?? "").trim() });
  } else if (r !== null) {
    const raw = (r[1] ?? "").trim();
    current.recommended = recommendedKey(current.options, raw) ?? raw;
  } else if (line.trim() !== "" && current.options.length === 0) {
    current.text = `${current.text} ${line.trim()}`;
  }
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
  const chosen = new Map<number, { option: string | undefined; custom: string | undefined }>();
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
