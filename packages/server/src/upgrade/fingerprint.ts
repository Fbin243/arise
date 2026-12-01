import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { QuestService } from "../app/quest-service.js";
import { hashTree } from "../packs/tree.js";

function file(path: string): string {
  try {
    return createHash("sha256").update(readFileSync(path)).digest("hex");
  } catch (error) {
    return error instanceof Error && "code" in error ? String(error.code) : "unreadable";
  }
}

function content(path: string): string {
  try {
    return hashTree(path);
  } catch (error) {
    return error instanceof Error ? `unreadable:${error.message}` : "unreadable";
  }
}

export function configurationFingerprint(engine: QuestService, home: string): string {
  const scopes = [home, ...[...engine.config.repos.values()].map((repo) => join(repo.path, ".arise"))].sort();
  const paths = scopes.flatMap((root) => ["config.yaml", "packs.lock", ".env"].map((name) => join(root, name)));
  const packs = [...new Set(engine.config.allPacks().map((pack) => pack.dir))].sort();
  return createHash("sha256")
    .update(
      JSON.stringify({
        files: paths.map((path) => [path, file(path)]),
        packs: packs.map((path) => [path, content(path)]),
      }),
    )
    .digest("hex");
}
