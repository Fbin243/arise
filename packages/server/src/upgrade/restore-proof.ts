import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readManifest } from "./backup.js";
import { inventoryHome } from "./backup-scope.js";
import { checkedPath } from "./path-safety.js";

export function restoredHomeMatches(home: string, snapshot: string): boolean {
  const manifest = readManifest(snapshot);
  const live = inventoryHome(home, manifest.schema);
  if (live.truncated || live.files.length !== manifest.files.length || live.symlinks.length !== manifest.symlinks.length) return false;
  const dirs = new Set(live.dirs);
  if (manifest.dirs.some((dir) => !dirs.has(dir))) return false;
  const files = new Map(manifest.files.map((file) => [file.rel, file]));
  for (const file of live.files) {
    const expected = files.get(file.rel);
    if (expected === undefined || expected.size !== file.size || expected.mode !== file.mode) return false;
    const hash = createHash("sha256")
      .update(readFileSync(checkedPath(home, file.rel)))
      .digest("hex");
    if (hash !== expected.sha256) return false;
  }
  const links = new Map(manifest.symlinks.map((link) => [link.rel, link.target]));
  return live.symlinks.every((link) => links.get(link.rel) === link.target);
}
