import { InlineKeyboard } from "grammy";

export interface LiveState {
  head: string;
  lines: string[];
  page: number;
}

export const PAGE_SIZE = 8;
const HEAD_MAX = 1500;

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function pageCount(total: number): number {
  return Math.max(1, Math.ceil(total / PAGE_SIZE));
}

export function clampPage(state: LiveState): number {
  return Math.min(Math.max(state.page, 0), pageCount(state.lines.length) - 1);
}

export function pageLines(state: LiveState): string[] {
  const end = state.lines.length - clampPage(state) * PAGE_SIZE;
  return state.lines.slice(Math.max(0, end - PAGE_SIZE), end);
}

export function renderProgress(id8: string, state: LiveState): { text: string; keyboard: InlineKeyboard } {
  const pages = pageCount(state.lines.length);
  const page = clampPage(state);
  const shown = pageLines(state);
  const live =
    shown.length === 0
      ? ""
      : `\n\n<b>live</b> ${String(page + 1)}/${String(pages)}\n<blockquote expandable>${escapeHtml(shown.join("\n"))}</blockquote>`;
  const keyboard = new InlineKeyboard();
  if (page < pages - 1) keyboard.text("◀", `pg:${id8}:older`);
  if (page > 0) keyboard.text("▶", `pg:${id8}:newer`);
  if (state.lines.length > 0) keyboard.text("📄 logs", `lg:${id8}`);
  return { text: `${escapeHtml(state.head.slice(0, HEAD_MAX))}${live}`, keyboard };
}
