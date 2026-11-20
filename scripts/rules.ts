import { Glob } from "bun";
import { relative } from "node:path";
import { type Source, report } from "./fitness.js";

interface Violation {
  file: string;
  line: number;
  message: string;
}

const root = new URL("..", import.meta.url).pathname;

const layers: Record<string, string[]> = {
  sdk: ["core", "adapters", "builtins", "server", "cli", "dashboard", "mcp"],
  core: ["adapters", "builtins", "server", "cli", "dashboard", "mcp"],
  adapters: ["builtins", "server", "cli", "dashboard", "mcp"],
  builtins: ["core", "adapters", "server", "cli", "dashboard", "mcp"],
  server: ["cli", "dashboard", "mcp"],
  cli: ["server", "adapters", "builtins", "dashboard", "mcp", "core", "sdk"],
  mcp: ["core", "server", "adapters", "builtins", "dashboard", "sdk"],
};

const allowedImports: Record<string, string[]> = {
  cli: ["@arise/server/main"],
};

const coreDomainWords =
  /\b(pull[- ]request|open-?pr|openPr|vcs|merge-policy|merge policy|github|gitlab|ci-fixer|code-quest|implementer|planner|reviewer|researcher|bellion|jima|igris|tusk|beru|telegram)\b/i;

const storeDir = "packages/core/src/store/";
const sqlAccess = /\b(?:db|raw|sqlite)\.prepare\(/g;
const castNever = /\bas never\b/g;
const controlWrite =
  /\bfacts\.(?:set|remove)\(\s*(?:[^,()"'`]+,\s*)?(["'`])(?:(?:pause|hint|rerun)\1|(?:retry|resume|quota|loops|wait|session|remind|alert)\.)/g;

const consumerProject = ["fbin", "playground"].join("-");
const maxLines = 400;
const regexPreceders = new Set(["(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "<", ">", "~", "^"]);
const regexKeywords = new Set(["return", "typeof", "case", "do", "else", "in", "of", "new", "delete", "void", "throw", "yield", "await"]);

interface Comment {
  line: number;
  text: string;
}

function lineAt(src: string, index: number): number {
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

function findComments(src: string): Comment[] {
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

const importPattern = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["'](@arise\/[^"']+)["']/g;

function checkLayering(pkg: string, src: string, file: string): Violation[] {
  const forbidden = layers[pkg];
  if (forbidden === undefined) return [];
  const allowed = allowedImports[pkg] ?? [];
  const out: Violation[] = [];
  for (const match of src.matchAll(importPattern)) {
    const spec = match[1] ?? "";
    if (allowed.includes(spec)) continue;
    const target = spec.slice("@arise/".length).split("/")[0] ?? "";
    if (forbidden.includes(target)) {
      out.push({ file, line: lineAt(src, match.index), message: `${pkg} must not depend on ${target}` });
    }
  }
  return out;
}

const importFrom = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g;

function checkBuiltin(file: string, src: string): Violation[] {
  const out: Violation[] = [];
  for (const match of src.matchAll(importFrom)) {
    const spec = match[1] ?? "";
    if (spec.startsWith(".")) continue;
    if (spec.startsWith("@arise/") && spec !== "@arise/sdk")
      out.push({ file, line: lineAt(src, match.index), message: `builtins may import only @arise/sdk, not ${spec}` });
  }
  return out;
}

function checkCoreDomain(file: string, src: string): Violation[] {
  if (/\.test\.ts$/.test(file)) return [];
  const out: Violation[] = [];
  const hit = coreDomainWords.exec(src.replaceAll("DEFAULT 'code-quest'", "DEFAULT ''"));
  if (hit !== null) out.push({ file, line: lineAt(src, hit.index), message: `domain word "${hit[0]}" does not belong in core` });
  return out;
}

function matchesOf(file: string, src: string, pattern: RegExp, message: string): Violation[] {
  return [...src.matchAll(pattern)].map((m) => ({ file, line: lineAt(src, m.index), message }));
}

function checkStore(file: string, src: string): Violation[] {
  if (file.startsWith("scripts/")) return [];
  if (file.startsWith(storeDir)) return matchesOf(file, src, castNever, "`as never` is not allowed in the store");
  return [
    ...matchesOf(file, src, sqlAccess, `SQL belongs in ${storeDir}`),
    ...matchesOf(file, src, controlWrite, "control state belongs in step_state, not in quest_facts"),
  ];
}

function checkFile(file: string, src: string): Violation[] {
  const out: Violation[] = [];
  for (const comment of findComments(src)) {
    const message = comment.text.includes("biome-ignore") ? "biome-ignore is not allowed" : "comments are not allowed";
    out.push({ file, line: comment.line, message });
  }
  const lower = src.toLowerCase();
  const hit = lower.indexOf(consumerProject);
  if (hit >= 0) out.push({ file, line: lineAt(src, hit), message: "never reference a consumer project" });
  const lines = src.split("\n").filter((l) => l.trim() !== "").length;
  if (lines > maxLines) out.push({ file, line: 1, message: `file has ${lines} non-blank lines (max ${maxLines})` });
  out.push(...checkStore(file, src));
  const pkg = /^packages\/([^/]+)\/src\//.exec(file)?.[1];
  if (pkg !== undefined) out.push(...checkLayering(pkg, src, file));
  if (pkg === "core") out.push(...checkCoreDomain(file, src));
  if (pkg === "builtins" && !/\.test\.ts$/.test(file)) out.push(...checkBuiltin(file, src));
  return out;
}

async function main(): Promise<number> {
  const patterns = ["packages/*/src/**/*.ts", "packages/*/src/**/*.tsx", "packages/*/*.ts", "tests/**/*.ts", "scripts/**/*.ts"];
  const violations: Violation[] = [];
  const sources: Source[] = [];
  for (const pattern of patterns) {
    for await (const path of new Glob(pattern).scan({ cwd: root })) {
      if (path.includes("node_modules") || path.endsWith(".snapshot.d.ts")) continue;
      const file = relative(root, `${root}${path}`);
      const src = await Bun.file(`${root}${path}`).text();
      sources.push({ file, src });
      violations.push(...checkFile(file, src));
    }
  }
  for (const v of violations) console.error(`${v.file}:${v.line} ${v.message}`);
  if (violations.length > 0) console.error(`${violations.length} rule violation(s)`);
  for (const line of report(sources)) console.log(line);
  return violations.length > 0 ? 1 : 0;
}

process.exit(await main());
