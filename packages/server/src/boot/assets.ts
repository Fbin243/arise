import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ASSETS_DIR } from "@arise/builtins";
import { DEFAULTS_DIR } from "@arise/core";

export type RuntimeKind = "source" | "compiled";

export interface AssetRoots {
  defaults: string;
  builtins: string;
  dashboard: string;
}

export interface EmbeddedAssets {
  hash: string;
  files: Record<string, string>;
}

const COMPILED_PREFIX = "/$bunfs";
const ASSET_KINDS: readonly (keyof AssetRoots)[] = ["defaults", "builtins", "dashboard"];

let embedded: EmbeddedAssets | undefined;

export function runtimeKind(main: string = Bun.main): RuntimeKind {
  return main.startsWith(COMPILED_PREFIX) ? "compiled" : "source";
}

export function daemonRestartArgv(kind: RuntimeKind, execPath: string, argv: readonly string[]): string[] {
  if (kind === "compiled") return [execPath, "daemon"];
  return [execPath, ...argv.slice(1)];
}

export function registerEmbeddedAssets(assets: EmbeddedAssets): void {
  embedded = assets;
}

export function embeddedAssetsHash(): string | undefined {
  return embedded?.hash;
}

export function sourceRoot(kind: RuntimeKind = runtimeKind()): string | null {
  return kind === "source" ? resolve(import.meta.dir, "../../../..") : null;
}

export function sourceRoots(): AssetRoots {
  return { defaults: DEFAULTS_DIR, builtins: ASSETS_DIR, dashboard: resolve(import.meta.dir, "../../../dashboard/dist") };
}

function rootsUnder(dir: string): AssetRoots {
  return { defaults: join(dir, "defaults"), builtins: join(dir, "builtins"), dashboard: join(dir, "dashboard") };
}

function writeTree(dir: string, files: Record<string, string>): Promise<number[]> {
  return Promise.all(
    Object.entries(files).map(([relative, source]) => {
      const target = join(dir, relative);
      mkdirSync(dirname(target), { recursive: true });
      return Bun.write(target, Bun.file(source));
    }),
  );
}

function prune(parent: string, keep: string): void {
  for (const name of readdirSync(parent)) {
    if (name !== keep && !name.startsWith(".")) rmSync(join(parent, name), { recursive: true, force: true });
  }
}

export async function extractAssets(assets: EmbeddedAssets, parent: string): Promise<AssetRoots> {
  const final = join(parent, assets.hash);
  if (existsSync(final)) return rootsUnder(final);
  mkdirSync(parent, { recursive: true });
  const staging = join(parent, `.staging-${String(process.pid)}-${String(Date.now())}`);
  try {
    await writeTree(staging, assets.files);
    for (const kind of ASSET_KINDS) mkdirSync(join(staging, kind), { recursive: true });
    renameSync(staging, final);
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    if (!existsSync(final)) throw error;
  }
  prune(parent, assets.hash);
  return rootsUnder(final);
}

export function resolveAssetRoots(home: string, kind: RuntimeKind = runtimeKind()): Promise<AssetRoots> {
  if (kind === "source") return Promise.resolve(sourceRoots());
  if (embedded === undefined) return Promise.reject(new Error("this arise binary was built without embedded assets"));
  return extractAssets(embedded, join(home, "runtime", "assets"));
}
