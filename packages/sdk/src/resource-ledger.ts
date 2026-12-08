import { randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { homedir } from "node:os";
import { z } from "zod";
import { probeProcess, type ProcessIdentity, type ProcessObservation } from "./process-identity.js";

const stamp = z.object({ dev: z.number().int(), ino: z.number().int(), uid: z.number().int() }).strict();
const identity = z.object({ pid: z.number().int().min(2), startId: z.string().min(1), groupId: z.number().int().min(1) }).strict();
const schema = z
  .object({
    version: z.literal(1),
    id: z.uuid(),
    createdAt: z.number().int().nonnegative(),
    owner: identity,
    path: z.string(),
    kind: z.enum(["tree", "file", "socket"]),
    target: stamp,
    parent: stamp,
    scope: z.string().nullable(),
  })
  .strict();

export interface ResourceRecord {
  version: 1;
  id: string;
  createdAt: number;
  owner: ProcessIdentity;
  path: string;
  kind: "tree" | "file" | "socket";
  target: { dev: number; ino: number; uid: number };
  parent: { dev: number; ino: number; uid: number };
  scope: string | null;
}

export interface ResourceAction {
  id: string;
  pid: number;
  result: "live-owner" | "grace" | "unknown" | "identity-changed" | "would-remove" | "removed" | "capped";
}

export interface ResourceReport {
  dryRun: boolean;
  actions: ResourceAction[];
  error?: string;
}

export function resourceLedgerRoot(home?: string): string {
  const configured = home ?? Bun.env["ARISE_HOME"];
  return join(typeof configured === "string" ? configured : join(homedir(), ".arise"), "state", "resources");
}

function missing(error: unknown): boolean {
  return error instanceof Error && Reflect.get(error, "code") === "ENOENT";
}

function directory(root: string, create: boolean): string {
  if (create) mkdirSync(root, { recursive: true, mode: 0o700 });
  const stat = lstatSync(root);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid?.() || (stat.mode & 0o777) !== 0o700)
    throw new Error("unsafe resource ledger directory");
  return realpathSync(root);
}

function load(root: string, name: string): ResourceRecord {
  if (!/^[0-9a-f-]{36}\.json$/.test(name)) throw new Error("unknown resource ledger entry");
  const fd = openSync(join(root, name), constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid?.() || (stat.mode & 0o777) !== 0o600 || stat.size > 8192)
      throw new Error("unsafe resource ledger entry");
    const value: unknown = JSON.parse(readFileSync(fd, "utf8"));
    const entry = schema.parse(value);
    if (`${entry.id}.json` !== name || !isAbsolute(entry.path) || resolve(entry.path) !== entry.path)
      throw new Error("invalid resource identity");
    return entry;
  } finally {
    closeSync(fd);
  }
}

function readEntries(root: string): ResourceRecord[] {
  return readdirSync(root).flatMap((name) => {
    try {
      if (/^\.[0-9a-f-]{36}\.pending$/.test(name)) {
        const stat = lstatSync(join(root, name));
        if (!stat.isFile() || stat.isSymbolicLink() || stat.uid !== process.getuid?.() || (stat.mode & 0o777) !== 0o600)
          throw new Error("unsafe resource staging entry");
        return [];
      }
      return [load(root, name)];
    } catch (error) {
      if (missing(error)) return [];
      throw error;
    }
  });
}

function publish(root: string, entry: ResourceRecord): void {
  const pending = join(root, `.${entry.id}.pending`);
  const fd = openSync(pending, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    writeFileSync(fd, JSON.stringify(schema.parse(entry)));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(pending, join(root, `${entry.id}.json`));
  const parent = openSync(root, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    fsyncSync(parent);
  } finally {
    closeSync(parent);
  }
}

function matches(entry: ResourceRecord): boolean {
  if (realpathSync(dirname(entry.path)) !== dirname(entry.path)) return false;
  const parent = lstatSync(dirname(entry.path));
  const target = lstatSync(entry.path);
  let kind = target.isFile();
  if (entry.kind === "tree") kind = target.isDirectory();
  if (entry.kind === "socket") kind = target.isSocket();
  return (
    kind &&
    !target.isSymbolicLink() &&
    target.nlink >= 1 &&
    target.dev === entry.target.dev &&
    target.ino === entry.target.ino &&
    target.uid === entry.target.uid &&
    parent.dev === entry.parent.dev &&
    parent.ino === entry.parent.ino &&
    parent.uid === entry.parent.uid
  );
}

export function registerResource(
  root: string,
  path: string,
  options: { kind: ResourceRecord["kind"]; owner?: ProcessIdentity; scope?: string },
): ResourceRecord {
  const ledger = directory(root, true);
  const observed = options.owner === undefined ? probeProcess(process.pid) : undefined;
  const owner = options.owner ?? (observed?.status === "alive" ? observed.identity : undefined);
  if (owner === undefined) throw new Error("resource owner identity unavailable");
  const canonical = join(realpathSync(dirname(path)), basename(path));
  const target = lstatSync(canonical);
  const parent = lstatSync(dirname(canonical));
  if (target.isSymbolicLink() || target.uid !== process.getuid?.() || (target.mode & 0o022) !== 0)
    throw new Error("resource must be private and owned");
  const entry: ResourceRecord = {
    version: 1,
    id: randomUUID(),
    createdAt: Date.now(),
    owner,
    path: canonical,
    kind: options.kind,
    target: { dev: target.dev, ino: target.ino, uid: target.uid },
    parent: { dev: parent.dev, ino: parent.ino, uid: parent.uid },
    scope: options.scope ?? null,
  };
  if (!matches(entry)) throw new Error("resource type changed");
  publish(ledger, entry);
  return schema.parse(entry);
}

export function releaseResource(root: string, entry: ResourceRecord): void {
  const ledger = directory(root, false);
  const current = load(ledger, `${entry.id}.json`);
  if (JSON.stringify(current) !== JSON.stringify(entry)) throw new Error("resource registration changed");
  try {
    if (!matches(entry)) throw new Error("resource identity changed");
    rmSync(entry.path, { recursive: entry.kind === "tree" });
  } catch (error) {
    if (!missing(error)) throw error;
  }
  unlinkSync(join(ledger, `${entry.id}.json`));
}

function state(entry: ResourceRecord, options: { now: number; probe: (pid: number) => ProcessObservation }): ResourceAction["result"] {
  if (options.now - entry.createdAt < 60_000) return "grace";
  const owner = options.probe(entry.owner.pid);
  if (owner.status === "unknown") return "unknown";
  if (owner.status === "alive" && owner.identity.startId === entry.owner.startId) return "live-owner";
  try {
    return matches(entry) ? "would-remove" : "identity-changed";
  } catch (error) {
    if (missing(error)) return "removed";
    throw error;
  }
}

function cleanup(
  root: string,
  entry: ResourceRecord,
  options: { dryRun: boolean; now: number; probe: (pid: number) => ProcessObservation; count: number; validate: () => void },
): ResourceAction["result"] {
  const result = state(entry, options);
  if (result === "removed" && !options.dryRun) {
    const current = state(entry, options);
    if (current !== "removed") return current;
    options.validate();
    unlinkSync(join(root, `${entry.id}.json`));
  }
  if (result !== "would-remove") return result;
  if (options.count >= 25) return "capped";
  if (options.dryRun) return result;
  const current = state(entry, options);
  if (current !== "would-remove") return current;
  options.validate();
  releaseResource(root, entry);
  return "removed";
}

export function reconcileResources(
  root: string,
  options: { dryRun?: boolean; now?: number; probe?: (pid: number) => ProcessObservation } = {},
): ResourceReport {
  const report: ResourceReport = { dryRun: options.dryRun ?? false, actions: [] };
  try {
    const ledger = directory(root, false);
    const original = lstatSync(ledger);
    const validate = () => {
      directory(ledger, false);
      const current = lstatSync(ledger);
      if (current.dev !== original.dev || current.ino !== original.ino) throw new Error("resource ledger directory changed");
    };
    const entries = readEntries(ledger).sort((a, b) => a.createdAt - b.createdAt);
    const dependencies = { now: options.now ?? Date.now(), probe: options.probe ?? probeProcess };
    let count = 0;
    for (const entry of entries) {
      validate();
      const result = cleanup(ledger, entry, { ...dependencies, dryRun: report.dryRun, count, validate });
      if (result === "would-remove" || result === "removed") count++;
      report.actions.push({ id: entry.id, pid: entry.owner.pid, result });
    }
  } catch (error) {
    if (!missing(error)) report.error = error instanceof Error ? error.message : String(error);
  }
  return report;
}
