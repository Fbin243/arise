const regexPreceders = new Set(["(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "<", ">", "~", "^"]);
const regexKeywords = new Set(["return", "typeof", "case", "do", "else", "in", "of", "new", "delete", "void", "throw", "yield", "await"]);

export interface Comment {
  line: number;
  text: string;
}

export function lineAt(src: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (src[i] === "\n") line++;
  }
  return line;
}

function skipString(src: string, start: number, quote: string): number {
  let i = start + 1;
  while (i < src.length && src[i] !== quote) {
    if (src[i] === "\\") i++;
    i++;
  }
  return i + 1;
}

function skipRegex(src: string, start: number): number {
  let i = start + 1;
  let inClass = false;
  while (i < src.length && src[i] !== "\n") {
    const ch = src[i];
    if (ch === "\\") i++;
    else if (ch === "[") inClass = true;
    else if (ch === "]") inClass = false;
    else if (ch === "/" && !inClass) break;
    i++;
  }
  i++;
  while (i < src.length && /[a-z]/i.test(src[i] ?? "")) i++;
  return i;
}

function previousWord(src: string, end: number): string {
  let i = end;
  while (i > 0 && /[\w$]/.test(src[i - 1] ?? "")) i--;
  return src.slice(i, end);
}

function regexAllowed(src: string, index: number): boolean {
  let i = index - 1;
  while (i >= 0 && /\s/.test(src[i] ?? "")) i--;
  if (i < 0) return true;
  const ch = src[i] ?? "";
  if (regexPreceders.has(ch)) return true;
  if (/[\w$]/.test(ch)) return regexKeywords.has(previousWord(src, i + 1));
  return false;
}

interface Lexer {
  src: string;
  comments: Comment[];
  templateDepth: number[];
  braces: number;
}

function takeComment(lx: Lexer, i: number, terminator: string): number {
  const end = lx.src.indexOf(terminator, i + 2);
  const stop = end < 0 ? lx.src.length : end + (terminator === "\n" ? 0 : terminator.length);
  lx.comments.push({ line: lineAt(lx.src, i), text: lx.src.slice(i, stop) });
  return stop;
}

function closeBrace(lx: Lexer, i: number): number {
  if (lx.templateDepth.at(-1) === lx.braces) {
    lx.templateDepth.pop();
    return skipTemplate(lx, i + 1);
  }
  lx.braces--;
  return i + 1;
}

function step(lx: Lexer, i: number): number {
  const ch = lx.src[i] ?? "";
  const next = lx.src[i + 1];
  if (ch === "/" && next === "/") return takeComment(lx, i, "\n");
  if (ch === "/" && next === "*") return takeComment(lx, i, "*/");
  if (ch === "'" || ch === '"') return skipString(lx.src, i, ch);
  if (ch === "`") return skipTemplate(lx, i + 1);
  if (ch === "/" && regexAllowed(lx.src, i)) return skipRegex(lx.src, i);
  if (ch === "}") return closeBrace(lx, i);
  if (ch === "{") lx.braces++;
  return i + 1;
}

export function findComments(src: string): Comment[] {
  const lx: Lexer = { src, comments: [], templateDepth: [], braces: 0 };
  let i = src.startsWith("#!") ? src.indexOf("\n") : 0;
  if (i < 0) return lx.comments;
  while (i < src.length) i = step(lx, i);
  return lx.comments;
}

function skipTemplate(lx: Lexer, start: number): number {
  const src = lx.src;
  let i = start;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\\") i += 2;
    else if (ch === "`") return i + 1;
    else if (ch === "$" && src[i + 1] === "{") {
      lx.templateDepth.push(lx.braces);
      return i + 2;
    } else i++;
  }
  return i;
}

export function matchingParen(src: string, open: number): number {
  const lx: Lexer = { src, comments: [], templateDepth: [], braces: 0 };
  let depth = 0;
  let i = open;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "(") depth++;
    if (ch === ")") {
      depth--;
      if (depth === 0) return i;
    }
    i = step(lx, i);
  }
  return -1;
}
