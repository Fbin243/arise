import { chmodSync, copyFileSync, existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { type Target, hostTarget, outfileFor, parseTargets } from "./binary-targets.ts";

export const TRIPLES: Record<Target, string> = {
  "bun-darwin-arm64": "aarch64-apple-darwin",
  "bun-darwin-x64": "x86_64-apple-darwin",
  "bun-linux-x64": "x86_64-unknown-linux-gnu",
  "bun-linux-arm64": "aarch64-unknown-linux-gnu",
};

export const SIDECAR_DIR = "packages/desktop/src-tauri/binaries";

export function sidecarName(target: Target): string {
  return `arise-${TRIPLES[target]}`;
}

export function prepareSidecar(root: string, target: Target): string {
  const source = join(root, outfileFor(target));
  if (!existsSync(source)) {
    throw new Error(`missing ${source}; run \`bun run build:binary --target=${target.slice("bun-".length)}\` first`);
  }
  const dir = join(root, SIDECAR_DIR);
  mkdirSync(dir, { recursive: true });
  const dest = join(dir, sidecarName(target));
  copyFileSync(source, dest);
  chmodSync(dest, 0o755);
  return dest;
}

export function sidecarTargets(args: readonly string[], host: Target = hostTarget()): Target[] {
  const explicit = args.some((arg) => arg.startsWith("--target=") || arg === "--host");
  return explicit ? parseTargets(args, host) : [host];
}

if (import.meta.main) {
  const root = resolve(import.meta.dir, "..");
  try {
    for (const target of sidecarTargets(process.argv.slice(2))) console.log(`sidecar ${prepareSidecar(root, target)}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
