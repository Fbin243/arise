import { lineAt } from "./lexer.js";

export interface SymbolHit {
  term: string;
  line: number;
}

const gitTerms = ["git", "commit", "rebase", "worktree", "branch", "push"];
const migrationFiles = [/^packages\/core\/src\/migrations\.ts$/, /^packages\/core\/src\/store\/migrations\//];
const arrayReceivers = new Set(["workspace", "ws"]);
const identifier = /[A-Za-z_$][\w$]*/g;

function words(id: string): string[] {
  return id
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[\s_$]+/)
    .map((w) => w.toLowerCase());
}

function termOf(id: string): string | undefined {
  const parts = words(id);
  return gitTerms.find((t) => parts.some((w) => w === t || w === `${t}s` || w === `${t}es`));
}

function isArrayPush(src: string, index: number, id: string): boolean {
  if (id !== "push" || src[index - 1] !== ".") return false;
  const receiver = /([A-Za-z_$][\w$]*)$/.exec(src.slice(0, index - 1))?.[1] ?? "";
  return !arrayReceivers.has(receiver);
}

export function gitSymbolHits(file: string, src: string): SymbolHit[] {
  if (migrationFiles.some((pattern) => pattern.test(file))) return [];
  const out: SymbolHit[] = [];
  for (const match of src.matchAll(identifier)) {
    if (isArrayPush(src, match.index, match[0])) continue;
    const term = termOf(match[0]);
    if (term !== undefined) out.push({ term, line: lineAt(src, match.index) });
  }
  return out;
}
