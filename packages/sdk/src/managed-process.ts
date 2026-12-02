import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { probeProcess, probeProcessGroup, type ProcessIdentity } from "./process-identity.js";
import { openProcessLedger, type ProcessRecord } from "./process-ledger.js";
import { inheritedEnvironment, processSupervisorArgv } from "./process-supervisor.js";

export interface ManagedProcessOptions {
  cwd?: string | undefined;
  env?: Record<string, string | undefined> | undefined;
  argv0?: string | undefined;
  root?: string | undefined;
  output?: "pipe" | "ignore";
}

export interface ManagedProcess {
  pid: number;
  readonly exitCode: number | null;
  stdin: Bun.FileSink;
  stdout: ReadableStream<Uint8Array>;
  stderr: ReadableStream<Uint8Array>;
  exited: Promise<number>;
  kill(): void;
}

const completion = z.object({ type: z.literal("completed"), exitCode: z.number().int() });
const failure = z.object({ type: z.literal("failed"), error: z.string() });

function messageType(message: unknown): unknown {
  if (typeof message !== "object" || message === null || !("type" in message)) return undefined;
  return message.type;
}

function registration(root: string, pid: number, owner: ProcessIdentity): ProcessRecord {
  const current = probeProcess(pid);
  if (current.status !== "alive" || current.identity.groupId !== pid) throw new Error("process supervisor identity unavailable");
  const entry = openProcessLedger(root)
    .read()
    .find(
      (item) =>
        item.process.pid === pid &&
        item.process.startId === current.identity.startId &&
        item.owner.pid === owner.pid &&
        item.owner.startId === owner.startId &&
        item.owner.groupId === owner.groupId,
    );
  if (entry === undefined) throw new Error("process registration acknowledgement missing");
  return entry;
}

function currentOwner() {
  const owner = probeProcess(process.pid);
  if (owner.status !== "alive") throw new Error("process owner identity unavailable");
  return owner.identity;
}

function forget(root: string, entry: ProcessRecord | undefined): void {
  if (entry === undefined || probeProcess(entry.process.pid).status !== "dead") return;
  if (probeProcessGroup(entry.process.groupId) !== "empty") return;
  openProcessLedger(root).remove(entry);
}

function ownershipRoot(options: ManagedProcessOptions): string {
  const home = options.env?.["ARISE_HOME"] ?? Bun.env["ARISE_HOME"];
  return options.root ?? join(typeof home === "string" ? home : join(homedir(), ".arise"), "state", "ownership");
}

export async function spawnManaged(command: string[], options: ManagedProcessOptions): Promise<ManagedProcess> {
  const owner = currentOwner();
  const root = openProcessLedger(ownershipRoot(options), true).root;
  let completed: number | undefined;
  let exitCode: number | null = null;
  let entry: ProcessRecord | undefined;
  let started = false;
  const ready = Promise.withResolvers<void>();
  const child = Bun.spawn(processSupervisorArgv(), {
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    env: options.env ?? inheritedEnvironment(),
    detached: true,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    ipc: (message: unknown, supervisor) => {
      const done = completion.safeParse(message);
      const failed = failure.safeParse(message);
      if (done.success) completed = done.data.exitCode;
      if (failed.success) ready.reject(new Error(failed.data.error));
      if (messageType(message) === "registered") {
        try {
          entry = registration(root, supervisor.pid, owner);
          supervisor.send({ type: "ack", id: entry.id });
        } catch (error) {
          ready.reject(error);
        }
      }
      if (messageType(message) === "started") {
        started = true;
        ready.resolve();
      }
    },
  });
  child.send({ command, argv0: options.argv0, output: options.output ?? "pipe", root, owner });
  const exited = child.exited.then((code) => {
    exitCode = completed ?? code;
    if (!started) ready.reject(new Error("process supervisor exited before execution"));
    forget(root, entry);
    return exitCode;
  });
  try {
    await ready.promise;
    if (entry === undefined) throw new Error("process registration acknowledgement missing");
  } catch (error) {
    child.kill("SIGTERM");
    await exited;
    throw error;
  }
  return {
    pid: child.pid,
    get exitCode() {
      return exitCode;
    },
    stdin: child.stdin,
    stdout: child.stdout,
    stderr: child.stderr,
    exited,
    kill: () => child.kill("SIGTERM"),
  };
}
