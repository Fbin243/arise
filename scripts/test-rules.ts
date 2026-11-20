import { lineAt, matchingParen } from "./lexer.js";

export interface TestExempt {
  files: string[];
  basenames: string[];
}

const testCall = /(?<=(?:^|[\n;{}])[ \t]*)(?:test|it)((?:\.\w+)*)\s*\(/g;
const chained = new Set(["each", "if", "skipIf", "todoIf"]);
const skipped = new Set(["todo"]);
const assertion = /\bexpect\w*\s*[(.]|\bassert\w*\s*\(/;
const checkedPackages = /^packages\/(?:core|sdk)\/src\//;

export const isTestFile = (file: string): boolean => /\.test\.tsx?$/.test(file);
export const isTestSupport = (file: string): boolean => /(?:^|\/)test-support\.ts$/.test(file) || file.includes("/__tests__/");

function callBody(src: string, open: number, modifiers: string[]): string | undefined {
  const close = matchingParen(src, open);
  if (close < 0) return undefined;
  if (!modifiers.some((m) => chained.has(m))) return src.slice(open, close);
  const next = /^\s*\(/.exec(src.slice(close + 1));
  if (next === null) return undefined;
  const inner = close + 1 + next[0].length - 1;
  const innerClose = matchingParen(src, inner);
  return innerClose < 0 ? undefined : src.slice(inner, innerClose);
}

export function testsWithoutAssertion(src: string): number[] {
  const lines: number[] = [];
  for (const match of src.matchAll(testCall)) {
    const modifiers = match[1]?.split(".").filter((m) => m !== "") ?? [];
    if (modifiers.some((m) => skipped.has(m))) continue;
    const open = match.index + match[0].length - 1;
    const body = callBody(src, open, modifiers);
    if (body !== undefined && !assertion.test(body)) lines.push(lineAt(src, match.index));
  }
  return lines;
}

export function isChecked(file: string, exempt: TestExempt): boolean {
  if (!checkedPackages.test(file) || !file.endsWith(".ts") || file.endsWith(".d.ts")) return false;
  if (isTestFile(file) || isTestSupport(file)) return false;
  const base = file.slice(file.lastIndexOf("/") + 1);
  return !exempt.basenames.includes(base) && !exempt.files.includes(file);
}

export function missingTests(files: string[], exempt: TestExempt): string[] {
  const all = new Set(files);
  return files
    .filter((file) => isChecked(file, exempt))
    .filter((file) => {
      const slash = file.lastIndexOf("/");
      const dir = file.slice(0, slash);
      const name = file.slice(slash + 1, -".ts".length);
      return !all.has(`${dir}/${name}.test.ts`) && !all.has(`${dir}/__tests__/${name}.test.ts`);
    });
}
