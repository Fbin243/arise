import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { SnapshotManifest } from "./backup.js";
import { excluded, inventoryHome } from "./backup-scope.js";
import { type DurabilityDeps, writeAtomic } from "./fsio.js";
import { checkedPath, relativePath } from "./path-safety.js";
import { createOwnedTree, ownedTree } from "./safe-tree.js";

const Relative = z.string().transform((value) => {
  relativePath(value);
  return value;
});
const FileRecord = z.strictObject({
  rel: Relative,
  size: z.number().int().nonnegative(),
  mode: z.number().int().min(0).max(0o777),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
const LinkRecord = z.strictObject({
  rel: Relative,
  target: z
    .string()
    .min(1)
    .refine((value) => !value.includes("\0")),
});
const Ledger = z.strictObject({
  schema: z.literal(1),
  id: z.string(),
  snapshot: z.string().regex(/^[a-f0-9]{64}$/),
  phase: z.enum(["moving", "restoring", "complete"]),
  files: z.array(FileRecord),
  links: z.array(LinkRecord),
});

export type RestoreLedger = z.infer<typeof Ledger>;

export function fileDigest(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function snapshotDigest(manifest: SnapshotManifest): string {
  return createHash("sha256").update(JSON.stringify(manifest)).digest("hex");
}

function checkedLedger(raw: unknown, manifest: SnapshotManifest): RestoreLedger {
  const parsed = Ledger.parse(raw);
  if (parsed.id !== manifest.id || parsed.snapshot !== snapshotDigest(manifest)) throw new Error("restore ledger snapshot mismatch");
  const paths = [...parsed.files.map((file) => file.rel), ...parsed.links.map((link) => link.rel)];
  if (paths.some((path) => excluded(path, manifest.schema))) throw new Error("restore ledger contains an excluded path");
  if (new Set(paths).size !== paths.length) throw new Error("restore ledger contains duplicate paths");
  const leaves = new Set(paths);
  for (const rel of paths) {
    const parts = rel.split("/");
    for (let index = 1; index < parts.length; index++) {
      if (leaves.has(parts.slice(0, index).join("/"))) throw new Error("restore ledger has a non-directory ancestor");
    }
  }
  return parsed;
}

export function saveRestoreLedger(failed: string, ledger: RestoreLedger, io: DurabilityDeps = {}): void {
  const text = JSON.stringify(ledger);
  if (Buffer.byteLength(text) > 16 * 1024 * 1024) throw new Error("restore ledger is too large");
  writeAtomic(checkedPath(failed, "restore-ledger.json"), text, 0o600, io);
}

export function restoreLedger(home: string, dir: string, manifest: SnapshotManifest, io: DurabilityDeps = {}): RestoreLedger {
  const failed = join(dir, "failed");
  if (existsSync(failed)) {
    if (ownedTree(dir, "failed", "failed", manifest.id) === undefined) throw new Error("failed evidence is not owned");
    const path = checkedPath(failed, "restore-ledger.json");
    if (lstatSync(path).size > 16 * 1024 * 1024) throw new Error("restore ledger is too large");
    return checkedLedger(JSON.parse(readFileSync(path, "utf8")), manifest);
  }
  const inventory = inventoryHome(home, manifest.schema);
  if (inventory.truncated) throw new Error("live restore inventory is truncated");
  const ledger = checkedLedger(
    {
      schema: 1,
      id: manifest.id,
      snapshot: snapshotDigest(manifest),
      phase: "moving",
      files: inventory.files.map((file) => ({
        rel: file.rel,
        size: file.size,
        mode: file.mode,
        sha256: fileDigest(checkedPath(home, file.rel)),
      })),
      links: inventory.symlinks,
    },
    manifest,
  );
  createOwnedTree(dir, "failed", "failed", manifest.id);
  saveRestoreLedger(failed, ledger, io);
  return ledger;
}
