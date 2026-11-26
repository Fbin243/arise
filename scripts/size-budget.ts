import { statSync } from "node:fs";
import { bytesToMb } from "./binary-metrics.ts";

export function oversized(sizes: Record<string, number>, maxMb: number): string[] {
  return Object.entries(sizes).flatMap(([file, bytes]) =>
    bytesToMb(bytes) >= maxMb ? [`${file} is ${bytesToMb(bytes).toFixed(1)} MB, at or over the budget of ${String(maxMb)} MB`] : [],
  );
}

if (import.meta.main) {
  const [limit, ...files] = process.argv.slice(2);
  const maxMb = Number(limit);
  if (!Number.isFinite(maxMb) || maxMb <= 0 || files.length === 0) {
    console.error("usage: bun scripts/size-budget.ts <max-mb> <file>...");
    process.exit(1);
  }
  const sizes = Object.fromEntries(files.map((file) => [file, statSync(file).size]));
  for (const [file, bytes] of Object.entries(sizes)) console.log(`${file}: ${bytesToMb(bytes).toFixed(1)} MB`);
  const problems = oversized(sizes, maxMb);
  for (const problem of problems) console.error(problem);
  process.exit(problems.length === 0 ? 0 : 1);
}
