import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, truncateSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import { appendDurable } from "./fsio.js";
import { canonicalRoot, checkedPath, ensureDirectory, validatedId } from "./path-safety.js";
import { createOwnedTree } from "./safe-tree.js";
import { JournalIndex } from "./journal-index.js";
import { acquireAppendLock } from "./journal-lock.js";

const EventKind = z.enum([
  "inspected",
  "staged",
  "worker-ready",
  "draining",
  "drained",
  "aborted",
  "stopped",
  "backed-up",
  "swapped",
  "candidate-started",
  "validating",
  "committing",
  "resuming",
  "committed",
  "rolling-back",
  "data-restored",
  "binary-restored",
  "rolled-back",
  "recovery-required",
  "progress",
  "note",
]);

export type EventType = z.infer<typeof EventKind>;

const EventRecord = z.strictObject({
  seq: z.number().int().positive(),
  at: z.number().finite(),
  type: EventKind,
  data: z.record(z.string(), z.unknown()),
  prev: z.string().regex(/^[a-f0-9]{64}$/),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});

export interface JournalEvent {
  seq: number;
  at: number;
  type: EventType;
  data: Record<string, unknown>;
  prev: string;
  digest: string;
}

export type Outcome = "committed" | "aborted" | "rolled-back" | "recovery-required";

export interface Projection {
  state: EventType | "empty";
  outcome: Outcome | null;
  seq: number;
  error: { code: string; message: string } | null;
  warnings: string[];
  has(type: EventType): boolean;
  last(type: EventType): Record<string, unknown> | undefined;
}

export class JournalCorrupt extends Error {}

const indexes = new Map<string, JournalIndex>();

function remember(file: string, index: JournalIndex): void {
  indexes.delete(file);
  indexes.set(file, index);
  if (indexes.size > 8) {
    const oldest = indexes.keys().next().value;
    if (oldest !== undefined) indexes.delete(oldest);
  }
}

function indexFor(dir: string): JournalIndex {
  if (!existsSync(dir)) return new JournalIndex();
  const file = checkedPath(dir, "journal.jsonl");
  if (!existsSync(file)) {
    indexes.delete(file);
    return new JournalIndex();
  }
  let index = indexes.get(file);
  if (index === undefined) index = new JournalIndex();
  const stat = lstatSync(file, { bigint: true });
  if (!index.fresh(stat)) {
    indexes.delete(file);
    try {
      index.load(file, parseLine);
    } catch (error) {
      throw new JournalCorrupt(error instanceof Error ? error.message : "invalid journal");
    }
  }
  remember(file, index);
  return index;
}

export function journalDir(home: string, id: string): string {
  return checkedPath(home, `state/upgrades/${validatedId(id)}`);
}

function prepareDirectory(dir: string): void {
  const id = validatedId(basename(dir));
  const home = dirname(dirname(dirname(dir)));
  if (journalDir(home, id) !== dir) throw new Error("journal path is not bound to an operation");
  const root = ensureDirectory(home, "state/upgrades");
  if (!existsSync(dir)) createOwnedTree(root, id, "journal", id);
  checkedPath(root, `${id}/journal.jsonl`);
}

function digestOf(prev: string, body: { seq: number; at: number; type: string; data: unknown }): string {
  return createHash("sha256")
    .update(`${prev}\n${String(body.seq)}\n${String(body.at)}\n${body.type}\n${JSON.stringify(body.data)}`)
    .digest("hex");
}

function parseLine(line: string, expectedSeq: number, prev: string): JournalEvent {
  const event = EventRecord.parse(JSON.parse(line));
  if (Buffer.byteLength(JSON.stringify(event.data)) > 64 * 1024) throw new JournalCorrupt("journal payload limit exceeded");
  if (event.seq !== expectedSeq || event.prev !== prev) throw new JournalCorrupt(`journal chain breaks at ${String(expectedSeq)}`);
  if (event.digest !== digestOf(prev, event)) {
    throw new JournalCorrupt(`journal digest mismatch at ${String(expectedSeq)}`);
  }
  return event;
}

export function readEvents(dir: string): JournalEvent[] {
  return structuredClone(indexFor(dir).events);
}

export function project(events: readonly JournalEvent[]): Projection {
  const index = new JournalIndex();
  for (const event of events) index.include(event);
  return index.projection();
}

export class Journal {
  constructor(
    readonly dir: string,
    private readonly now: () => number = () => Date.now(),
  ) {}

  events(): JournalEvent[] {
    return readEvents(this.dir);
  }

  projection(): Projection {
    return indexFor(this.dir).projection();
  }

  replay(after: number, limit = 500): { events: JournalEvent[]; gap: boolean } {
    if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 500)
      throw new Error("invalid journal replay bounds");
    const events = indexFor(this.dir).events;
    const start = Math.min(after, events.length);
    const gap = events.length - start > limit;
    return { events: structuredClone(events.slice(Math.max(start, events.length - limit))), gap };
  }

  first(): JournalEvent | undefined {
    return structuredClone(indexFor(this.dir).events[0]);
  }

  readWork(): { bytes: number; parsed: number; projected: number } {
    return { ...indexFor(this.dir).work };
  }

  append(type: EventType, data: Record<string, unknown> = {}): JournalEvent {
    prepareDirectory(this.dir);
    const release = acquireAppendLock(this.dir);
    try {
      return this.appendLocked(type, data);
    } finally {
      release();
    }
  }

  private appendLocked(type: EventType, data: Record<string, unknown>): JournalEvent {
    const index = indexFor(this.dir);
    if (index.events.length >= 20_000 || Buffer.byteLength(JSON.stringify(data)) > 64 * 1024)
      throw new JournalCorrupt("journal limit exceeded");
    const payload = z.record(z.string(), z.unknown()).parse(JSON.parse(JSON.stringify(data)));
    const seq = index.events.length + 1;
    const prev = index.lastDigest();
    const at = this.now();
    const event: JournalEvent = EventRecord.parse({
      seq,
      at,
      type,
      data: payload,
      prev,
      digest: digestOf(prev, { seq, at, type, data: payload }),
    });
    const file = join(this.dir, "journal.jsonl");
    const encoded = `${JSON.stringify(event)}\n`;
    const size = existsSync(file) ? lstatSync(file).size : 0;
    if (size + Buffer.byteLength(encoded) > 8 * 1024 * 1024) throw new JournalCorrupt("journal size limit exceeded");
    if (size !== index.completeBytes()) truncateSync(file, index.completeBytes());
    appendDurable(file, encoded);
    index.written(event, file, encoded);
    remember(file, index);
    return event;
  }
}

export function listOperations(home: string): string[] {
  if (!existsSync(home)) return [];
  const root = checkedPath(canonicalRoot(home), "state/upgrades");
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

export function unfinishedOperation(home: string): { id: string; projection: Projection } | undefined {
  for (const id of listOperations(home).reverse()) {
    const projection = new Journal(journalDir(home, id)).projection();
    if (projection.state !== "empty" && (projection.outcome === null || projection.outcome === "recovery-required"))
      return { id, projection };
  }
  return undefined;
}
