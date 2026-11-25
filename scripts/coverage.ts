import { join } from "node:path";
import { percent, rateOf, readLcov, sourcesByPackage } from "./lcov.js";

const root = new URL("..", import.meta.url).pathname;
const lcovPath = join(root, "coverage", "lcov.info");

export const PACKAGE_THRESHOLDS: Record<string, number> = { core: 80, sdk: 90 };
export const DEFAULT_THRESHOLD = 60;

export const thresholdOf = (pkg: string): number => PACKAGE_THRESHOLDS[pkg] ?? DEFAULT_THRESHOLD;

export const meetsFloor = (pkg: string, pct: number): boolean => pct >= thresholdOf(pkg);

async function main(): Promise<number> {
  if (process.argv.includes("--update")) {
    console.error("coverage floors are fixed (core 80, sdk 90, others 60) and are not raised automatically");
    return 1;
  }
  const files = await readLcov(lcovPath);
  if (files === undefined) {
    console.error("coverage: coverage/lcov.info not found; run `bun run test:coverage`");
    return 1;
  }
  const rows = [...sourcesByPackage(files)]
    .map(([pkg, list]) => ({ pkg, pct: percent(rateOf(list)) }))
    .sort((a, b) => a.pkg.localeCompare(b.pkg));
  let failed = false;
  console.log("line coverage per package (floor)");
  for (const { pkg, pct } of rows) {
    const ok = meetsFloor(pkg, pct);
    if (!ok) failed = true;
    console.log(`  ${ok ? "ok  " : "FAIL"} ${pkg}: ${pct.toFixed(1)}% (floor ${thresholdOf(pkg).toFixed(1)})`);
  }
  if (failed) console.error("coverage is below the floor; add tests");
  return failed ? 1 : 0;
}

if (import.meta.main) process.exit(await main());
