import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { gunzipSync, gzipSync } from "node:zlib";
import { cleanBuild, type Run } from "./build";
import { checkReport, compare } from "./compare";
import { checkMeasurement, manifestEdges } from "./measure";

async function writeJson(dir: string, file: string, data: unknown): Promise<void> {
  await Bun.write(join(dir, file), `${JSON.stringify(data, null, 2)}\n`);
}

async function writeRun(dir: string, result: Run): Promise<void> {
  mkdirSync(dir);
  await Promise.all([
    writeJson(dir, "metadata.json", result.metadata),
    writeJson(dir, "measurement.json", result.measurement),
    writeJson(dir, "manifest.json", result.manifest),
    Bun.write(join(dir, "inventory.json.gz"), gzipSync(`${JSON.stringify(result.inventory)}\n`, { level: 9 })),
  ]);
}

export async function readRun(dir: string): Promise<Run> {
  const [metadata, measurement, manifest, compressed] = await Promise.all([
    Bun.file(join(dir, "metadata.json")).json(),
    Bun.file(join(dir, "measurement.json")).json(),
    Bun.file(join(dir, "manifest.json")).json(),
    Bun.file(join(dir, "inventory.json.gz")).bytes(),
  ]);
  const inventory: Run["inventory"] = JSON.parse(gunzipSync(compressed).toString("utf8"));
  manifestEdges(manifest, inventory);
  checkMeasurement(measurement, manifest);
  return { metadata, measurement, manifest, inventory };
}

async function buildBoth(dir: string): Promise<void> {
  mkdirSync(dir);
  const a = await cleanBuild();
  await writeRun(join(dir, "a"), a);
  const b = await cleanBuild();
  await writeRun(join(dir, "b"), b);
  const comparison = compare(a, b);
  await writeJson(dir, "comparison.json", comparison);
  process.stdout.write(`Build A: ${JSON.stringify({ initial: a.measurement.initial.totals, dist: a.measurement.dist.totals })}\n`);
  process.stdout.write(`Build B: ${JSON.stringify({ initial: b.measurement.initial.totals, dist: b.measurement.dist.totals })}\n`);
  process.stdout.write(`Measurements and inventories agree: ${comparison.identical}\n`);
}

export async function run(args: string[]): Promise<void> {
  const [command, dir, report] = args;
  if (command === "build" && dir && args.length === 2) {
    await buildBoth(dir);
  } else if (command === "check" && dir && report && args.length === 3) {
    const [a, b, decision, publishedComparison] = await Promise.all([
      readRun(join(dir, "a")),
      readRun(join(dir, "b")),
      Bun.file(report).json(),
      Bun.file(join(dir, "comparison.json")).json(),
    ]);
    const comparison = compare(a, b);
    if (!isDeepStrictEqual(comparison, publishedComparison)) throw new Error("Published comparison does not match both builds");
    checkReport(decision, comparison);
    process.stdout.write("Per-file totals, comparison, decision and candidate references checked against builds A and B.\n");
  } else {
    throw new Error("Usage: bun scripts/dashboard-baseline/run.ts build <new-directory> | check <build-results-directory> <report.json>");
  }
}

if (import.meta.main) await run(Bun.argv.slice(2));
