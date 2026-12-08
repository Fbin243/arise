import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { probeProcess, probeProcessGroup, type ProcessIdentity } from "./process-identity.js";
import { openProcessLedger, type ProcessRecord } from "./process-ledger.js";
import { inheritedEnvironment, processSupervisorArgv } from "./process-supervisor.js";
import { settleProcessGroup } from "./process-settle.js";

export interface ManagedProcessOptions {
  cwd?: string | undefined;
  env?: Record<string, string | undefined> | undefined;
  argv0?: string | undefined;
  root?: string | undefined;
  output?: "pipe" | "ignore";
  handoff?: boolean;
  logFile?: string;
  parent?: ProcessIdentity;
}

export interface ManagedProcess {
  pid: number;
  readonly commandIdentity: ProcessIdentity | undefined;
  readonly exitCode: number | null;
  stdin: Bun.FileSink;
  stdout: ReadableStream<Uint8Array>;
  stderr: ReadableStream<Uint8Array>;
  exited: Promise<number>;
  kill(): void;
  detach(): void;
}

const completion = z.object({ type: z.literal("completed"), exitCode: z.number().int() });
const failure = z.object({ type: z.literal("failed"), error: z.string() });
const started = z.object({
  type: z.literal("started"),
  identity: z.object({ pid: z.number().int().min(2), startId: z.string().min(1), groupId: z.number().int().positive() }).optional(),
});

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

function handedOff(root: string, entry: ProcessRecord | undefined, owner: ProcessIdentity): ProcessRecord {
  const current = openProcessLedger(root)
    .read()
    .find((value) => value.id === entry?.id);
  if (current === undefined || current.owner.pid === owner.pid) throw new Error("process handoff acknowledgement missing");
  const observed = probeProcess(current.owner.pid);
  if (observed.status !== "alive" || observed.identity.startId !== current.owner.startId)
    throw new Error("process handoff identity changed");
  return current;
}

interface RegistrationState {
  completed: number | undefined;
  entry: ProcessRecord | undefined;
  started: boolean;
  commandIdentity: ProcessIdentity | undefined;
  detached: boolean;
}

function receiver(
  context: { root: string; owner: ProcessIdentity; handoff: boolean; ready: ReturnType<typeof Promise.withResolvers<void>> },
  state: RegistrationState,
) {
  return (message: unknown, supervisor: { pid: number; send(message: object): void }): void => {
    const done = completion.safeParse(message);
    const failed = failure.safeParse(message);
    if (done.success) state.completed = done.data.exitCode;
    if (failed.success) context.ready.reject(new Error(failed.data.error));
    try {
      if (messageType(message) === "registered") {
        state.entry = registration(context.root, supervisor.pid, context.owner);
        supervisor.send({ type: "ack", id: state.entry.id });
      }
      if (messageType(message) === "started") {
        state.commandIdentity = started.parse(message).identity;
        if (context.handoff) {
          state.entry = handedOff(context.root, state.entry, context.owner);
          state.commandIdentity = state.entry.owner;
        }
        state.started = true;
        context.ready.resolve();
      }
    } catch (error) {
      context.ready.reject(error);
    }
  };
}

export async function spawnManaged(command: string[], options: ManagedProcessOptions): Promise<ManagedProcess> {
  const owner = currentOwner();
  const root = openProcessLedger(ownershipRoot(options), true).root;
  let exitCode: number | null = null;
  const state: RegistrationState = { completed: undefined, entry: undefined, started: false, commandIdentity: undefined, detached: false };
  const ready = Promise.withResolvers<void>();
  const child = Bun.spawn(processSupervisorArgv(), {
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    env: options.env ?? inheritedEnvironment(),
    detached: true,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    ipc: receiver({ root, owner, handoff: options.handoff ?? false, ready }, state),
  });
  child.send({
    command,
    argv0: options.argv0,
    output: options.output ?? "pipe",
    handoff: options.handoff ?? false,
    logFile: options.logFile,
    parent: options.parent,
    root,
    owner,
  });
  const exited = child.exited.then(async (code) => {
    exitCode = state.completed ?? code;
    if (!state.started) ready.reject(new Error("process supervisor exited before execution"));
    if (!state.detached && state.entry !== undefined) {
      await settleProcessGroup(state.entry.process.groupId);
      forget(root, state.entry);
    }
    return exitCode;
  });
  try {
    await ready.promise;
    if (state.entry === undefined) throw new Error("process registration acknowledgement missing");
  } catch (error) {
    child.kill("SIGTERM");
    await exited;
    throw error;
  }
  return {
    pid: child.pid,
    commandIdentity: state.commandIdentity,
    get exitCode() {
      return exitCode;
    },
    stdin: child.stdin,
    stdout: child.stdout,
    stderr: child.stderr,
    exited,
    kill: () => child.kill("SIGTERM"),
    detach: () => {
      if (options.handoff !== true) throw new Error("detaching requires a durable ownership handoff");
      state.detached = true;
      child.disconnect();
      child.unref();
    },
  };
}
