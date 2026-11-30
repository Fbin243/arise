import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, truncateSync } from "node:fs";
import { join } from "node:path";
import { appendDurable } from "./fsio.js";

export type EventType =
  | "inspected"
  | "staged"
  | "worker-ready"
  | "draining"
  | "drained"
  | "aborted"
  | "stopped"
  | "backed-up"
  | "swapped"
  | "candidate-started"
  | "validating"
  | "committing"
  | "committed"
  | "rolling-back"
  | "data-restored"
  | "binary-restored"
  | "rolled-back"
  | "recovery-required"
  | "progress"
  | "note";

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

const GENESIS = "0".repeat(64);
const TERMINAL: readonly EventType[] = ["committed", "aborted", "rolled-back", "recovery-required"];
const QUIET: readonly EventType[] = ["progress", "note"];

export class JournalCorrupt extends Error {}

export function journalDir(home: string, id: string): string {
  return join(home, "state", "upgrades", id);
}

function digestOf(prev: string, body: { seq: number; at: number; type: string; data: unknown }): string {
  return createHash("sha256")
    .update(`${prev}\n${String(body.seq)}\n${String(body.at)}\n${body.type}\n${JSON.stringify(body.data)}`)
    .digest("hex");
}

function parseLine(line: string, expectedSeq: number, prev: string): JournalEvent {
  const raw: unknown = JSON.parse(line);
  if (typeof raw !== "object" || raw === null) throw new JournalCorrupt("journal line is not an object");
  const event = raw as JournalEvent;
  if (event.seq !== expectedSeq || event.prev !== prev) throw new JournalCorrupt(`journal chain breaks at ${String(expectedSeq)}`);
  if (event.digest !== digestOf(prev, event)) {
    throw new JournalCorrupt(`journal digest mismatch at ${String(expectedSeq)}`);
  }
  return event;
}

export function readEvents(dir: string): JournalEvent[] {
  const file = join(dir, "journal.jsonl");
  if (!existsSync(file)) return [];
  const text = readFileSync(file, "utf8");
  const complete = text.endsWith("\n") ? text : text.slice(0, text.lastIndexOf("\n") + 1);
  const events: JournalEvent[] = [];
  let prev = GENESIS;
  for (const line of complete.split("\n")) {
    if (line === "") continue;
    const event = parseLine(line, events.length + 1, prev);
    events.push(event);
    prev = event.digest;
  }
  return events;
}

export function project(events: readonly JournalEvent[]): Projection {
  const state = [...events].reverse().find((event) => !QUIET.includes(event.type))?.type ?? "empty";
  const terminal = events.find((event) => TERMINAL.includes(event.type) && event.type === state);
  const failure = [...events].reverse().find((event) => typeof event.data["code"] === "string" && event.type !== "progress");
  const code = failure?.data["code"];
  const message = failure?.data["message"];
  return {
    state,
    outcome: terminal === undefined ? null : (terminal.type as Outcome),
    seq: events.length,
    error: typeof code === "string" && state !== "committed" ? { code, message: typeof message === "string" ? message : code } : null,
    warnings: events
      .filter((event) => event.type === "note" && typeof event.data["warning"] === "string")
      .map((event) => String(event.data["warning"])),
    has: (type) => events.some((event) => event.type === type),
    last: (type) => [...events].reverse().find((event) => event.type === type)?.data,
  };
}

function repairTail(file: string): void {
  if (!existsSync(file)) return;
  const text = readFileSync(file, "utf8");
  if (text === "" || text.endsWith("\n")) return;
  truncateSync(file, Buffer.byteLength(text.slice(0, text.lastIndexOf("\n") + 1)));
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
    return project(this.events());
  }

  append(type: EventType, data: Record<string, unknown> = {}): JournalEvent {
    const events = this.events();
    const last = events[events.length - 1];
    const seq = (last?.seq ?? 0) + 1;
    const prev = last?.digest ?? GENESIS;
    const at = this.now();
    const event: JournalEvent = { seq, at, type, data, prev, digest: digestOf(prev, { seq, at, type, data }) };
    repairTail(join(this.dir, "journal.jsonl"));
    appendDurable(join(this.dir, "journal.jsonl"), `${JSON.stringify(event)}\n`);
    return event;
  }
}

export function listOperations(home: string): string[] {
  const root = join(home, "state", "upgrades");
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

export function unfinishedOperation(home: string): { id: string; projection: Projection } | undefined {
  for (const id of listOperations(home).reverse()) {
    const projection = project(readEvents(journalDir(home, id)));
    if (projection.state !== "empty" && (projection.outcome === null || projection.outcome === "recovery-required"))
      return { id, projection };
  }
  return undefined;
}
