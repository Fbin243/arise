import { join } from "node:path";
import { percent, rateOf, readLcov, sourcesByPackage } from "./lcov.js";

const root = new URL("..", import.meta.url).pathname;
const exceptionsPath = join(root, "scripts", "coverage-baseline.json");
const lcovPath = join(root, "coverage", "lcov.info");

export const PACKAGE_THRESHOLDS: Record<string, number> = { core: 80, sdk: 90 };
export const DEFAULT_THRESHOLD = 60;
export const LEGACY_EXCEPTIONS: Record<string, number> = { cli: 44.2, dashboard: 57.4 };
export const EXCEPTION_TOLERANCE = 0.3;

export const thresholdOf = (pkg: string): number => PACKAGE_THRESHOLDS[pkg] ?? DEFAULT_THRESHOLD;

export function floorOf(pkg: string, exceptions: Record<string, number> = LEGACY_EXCEPTIONS): number {
  const min = thresholdOf(pkg);
  const exception = exceptions[pkg];
  if (exception !== undefined && exception < min) return exception - EXCEPTION_TOLERANCE;
  return min;
}

export function meetsFloor(pkg: string, pct: number, exceptions: Record<string, number> = LEGACY_EXCEPTIONS): boolean {
  return pct >= floorOf(pkg, exceptions);
}

async function readExceptions(): Promise<Record<string, number>> {
  const file = Bun.file(exceptionsPath);
  if (!(await file.exists())) return { ...LEGACY_EXCEPTIONS };
  return { ...LEGACY_EXCEPTIONS, ...((await file.json()) as Record<string, number>) };
}

function describeFloor(pkg: string, floor: number, exceptions: Record<string, number>): string {
  const exception = exceptions[pkg];
  if (exception !== undefined && exception < thresholdOf(pkg)) {
    return `floor ${floor.toFixed(1)} (legacy exception ${exception.toFixed(1)}; package threshold ${String(thresholdOf(pkg))})`;
  }
  return `floor ${floor.toFixed(1)}`;
}

async function main(): Promise<number> {
  if (process.argv.includes("--update")) {
    console.error(
      "coverage floors are fixed (core 80, sdk 90, others 60; cli 44.2 and dashboard 57.4 as legacy exceptions) and are not raised automatically",
    );
    return 1;
  }
  const files = await readLcov(lcovPath);
  if (files === undefined) {
    console.error("coverage: coverage/lcov.info not found; run `bun run test:coverage`");
    return 1;
  }
  const exceptions = await readExceptions();
  const rows = [...sourcesByPackage(files)]
    .map(([pkg, list]) => ({ pkg, pct: percent(rateOf(list)) }))
    .sort((a, b) => a.pkg.localeCompare(b.pkg));
  let failed = false;
  console.log("line coverage per package (effective floor)");
  for (const { pkg, pct } of rows) {
    const floor = floorOf(pkg, exceptions);
    const ok = pct >= floor;
    if (!ok) failed = true;
    console.log(`  ${ok ? "ok  " : "FAIL"} ${pkg}: ${pct.toFixed(1)}% (${describeFloor(pkg, floor, exceptions)})`);
  }
  if (failed) console.error("coverage is below the effective floor; add tests");
  return failed ? 1 : 0;
}

if (import.meta.main) process.exit(await main());
