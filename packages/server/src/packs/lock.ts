import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { valid } from "semver";
import { z } from "zod";
import { PACK_ID } from "./manifest.js";
import { PackError } from "./tree.js";

export const LOCK_VERSION = 1;

const LockEntrySchema = z
  .object({
    version: z.string().refine((value) => valid(value) === value),
    source: z.string().min(1),
    commit: z
      .string()
      .regex(/^[0-9a-f]{40}$/)
      .nullable(),
    hash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    dependencies: z.record(z.string().regex(PACK_ID), z.string()).default({}),
    explicit: z.boolean(),
  })
  .strict();

const LockSchema = z
  .object({
    lockVersion: z.literal(LOCK_VERSION),
    packs: z.record(z.string().regex(PACK_ID), LockEntrySchema).default({}),
  })
  .strict();

export type LockEntry = z.output<typeof LockEntrySchema>;
export type Lock = z.output<typeof LockSchema>;

export function emptyLock(): Lock {
  return { lockVersion: LOCK_VERSION, packs: {} };
}

export function readLock(path: string): Lock {
  if (!existsSync(path)) return emptyLock();
  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new PackError(`${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const parsed = LockSchema.safeParse(doc);
  if (!parsed.success) throw new PackError(`${path}: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  return parsed.data;
}

function sorted<Value>(record: Record<string, Value>): Record<string, Value> {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b))));
}

export function lockText(lock: Lock): string {
  const packs = Object.fromEntries(
    Object.entries(sorted(lock.packs)).map(([id, entry]) => [
      id,
      {
        version: entry.version,
        source: entry.source,
        commit: entry.commit,
        hash: entry.hash,
        dependencies: sorted(entry.dependencies),
        explicit: entry.explicit,
      },
    ]),
  );
  return `${JSON.stringify({ lockVersion: LOCK_VERSION, packs }, null, 2)}\n`;
}

export function writeLock(path: string, lock: Lock): void {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${String(process.pid)}.tmp`;
  writeFileSync(temp, lockText(lock));
  renameSync(temp, path);
}
