import { join } from "node:path";
import { percent, rateOf, readLcov, sourcesByPackage } from "./lcov.js";

const root = new URL("..", import.meta.url).pathname;
const baselinePath = join(root, "scripts", "coverage-baseline.json");
const lcovPath = join(root, "coverage", "lcov.info");
const thresholds: Record<string, number> = { core: 80, sdk: 90 };
const defaultThreshold = 60;
const tolerance = 0.3;

export const thresholdOf = (pkg: string): number => thresholds[pkg] ?? defaultThreshold;
export const floor1 = (n: number): number => Math.floor(n * 10) / 10;

export function required(pkg: string, baseline: Record<string, number>): number {
  const base = baseline[pkg];
  return base === undefined ? thresholdOf(pkg) : base - tolerance;
}

async function readBaseline(): Promise<Record<string, number>> {
  const file = Bun.file(baselinePath);
  return (await file.exists()) ? ((await file.json()) as Record<string, number>) : {};
}

async function main(): Promise<number> {
  const files = await readLcov(lcovPath);
  if (files === undefined) {
    console.error("coverage: coverage/lcov.info not found; run `bun run test:coverage`");
    return 1;
  }
  const baseline = await readBaseline();
  const rows = [...sourcesByPackage(files)]
    .map(([pkg, list]) => ({ pkg, pct: percent(rateOf(list)) }))
    .sort((a, b) => a.pkg.localeCompare(b.pkg));
  if (process.argv.includes("--update")) {
    const next: Record<string, number> = { ...baseline };
    for (const { pkg, pct } of rows) next[pkg] = Math.max(baseline[pkg] ?? 0, floor1(pct));
    await Bun.write(
      baselinePath,
      `${JSON.stringify(Object.fromEntries(Object.entries(next).sort(([a], [b]) => a.localeCompare(b))), null, 2)}\n`,
    );
    console.log("coverage baseline updated");
    return 0;
  }
  let failed = false;
  console.log("line coverage per package (threshold, baseline)");
  for (const { pkg, pct } of rows) {
    const need = required(pkg, baseline);
    const ok = pct >= need;
    if (!ok) failed = true;
    const note = pct < thresholdOf(pkg) ? " below threshold, ratcheted" : "";
    const base = baseline[pkg] === undefined ? "none" : baseline[pkg].toFixed(1);
    console.log(`  ${ok ? "ok  " : "FAIL"} ${pkg}: ${pct.toFixed(1)}% (>= ${String(thresholdOf(pkg))}, baseline ${base})${note}`);
  }
  if (failed) console.error("coverage dropped below its baseline; add tests (`bun run coverage:update` only raises the baseline)");
  return failed ? 1 : 0;
}

if (import.meta.main) process.exit(await main());
