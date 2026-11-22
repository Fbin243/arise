import { lineAt } from "./lexer.js";
import { type TestExempt, isTestFile, isTestSupport, missingTests } from "./test-rules.js";

export interface Source {
  file: string;
  src: string;
}

export interface Violation {
  pkg: string;
  file: string;
  line: number;
}

const gitTerms = ["git", "commit", "rebase", "worktree", "branch", "push"];
const legacyFiles = [
  /^packages\/core\/src\/migrations\.ts$/,
  /^packages\/core\/src\/store\/migrations\//,
  /^packages\/core\/src\/registry\/normalize\.ts$/,
  /^packages\/core\/src\/registry\/normalize-automation\.ts$/,
  /^packages\/core\/src\/registry\/normalize-pipeline\.ts$/,
  /^packages\/core\/src\/registry\/normalize-with\.ts$/,
];
const arrayReceivers = new Set(["workspace", "ws"]);
const identifier = /[A-Za-z_$][\w$]*/g;
const catchSwallow = /\.catch\(\s*\(\)\s*=>\s*(?:undefined|null|void\s+0|\{\s*\})\s*\)|catch\s*(?:\(\s*\w*\s*\))?\s*\{\s*\}/g;
const voidParam =
  /\(\s*(\w+)\s*(?::[^)]*)?\)\s*=>\s*(?:\{\s*void\s+\1\s*;?\s*\}|void\s+\1\b)|function\s+\w+\s*\(\s*(\w+)\s*(?::[^)]*)?\)\s*(?::[^{]+)?\{\s*void\s+\2\s*;?\s*\}/g;
const castNever = /\bas never\b/g;
const castUnknown = /\bas unknown as\b/g;
const dbPrepare = /\b(?:db|raw|sqlite)\.prepare\(/g;
const storeFile = /^packages\/core\/src\/store\//;
const lineLimits: Record<string, number> = { core: 500, server: 500 };

export const pkgOf = (file: string): string => /^packages\/([^/]+)\//.exec(file)?.[1] ?? file.split("/")[0] ?? file;
export const isTest = (file: string): boolean => isTestFile(file) || isTestSupport(file) || file.startsWith("tests/");
export const isPackageSource = (file: string): boolean => /^packages\/[^/]+\/src\//.test(file) && !isTest(file);
export const nonBlankLines = (src: string): number => src.split("\n").filter((l) => l.trim() !== "").length;

const srcOf = (sources: Source[]): Source[] => sources.filter((s) => isPackageSource(s.file));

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

export function gitSymbols(sources: Source[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { file, src } of sources) {
    for (const hit of gitSymbolHits(file, src)) counts.set(hit.term, (counts.get(hit.term) ?? 0) + 1);
  }
  return counts;
}

function gitSymbolHits(file: string, src: string): { term: string; violation: Violation }[] {
  if (legacyFiles.some((pattern) => pattern.test(file))) return [];
  const out: { term: string; violation: Violation }[] = [];
  for (const match of src.matchAll(identifier)) {
    if (isArrayPush(src, match.index, match[0])) continue;
    const term = termOf(match[0]);
    if (term !== undefined) out.push({ term, violation: { pkg: pkgOf(file), file, line: lineAt(src, match.index) } });
  }
  return out;
}

function matches(sources: Source[], pattern: RegExp): Violation[] {
  return sources.flatMap(({ file, src }) =>
    [...src.matchAll(pattern)].map((m) => ({ pkg: pkgOf(file), file, line: lineAt(src, m.index) })),
  );
}

function gitSymbolViolations(sources: Source[], pkg: string): Violation[] {
  return srcOf(sources)
    .filter((s) => pkgOf(s.file) === pkg)
    .flatMap((s) => gitSymbolHits(s.file, s.src).map((h) => h.violation));
}

function oversized(sources: Source[]): Violation[] {
  return srcOf(sources)
    .filter((s) => {
      const limit = lineLimits[pkgOf(s.file)];
      return limit !== undefined && nonBlankLines(s.src) > limit;
    })
    .map((s) => ({ pkg: pkgOf(s.file), file: s.file, line: 1 }));
}

export function textMetrics(sources: Source[], exempt: TestExempt): Record<string, Violation[]> {
  const code = srcOf(sources);
  const files = sources.map((s) => s.file);
  return {
    "git-symbols-core": gitSymbolViolations(sources, "core"),
    "git-symbols-sdk": gitSymbolViolations(sources, "sdk"),
    "as-never": matches(code, castNever),
    "as-unknown-as": matches(code, castUnknown),
    "catch-undefined": [...matches(code, catchSwallow), ...matches(code, voidParam)],
    "db-prepare-outside-store": matches(
      code.filter((s) => !storeFile.test(s.file)),
      dbPrepare,
    ),
    "file-lines": oversized(sources),
    "missing-test": missingTests(files, exempt).map((file) => ({ pkg: pkgOf(file), file, line: 1 })),
  };
}
