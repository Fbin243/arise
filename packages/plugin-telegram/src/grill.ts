import { InlineKeyboard } from "grammy";
import { parseQuestions, type Question } from "@arise/core";
import { escapeHtml } from "./live.js";
import { markdownToHtml } from "./markdown.js";

export interface GrillState {
  questId: string;
  questions: Question[];
  picks: Map<number, string>;
  custom: Map<number, string>;
  messages: Map<number, number>;
}

export interface GrillLabels {
  accept: string;
  stop: string;
  custom: string;
  recommended: string;
}

const BUTTON_MAX = 56;

export function startGrill(questId: string, body: string): GrillState | undefined {
  const questions = parseQuestions(body).filter((q) => q.options.length > 0);
  if (questions.length === 0) return undefined;
  return { questId, questions, picks: new Map(), custom: new Map(), messages: new Map() };
}

export function isAnswered(state: GrillState, q: Question): boolean {
  return state.picks.has(q.number) || state.custom.has(q.number);
}

export function nextQuestion(state: GrillState): Question | undefined {
  return state.questions.find((q) => !isAnswered(state, q));
}

export function questionText(state: GrillState, q: Question, labels: GrillLabels): string {
  const options = q.options
    .map(
      (o) => `<b>${escapeHtml(o.key)}</b>) ${markdownToHtml(o.label)}${q.recommended === o.key ? ` ⭐ <i>${labels.recommended}</i>` : ""}`,
    )
    .join("\n");
  return `<b>Q${String(q.number)}/${String(state.questions.length)}</b> ${markdownToHtml(q.text)}\n\n${options}`;
}

export function answerLabel(state: GrillState, q: Question): string {
  const custom = state.custom.get(q.number);
  if (custom !== undefined) return custom;
  const key = state.picks.get(q.number);
  const option = q.options.find((o) => o.key === key);
  return option === undefined ? "" : `${option.key}) ${option.label}`;
}

export function answeredText(state: GrillState, q: Question): string {
  return `✅ <b>Q${String(q.number)}/${String(state.questions.length)}</b> ${markdownToHtml(q.text)}\n→ ${markdownToHtml(answerLabel(state, q))}`;
}

export function questionKeyboard(id8: string, state: GrillState, q: Question, labels: GrillLabels): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const o of q.options) {
    const star = q.recommended === o.key ? " ⭐" : "";
    kb.text(`${o.key}) ${o.label}`.slice(0, BUTTON_MAX) + star, `qa:${id8}:${String(q.number)}:${o.key}`).row();
  }
  kb.text(`✍️ ${labels.custom}`, `qa:${id8}:${String(q.number)}:*`).row();
  kb.text(labels.accept, `act:accept:${state.questId}`).text(labels.stop, `act:stop:${state.questId}`);
  return kb;
}

export function shorthand(state: GrillState): string {
  const parts: string[] = [];
  for (const q of state.questions) {
    const custom = state.custom.get(q.number);
    const pick = state.picks.get(q.number);
    if (custom !== undefined) parts.push(`${String(q.number)}: ${custom}`);
    else if (pick !== undefined) parts.push(`${String(q.number)}${pick}`);
  }
  return parts.length === 0 ? "yes all" : parts.join("; ");
}
