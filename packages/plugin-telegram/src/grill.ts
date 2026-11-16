import { InlineKeyboard } from "grammy";
import { parseQuestions, type Question } from "@arise/core";

export interface GrillState {
  questId: string;
  questions: Question[];
  picks: Map<number, string>;
  custom: Map<number, string>;
  messageId?: number;
}

export interface GrillLabels {
  send: string;
  accept: string;
  stop: string;
}

export function startGrill(questId: string, body: string): GrillState | undefined {
  const questions = parseQuestions(body).filter((q) => q.options.length > 0);
  if (questions.length === 0) return undefined;
  return { questId, questions, picks: new Map(), custom: new Map() };
}

export function grillKeyboard(id8: string, state: GrillState, labels: GrillLabels): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const q of state.questions) {
    const chosen = state.custom.has(q.number) ? "*" : (state.picks.get(q.number) ?? q.recommended ?? "");
    for (const o of q.options) {
      const mark = chosen === o.key ? "✅" : "";
      const star = q.recommended === o.key ? "★" : "";
      kb.text(`${mark}${String(q.number)}${o.key}${star}`, `qa:${id8}:${String(q.number)}:${o.key}`);
    }
    kb.text(`${state.custom.has(q.number) ? "✅" : ""}${String(q.number)}✍️`, `qa:${id8}:${String(q.number)}:*`).row();
  }
  kb.text(labels.send, `qs:${id8}`).text(labels.accept, `act:accept:${state.questId}`).text(labels.stop, `act:stop:${state.questId}`);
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
