import { Glob } from "bun";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { biomeMetrics, tscMetrics } from "./external-metrics.js";
import { type Source, type Violation, textMetrics } from "./fitness.js";
import { metricDefs } from "./metric-defs.js";
import { type Baseline, buildBaseline, compare, countsOf, describeCounts, describeZeroAt, phases } from "./ratchet-core.js";
import type { TestExempt } from "./test-rules.js";

const root = new URL("..", import.meta.url).pathname;
const baselinePath = join(root, "scripts", "quality-baseline.json");
const maxListed = 25;

async function readJson<T>(path: string): Promise<T> {
  return (await Bun.file(path).json()) as T;
}

async function loadSources(): Promise<Source[]> {
  const sources: Source[] = [];
  for await (const path of new Glob("packages/*/src/**/*.{ts,tsx}").scan({ cwd: root })) {
    if (path.includes("node_modules")) continue;
    sources.push({ file: path, src: await Bun.file(join(root, path)).text() });
  }
  return sources.sort((a, b) => a.file.localeCompare(b.file));
}

function projectDirs(): string[] {
  const packages = readdirSync(join(root, "packages")).map((name) => join(root, "packages", name));
  return [...packages, join(root, "tests")];
}

function git(args: string[]): string {
  const res = Bun.spawnSync(["git", ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
  return res.exitCode === 0 ? res.stdout.toString() : "";
}

function fileSet(...outputs: string[]): Set<string> {
  return new Set(outputs.flatMap((o) => o.split("\n")).filter((f) => f !== ""));
}

function changedTiers(): Set<string>[] {
  const untracked = git(["ls-files", "--others", "--exclude-standard"]);
  const base = git(["merge-base", "HEAD", "main"]).trim();
  const tiers = [fileSet(git(["diff", "--name-only", "HEAD"]), untracked)];
  if (base !== "") tiers.push(fileSet(git(["diff", "--name-only", base]), untracked));
  return tiers;
}

async function measure(): Promise<Record<string, Violation[]>> {
  const exempt = await readJson<TestExempt>(join(root, "scripts", "test-exempt.json"));
  const [sources, biome, tsc] = await Promise.all([loadSources(), biomeMetrics(), tscMetrics(projectDirs())]);
  return { ...textMetrics(sources, exempt), ...biome, ...tsc };
}

function listViolations(violations: Violation[], pkg: string, tiers: Set<string>[]): string[] {
  const inPkg = violations.filter((v) => v.pkg === pkg);
  const tier = tiers.map((changed) => inPkg.filter((v) => changed.has(v.file))).find((hits) => hits.length > 0);
  const shown = (tier ?? inPkg).slice(0, maxListed);
  return shown.map((v) => `    ${v.file}:${String(v.line)}`);
}

async function main(): Promise<number> {
  const measured = await measure();
  if (process.argv.includes("--update")) {
    await Bun.write(baselinePath, `${JSON.stringify(buildBaseline(metricDefs, measured), null, 2)}\n`);
    Bun.spawnSync([join(root, "node_modules", ".bin", "biome"), "format", "--write", baselinePath], { cwd: root });
    console.log("quality baseline updated");
    return 0;
  }
  const baseline = await readJson<Baseline>(baselinePath);
  const phase = (await readJson<{ phase: string }>(join(root, "scripts", "phase.json"))).phase;
  if (!phases.includes(phase)) {
    console.error(`unknown phase "${phase}" in scripts/phase.json`);
    return 1;
  }
  console.log(`quality ratchet (phase ${phase})`);
  for (const def of metricDefs) {
    const counts = countsOf(measured[def.id] ?? []);
    console.log(`  ${def.id}: ${describeCounts(counts)} [0 at ${describeZeroAt(def.zeroAt)}]`);
  }
  const findings = compare(metricDefs, baseline, measured, phase);
  const tiers = changedTiers();
  const failures = findings.filter((f) => f.kind !== "decrease");
  for (const f of failures) {
    console.error(`FAIL ${f.metric} [${f.pkg}]: ${f.message}`);
    if (f.kind !== "unknown") for (const line of listViolations(measured[f.metric] ?? [], f.pkg, tiers)) console.error(line);
  }
  const improved = findings.filter((f) => f.kind === "decrease");
  for (const f of improved) console.log(`improved ${f.metric} [${f.pkg}]: ${f.message}`);
  if (improved.length > 0) console.log("run `bun run quality:update` to lower the baseline");
  return failures.length > 0 ? 1 : 0;
}

process.exit(await main());
