import { join } from "node:path";
import { isPackageSource, pkgOf } from "./paths.js";
import { type FileCoverage, type Rate, percent, readLcov } from "./lcov.js";

const root = new URL("..", import.meta.url).pathname;
const strict = new Set(["core", "sdk"]);
const strictMin = 90;
const looseMin = 70;

export function addedLines(diff: string): Map<string, number[]> {
  const out = new Map<string, number[]>();
  let file: string | undefined;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) {
      file = line.startsWith("+++ b/") ? line.slice("+++ b/".length) : undefined;
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk === null || file === undefined) continue;
    const start = Number(hunk[1]);
    const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
    const lines = out.get(file) ?? [];
    for (let i = 0; i < count; i++) lines.push(start + i);
    out.set(file, lines);
  }
  return out;
}

export const isMeasured = (file: string): boolean => isPackageSource(file) && file.endsWith(".ts") && pkgOf(file) !== "dashboard";

export interface Uncovered {
  file: string;
  line: number;
}

export interface DiffResult {
  strict: Rate;
  loose: Rate;
  uncovered: Uncovered[];
}

export function measureDiff(added: Map<string, number[]>, coverage: FileCoverage[], skip: (file: string) => boolean): DiffResult {
  const byFile = new Map(coverage.map((f) => [f.file, f]));
  const result: DiffResult = { strict: { hit: 0, total: 0 }, loose: { hit: 0, total: 0 }, uncovered: [] };
  for (const [file, lines] of added) {
    if (!isMeasured(file) || skip(file)) continue;
    const bucket = strict.has(pkgOf(file)) ? result.strict : result.loose;
    const cov = byFile.get(file);
    for (const line of lines) {
      const hits = cov?.lines.get(line);
      if (hits === undefined) continue;
      bucket.total++;
      if (hits > 0) bucket.hit++;
      else result.uncovered.push({ file, line });
    }
  }
  return result;
}

function git(args: string[], directory = root): { ok: boolean; out: string } {
  const res = Bun.spawnSync(["git", ...args], { cwd: directory, stdout: "pipe", stderr: "pipe" });
  return { ok: res.exitCode === 0, out: res.stdout.toString() };
}

export function coverageBase(directory: string): string {
  const reference = ["refs/remotes/origin/main", "refs/heads/main"].find(
    (ref) => git(["rev-parse", "--verify", "--quiet", ref], directory).ok,
  );
  if (reference === undefined) throw new Error("diff coverage: main ref missing; fetch origin main before checking coverage");
  const base = git(["merge-base", "HEAD", reference], directory);
  if (!base.ok || base.out.trim() === "") throw new Error("diff coverage: no merge base with main; fetch complete history");
  return base.out.trim();
}

function verdict(label: string, rate: Rate, min: number): boolean {
  if (rate.total === 0) return true;
  const pct = percent(rate);
  const ok = pct >= min;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${label}: ${pct.toFixed(1)}% of ${String(rate.total)} changed lines (>= ${String(min)}%)`);
  return ok;
}

async function main(): Promise<number> {
  const base = coverageBase(root);
  const diff = git(["diff", "--unified=0", "--no-color", "--diff-filter=AM", base]);
  if (!diff.ok) throw new Error("diff coverage: cannot read changed lines");
  const added = addedLines(diff.out);
  const untracked = git(["ls-files", "--others", "--exclude-standard"])
    .out.split("\n")
    .filter((f) => f !== "");
  for (const file of untracked) {
    const text = await Bun.file(join(root, file)).text();
    added.set(
      file,
      Array.from({ length: text.split("\n").length }, (_, i) => i + 1),
    );
  }
  const coverage = await readLcov(join(root, "coverage", "lcov.info"));
  if (coverage === undefined) {
    console.error("diff coverage: coverage/lcov.info not found; run `bun run test:coverage`");
    return 1;
  }
  const result = measureDiff(added, coverage, () => false);
  if (result.strict.total + result.loose.total === 0) {
    console.log("diff coverage: no changed executable lines in core, sdk or other package sources");
    return 0;
  }
  console.log(`diff coverage vs ${base.slice(0, 8)} (merge-base with main)`);
  const okStrict = verdict("core+sdk", result.strict, strictMin);
  const okLoose = verdict("other packages", result.loose, looseMin);
  if (okStrict && okLoose) return 0;
  for (const u of result.uncovered.slice(0, 40)) console.error(`  uncovered ${u.file}:${String(u.line)}`);
  return 1;
}

if (import.meta.main) process.exit(await main());
