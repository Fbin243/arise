import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { gzipSync } from "node:zlib";
import type { Inventory } from "./plugin";

export const manifestPath = ".vite/manifest.json";
const localDocument = "https://dashboard.invalid/index.html";
const executable = new Set(["", "module", "text/javascript", "application/javascript", "text/ecmascript", "application/ecmascript"]);

interface ManifestEntry {
  file: string;
  imports?: string[];
  dynamicImports?: string[];
}

export type Manifest = Record<string, ManifestEntry>;

export interface Roots {
  scripts: string[];
  modulepreloads: string[];
}

interface FileSize {
  file: string;
  raw: number;
  gzip: number;
  sha256: string;
}

interface Totals {
  files: number;
  raw: number;
  gzip: number;
}

export interface Measurement {
  roots: Roots;
  initial: { files: string[]; totals: Totals };
  dist: { files: FileSize[]; totals: Totals };
}

function localFile(value: string | null): string[] {
  if (!value?.trim()) return [];
  const url = new URL(value, localDocument);
  if (url.origin !== new URL(localDocument).origin || /^[a-z][a-z\d+.-]*:|^\/\//i.test(value.trim())) return [];
  return [decodeURIComponent(url.pathname.slice(1))];
}

export async function htmlRoots(html: string): Promise<Roots> {
  const scripts = new Set<string>();
  const modulepreloads = new Set<string>();
  const page = new HTMLRewriter()
    .on("script[src]", {
      element(element) {
        const type = element.getAttribute("type")?.split(";")[0]?.trim().toLowerCase() ?? "";
        if (!executable.has(type) || element.hasAttribute("nomodule")) return;
        for (const file of localFile(element.getAttribute("src"))) scripts.add(file);
      },
    })
    .on("link[href][rel]", {
      element(element) {
        if (!element.getAttribute("rel")?.toLowerCase().split(/\s+/).includes("modulepreload")) return;
        for (const file of localFile(element.getAttribute("href"))) modulepreloads.add(file);
      },
    });
  await page.transform(new Response(html)).arrayBuffer();
  return { scripts: [...scripts].sort(), modulepreloads: [...modulepreloads].sort() };
}

function references(manifest: Manifest, keys: string[]): string[] {
  return keys.map((key) => {
    const entry = Object.hasOwn(manifest, key) ? manifest[key] : undefined;
    if (entry === undefined) throw new Error(`Missing manifest reference: ${key}`);
    return entry.file;
  });
}

export function manifestEdges(manifest: Manifest, inventory: Inventory): void {
  const byFile = new Map(Object.values(manifest).map((entry) => [entry.file, entry]));
  for (const chunk of inventory.chunks) {
    const entry = byFile.get(chunk.file);
    if (entry === undefined) throw new Error(`Chunk missing from manifest: ${chunk.file}`);
    const imports = references(manifest, entry.imports ?? []).sort();
    const dynamic = references(manifest, entry.dynamicImports ?? []).sort();
    if (JSON.stringify(imports) !== JSON.stringify(chunk.imports) || JSON.stringify(dynamic) !== JSON.stringify(chunk.dynamicImports)) {
      throw new Error(`Chunk edges disagree with manifest: ${chunk.file}`);
    }
  }
}

export function reachable(roots: string[], edges: (id: string) => string[]): Set<string> {
  const seen = new Set<string>();
  const queue = [...roots];
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    if (seen.has(id)) continue;
    seen.add(id);
    queue.push(...edges(id));
  }
  return seen;
}

function initialFiles(roots: Roots, manifest: Manifest): string[] {
  const byFile = new Map(Object.values(manifest).map((entry) => [entry.file, entry]));
  return [
    ...reachable([...roots.scripts, ...roots.modulepreloads], (file) => references(manifest, byFile.get(file)?.imports ?? [])),
  ].sort();
}

function listFiles(dir: string, prefix = ""): string[] {
  return readdirSync(join(dir, prefix), { withFileTypes: true }).flatMap((entry) => {
    const file = `${prefix}${entry.name}`;
    if (entry.isDirectory()) return listFiles(dir, `${file}/`);
    return entry.isFile() && file !== manifestPath ? [file] : [];
  });
}

function totals(files: FileSize[]): Totals {
  return {
    files: files.length,
    raw: files.reduce((sum, file) => sum + file.raw, 0),
    gzip: files.reduce((sum, file) => sum + file.gzip, 0),
  };
}

function selectFiles(files: FileSize[], names: string[]): FileSize[] {
  const byFile = new Map(files.map((file) => [file.file, file]));
  return names.map((name) => {
    const file = byFile.get(name);
    if (file === undefined) throw new Error(`Missing initial file: ${name}`);
    return file;
  });
}

export function checkMeasurement(measurement: Measurement, manifest: Manifest): void {
  const { roots, initial, dist } = measurement;
  const files = initialFiles(roots, manifest);
  if (!isDeepStrictEqual(initial.files, files)) throw new Error("Initial files do not match the HTML roots and manifest");
  if (!isDeepStrictEqual(initial.totals, totals(selectFiles(dist.files, files))))
    throw new Error("Initial totals do not match per-file sizes");
  if (!isDeepStrictEqual(dist.totals, totals(dist.files))) throw new Error("Dist totals do not match per-file sizes");
}

export async function measure(dir: string, manifest: Manifest): Promise<Measurement> {
  const roots = await htmlRoots(await Bun.file(join(dir, "index.html")).text());
  const initial = initialFiles(roots, manifest);
  const files = await Promise.all(
    listFiles(dir)
      .sort()
      .map(async (file) => {
        const data = await Bun.file(join(dir, file)).bytes();
        return {
          file,
          raw: data.byteLength,
          gzip: gzipSync(data, { level: 9 }).byteLength,
          sha256: createHash("sha256").update(data).digest("hex"),
        };
      }),
  );
  return { roots, initial: { files: initial, totals: totals(selectFiles(files, initial)) }, dist: { files, totals: totals(files) } };
}
