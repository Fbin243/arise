import { isPackageSource, pkgOf } from "./paths.js";

export interface FileCoverage {
  file: string;
  lines: Map<number, number>;
}

export interface Rate {
  hit: number;
  total: number;
}

export function parseLcov(text: string): FileCoverage[] {
  const files: FileCoverage[] = [];
  const byFile = new Map<string, FileCoverage>();
  let current: FileCoverage | undefined;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("SF:")) {
      const file = line.slice("SF:".length);
      current = byFile.get(file) ?? { file, lines: new Map() };
      if (!byFile.has(file)) {
        byFile.set(file, current);
        files.push(current);
      }
    } else if (line.startsWith("DA:") && current !== undefined) {
      const [no, hits] = line.slice("DA:".length).split(",");
      current.lines.set(Number(no), (current.lines.get(Number(no)) ?? 0) + Number(hits));
    }
  }
  return files;
}

export function rateOf(files: FileCoverage[]): Rate {
  let hit = 0;
  let total = 0;
  for (const f of files) {
    for (const hits of f.lines.values()) {
      total++;
      if (hits > 0) hit++;
    }
  }
  return { hit, total };
}

export const percent = (rate: Rate): number => (rate.total === 0 ? 100 : (100 * rate.hit) / rate.total);

export function sourcesByPackage(files: FileCoverage[]): Map<string, FileCoverage[]> {
  const out = new Map<string, FileCoverage[]>();
  for (const f of files) {
    if (!isPackageSource(f.file)) continue;
    const pkg = pkgOf(f.file);
    out.set(pkg, [...(out.get(pkg) ?? []), f]);
  }
  return out;
}

export async function readLcov(path: string): Promise<FileCoverage[] | undefined> {
  const file = Bun.file(path);
  if (!(await file.exists())) return undefined;
  return parseLcov(await file.text());
}
