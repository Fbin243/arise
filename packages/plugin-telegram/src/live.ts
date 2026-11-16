import { InlineKeyboard } from "grammy";
import type { ActivityLine } from "@arise/core";

export interface LiveState {
  head: string;
  lines: string[];
  page: number;
  working: boolean;
  agent: string;
}

const LINE_PREFIX: Record<ActivityLine["kind"], string> = {
  tool: ">",
  result: "✓",
  error: "✗",
  reasoning: "💭",
  step: "·",
  text: "-",
};

export function formatLiveLine(line: ActivityLine): string {
  return `${line.agent} ${LINE_PREFIX[line.kind]} ${line.text.replace(/\s+/g, " ")}`;
}

function workingLabel(state: LiveState, locale: string): string {
  if (!state.working) return "";
  const agent = escapeHtml(state.agent === "" ? "agent" : state.agent);
  return locale === "vi" ? `⏳ <b>${agent}</b> đang làm việc…` : `⏳ <b>${agent}</b> is working…`;
}

export const PAGE_SIZE = 8;
const FIT = 3900;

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

const BAD = /fail|error|penalty|reject|conflict|interrupt/;
const GOOD = /pass|approv|merged|cleared|done|ready|green/;

function eventIcon(kind: string): string {
  if (BAD.test(kind)) return "🔴";
  if (GOOD.test(kind)) return "🟢";
  if (kind.startsWith("agent:")) return "🤖";
  return "🔹";
}

export function renderHead(head: string, dropEvents = 0, working = ""): string {
  const [title = "", status = "", ...all] = head.split("\n");
  const events = all.slice(Math.min(dropEvents, Math.max(0, all.length - 1)));
  const rows = events.map((line) => {
    const at = line.indexOf(": ");
    if (at < 0) return escapeHtml(line);
    const kind = line.slice(0, at);
    return `${eventIcon(kind)} <code>${escapeHtml(kind)}</code> ${escapeHtml(line.slice(at + 2))}`;
  });
  const top = [`<b>${escapeHtml(title)}</b>`, working, status === "" ? "" : `📊 <i>${escapeHtml(status)}</i>`].filter((l) => l !== "");
  return [...top, ...(rows.length === 0 ? [] : ["━━━━━━━━━━━━━━", ...rows])].join("\n");
}

function liveBlock(shown: string[], page: number, pages: number, working: boolean): string {
  if (shown.length === 0) return "";
  const tag = working ? "<blockquote>" : "<blockquote expandable>";
  return `\n\n<b>live</b> ${String(page + 1)}/${String(pages)}\n${tag}${escapeHtml(shown.join("\n"))}</blockquote>`;
}

export function renderProgress(id8: string, state: LiveState, locale = "en"): { text: string; keyboard: InlineKeyboard } {
  const pages = pageCount(state.lines.length);
  const page = clampPage(state);
  const all = pageLines(state);
  let skipLive = 0;
  let skipHead = 0;
  const label = workingLabel(state, locale);
  let text = `${renderHead(state.head, 0, label)}${liveBlock(all, page, pages, state.working)}`;
  while (text.length > FIT && (skipLive < all.length - 1 || skipHead < state.head.split("\n").length - 3)) {
    if (skipLive < all.length - 1) skipLive += 1;
    else skipHead += 1;
    text = `${renderHead(state.head, skipHead, label)}${liveBlock(all.slice(skipLive), page, pages, state.working)}`;
  }
  const keyboard = new InlineKeyboard();
  if (page < pages - 1) keyboard.text("◀", `pg:${id8}:older`);
  if (page > 0) keyboard.text("▶", `pg:${id8}:newer`);
  if (state.lines.length > 0) keyboard.text("📄 logs", `lg:${id8}`);
  return { text, keyboard };
}
