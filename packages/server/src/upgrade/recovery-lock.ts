import { existsSync, lstatSync, readFileSync, unlinkSync } from "node:fs";
import { dirname, basename } from "node:path";
import { z } from "zod";
import { acquireFileMutex } from "@arise/core";
import { canonicalRoot, checkedPath } from "./path-safety.js";
import { fsyncPath } from "./fsio.js";
import { assertStoppedOwner } from "./owner-proof.js";
import { publishMarker } from "./acquisition-marker.js";
import { rejectManagedControlRoot } from "./control-files.js";

const Owner = z.strictObject({
  pid: z.number().int().positive(),
  startId: z.string().min(1),
  token: z.string().min(1),
  operation: z.string().min(1),
});

export function acquireRecoveryGuard(path: string, operation: string, recover = false): () => void {
  const file = checkedPath(canonicalRoot(dirname(path)), basename(path));
  rejectManagedControlRoot(file);
  const release = acquireFileMutex(`${file}.sqlite`);
  try {
    publishMarker({ path: file, operation, recover });
  } catch (error) {
    try {
      release();
    } catch (cleanup) {
      throw new AggregateError([error, cleanup], "acquisition marker and mutex close failed");
    }
    throw error;
  }
  return release;
}

export function recoverStaleTransaction(path: string, operation: string): boolean {
  if (!["upgrade.lock", ".arise-upgrade.lock"].includes(basename(path))) throw new Error("unexpected transaction lock path");
  const file = checkedPath(canonicalRoot(dirname(path)), basename(path));
  if (!existsSync(file)) return false;
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > 4096) throw new Error("transaction lock is not a bounded regular file");
  const owner = Owner.parse(JSON.parse(readFileSync(file, "utf8")));
  if (owner.operation !== operation) throw new Error("another operation owns the transaction lock");
  assertStoppedOwner(owner);
  const current = lstatSync(file);
  const again = Owner.parse(JSON.parse(readFileSync(file, "utf8")));
  if (current.dev !== stat.dev || current.ino !== stat.ino || again.token !== owner.token)
    throw new Error("transaction lock changed during recovery");
  unlinkSync(file);
  fsyncPath(dirname(file));
  return true;
}
