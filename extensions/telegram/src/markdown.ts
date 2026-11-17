import { escapeHtml } from "./live.js";

const FENCE = /```([\w+-]*)[^\n]*\n?([\s\S]*?)```/g;
const CODE_SPAN = /(`[^`\n]+`)/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*)$/;
const QUOTE = /^>\s?(.*)$/;
const BULLET = /^(\s*)[-*+]\s+/;

function formatPlain(text: string): string {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/__(.+?)__/g, "<b>$1</b>")
    .replace(/~~(.+?)~~/g, "<s>$1</s>")
    .replace(/\|\|(.+?)\|\|/g, "<tg-spoiler>$1</tg-spoiler>")
    .replace(/(^|[^\w*])\*([^*\s][^*]*?)\*(?![\w*])/g, "$1<i>$2</i>")
    .replace(/(^|[^\w_])_([^_\s][^_]*?)_(?![\w_])/g, "$1<i>$2</i>")
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s"]+)\)/g, '<a href="$2">$1</a>');
}

function formatLine(line: string): string {
  const heading = HEADING.exec(line);
  const source = heading === null ? line.replace(BULLET, "$1• ") : (heading[2] ?? "");
  const html = source
    .split(CODE_SPAN)
    .map((part, index) => (index % 2 === 1 ? `<code>${escapeHtml(part.slice(1, -1))}</code>` : formatPlain(part)))
    .join("");
  return heading === null ? html : `${(heading[1] ?? "").length <= 2 ? "🔷" : "▪️"} <b>${html}</b>`;
}

function formatInline(text: string): string {
  const out: string[] = [];
  let quote: string[] = [];
  const flush = () => {
    if (quote.length > 0) out.push(`<blockquote>${quote.join("\n")}</blockquote>`);
    quote = [];
  };
  for (const line of text.split("\n")) {
    const match = QUOTE.exec(line);
    if (match === null) {
      flush();
      out.push(formatLine(line));
    } else {
      quote.push(formatLine(match[1] ?? ""));
    }
  }
  flush();
  return out.join("\n");
}

export function markdownToHtml(text: string): string {
  const parts: string[] = [];
  let last = 0;
  for (const match of text.matchAll(FENCE)) {
    parts.push(formatInline(text.slice(last, match.index)));
    const body = escapeHtml((match[2] ?? "").replace(/\n$/, ""));
    const lang = match[1] ?? "";
    parts.push(lang === "" ? `<pre>${body}</pre>` : `<pre><code class="language-${lang}">${body}</code></pre>`);
    last = match.index + match[0].length;
  }
  parts.push(formatInline(text.slice(last)));
  return parts.join("");
}
