import { join } from "node:path";
import { type Violation, isPackageSource, pkgOf } from "./fitness.js";
import { biomeRules, tscMetric } from "./metric-defs.js";

const root = new URL("..", import.meta.url).pathname;
const bin = (name: string): string => join(root, "node_modules", ".bin", name);

interface BiomeDiagnostic {
  category?: string;
  location?: { path?: string; start?: { line?: number } };
}

function isBiomeReport(value: unknown): value is { diagnostics: BiomeDiagnostic[] } {
  return typeof value === "object" && value !== null && "diagnostics" in value && Array.isArray(value.diagnostics);
}

export function parseBiome(json: string): Record<string, Violation[]> {
  const parsed: unknown = JSON.parse(json);
  const out: Record<string, Violation[]> = Object.fromEntries(Object.values(biomeRules).map((id) => [id, []]));
  if (!isBiomeReport(parsed)) return out;
  for (const d of parsed.diagnostics) {
    const id = d.category === undefined ? undefined : biomeRules[d.category];
    const file = d.location?.path;
    if (id === undefined || file === undefined || !isPackageSource(file)) continue;
    out[id]?.push({ pkg: pkgOf(file), file, line: d.location?.start?.line ?? 1 });
  }
  return out;
}

export async function biomeMetrics(): Promise<Record<string, Violation[]>> {
  const proc = Bun.spawn([bin("biome"), "lint", "--config-path=biome.ratchet.json", "--reporter=json", "--max-diagnostics=none", "."], {
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  return parseBiome(stdout);
}

const tscLine = /^(.+?)\((\d+),(\d+)\): error TS4111:/gm;

export function parseTsc(output: string, projectDir: string): Map<string, Violation> {
  const seen = new Map<string, Violation>();
  for (const m of output.matchAll(tscLine)) {
    const abs = join(projectDir, m[1] ?? "");
    const file = abs.startsWith(root) ? abs.slice(root.length) : abs;
    if (!isPackageSource(file)) continue;
    seen.set(`${file}:${m[2] ?? ""}:${m[3] ?? ""}`, { pkg: pkgOf(file), file, line: Number(m[2]) });
  }
  return seen;
}

async function tscProject(dir: string): Promise<Map<string, Violation>> {
  const proc = Bun.spawn([bin("tsc"), "-p", "tsconfig.json", "--noEmit", "--pretty", "false", "--noPropertyAccessFromIndexSignature"], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  return parseTsc(stdout, dir);
}

export async function tscMetrics(projectDirs: string[]): Promise<Record<string, Violation[]>> {
  const unique = new Map<string, Violation>();
  for (const found of await Promise.all(projectDirs.map(tscProject))) {
    for (const [key, violation] of found) unique.set(key, violation);
  }
  return { [tscMetric]: [...unique.values()] };
}
