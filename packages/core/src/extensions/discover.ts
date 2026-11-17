import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Extension } from "@arise/sdk";
import type { Candidate, ExtensionSource } from "./set.js";

export const BUNDLED_EXTENSIONS_DIR = resolve(import.meta.dir, "../../../../extensions");
const SDK_ENTRY = resolve(import.meta.dir, "../../../sdk/src/index.ts");

let resolverInstalled = false;

function installSdkResolver(): void {
  if (resolverInstalled) return;
  resolverInstalled = true;
  Bun.plugin({
    name: "arise-sdk-resolver",
    setup(build) {
      build.module("@arise/sdk", async () => ({ exports: { ...(await import(SDK_ENTRY)) }, loader: "object" }));
    },
  });
}

function isExtension(v: unknown): v is Extension {
  return typeof v === "object" && v !== null && "id" in v && "apiVersion" in v;
}

export async function loadCandidate(id: string, source: ExtensionSource, dir: string): Promise<Candidate> {
  installSdkResolver();
  const entry = join(dir, "index.ts");
  try {
    const mod: unknown = await import(entry);
    const def = typeof mod === "object" && mod !== null ? (mod as { extension?: unknown }).extension : undefined;
    if (!isExtension(def)) return { id, source, dir, loadError: `${entry} must export "extension" created with defineExtension` };
    return { id, source, dir, def };
  } catch (e) {
    return { id, source, dir, loadError: `failed to load ${entry}: ${e instanceof Error ? e.message : String(e)}` };
  }
}

export async function discoverCandidates(root: string, source: ExtensionSource): Promise<Candidate[]> {
  if (!existsSync(root)) return [];
  const out: Candidate[] = [];
  for (const name of readdirSync(root).sort()) {
    const dir = join(root, name);
    if (!statSync(dir).isDirectory() || !existsSync(join(dir, "index.ts"))) continue;
    out.push(await loadCandidate(name, source, dir));
  }
  return out;
}

export function candidateOf(def: Extension, source: ExtensionSource = "bundled", dir = ""): Candidate {
  return { id: def.id, source, dir, def };
}
