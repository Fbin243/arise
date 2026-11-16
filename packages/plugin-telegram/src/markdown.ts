import { escapeHtml } from "./live.js";

const FENCE = /```[^\n]*\n?([\s\S]*?)```/g;
const CODE_SPAN = /(`[^`\n]+`)/;
const HEADING = /^\s{0,3}#{1,6}\s+(.*)$/;
const BULLET = /^(\s*)[-*+]\s+/;

function formatPlain(text: string): string {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/__(.+?)__/g, "<b>$1</b>")
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s"]+)\)/g, '<a href="$2">$1</a>');
}

function formatLine(line: string): string {
  const heading = HEADING.exec(line);
  const source = heading === null ? line.replace(BULLET, "$1• ") : (heading[1] ?? "");
  const html = source
    .split(CODE_SPAN)
    .map((part, index) => (index % 2 === 1 ? `<code>${escapeHtml(part.slice(1, -1))}</code>` : formatPlain(part)))
    .join("");
  return heading === null ? html : `<b>${html}</b>`;
}

function formatInline(text: string): string {
  return text.split("\n").map(formatLine).join("\n");
}

export function markdownToHtml(text: string): string {
  const parts: string[] = [];
  let last = 0;
  for (const match of text.matchAll(FENCE)) {
    parts.push(formatInline(text.slice(last, match.index)));
    parts.push(`<pre>${escapeHtml((match[1] ?? "").replace(/\n$/, ""))}</pre>`);
    last = match.index + match[0].length;
  }
  parts.push(formatInline(text.slice(last)));
  return parts.join("");
}
