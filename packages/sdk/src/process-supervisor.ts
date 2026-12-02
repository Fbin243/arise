import { join } from "node:path";
import { z } from "zod";
import { probeProcess, type ProcessIdentity } from "./process-identity.js";
import { openProcessLedger, type ProcessRecord } from "./process-ledger.js";
import type { ProcessObservation } from "./process-identity.js";

const request = z
  .object({
    command: z.array(z.string()).min(1),
    argv0: z.string().optional(),
    output: z.enum(["pipe", "ignore"]).default("pipe"),
    root: z.string(),
    owner: z.object({ pid: z.number().int().min(2), startId: z.string().min(1), groupId: z.number().int().min(1) }),
  })
  .strict();

export interface SupervisorDeps {
  pid: number;
  probe(pid: number): ProcessObservation;
  register(root: string, owner: ProcessIdentity, child: ProcessIdentity): ProcessRecord;
  send(message: object): Promise<boolean>;
  receive(): Promise<unknown>;
  launch(
    command: string[],
    options: { argv0: string | undefined; output: "pipe" | "ignore"; parent: ProcessIdentity },
  ): { exited: Promise<number> };
  signal(group: number, kind: NodeJS.Signals): void;
  onSignal(stop: () => void): void;
  watch(check: () => void): () => void;
  escalate(kill: () => void): void;
}

function sameProcess(expected: ProcessIdentity, deps: SupervisorDeps): boolean | undefined {
  const current = deps.probe(expected.pid);
  if (current.status === "unknown") return undefined;
  return current.status === "alive" && current.identity.startId === expected.startId && current.identity.groupId === expected.groupId;
}

function signalGroup(identity: ProcessIdentity, signal: NodeJS.Signals, deps: SupervisorDeps): void {
  if (identity.pid !== deps.pid || identity.groupId !== deps.pid || sameProcess(identity, deps) !== true)
    throw new Error("supervisor group identity changed");
  deps.signal(identity.groupId, signal);
}

function send(message: object): Promise<boolean> {
  return new Promise((resolve) => {
    if (process.send === undefined || process.connected === false) {
      resolve(false);
      return;
    }
    process.send(message, (error: Error | null | undefined) => {
      resolve(error === null || error === undefined);
    });
  });
}

export function inheritedEnvironment(): Record<string, string> {
  return Object.fromEntries(Object.entries(Bun.env).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

const system: SupervisorDeps = {
  pid: process.pid,
  probe: probeProcess,
  register: (root, owner, child) => openProcessLedger(root).register(owner, child),
  send,
  receive: () => new Promise<unknown>((resolve) => process.once("message", resolve)),
  launch: (command, options) =>
    Bun.spawn(command, {
      ...(options.argv0 === undefined ? {} : { argv0: options.argv0 }),
      env: {
        ...inheritedEnvironment(),
        ARISE_PARENT_PID: String(options.parent.pid),
        ARISE_PARENT_START_ID: options.parent.startId,
      },
      stdin: "inherit",
      stdout: options.output === "ignore" ? "ignore" : "inherit",
      stderr: options.output === "ignore" ? "ignore" : "inherit",
    }),
  signal: (group, kind) => process.kill(-group, kind),
  onSignal: (stop) => {
    process.on("SIGTERM", stop);
    process.on("SIGINT", stop);
  },
  watch: (check) => {
    const timer = setInterval(check, 250);
    return () => clearInterval(timer);
  },
  escalate: (kill) => {
    setTimeout(kill, 2000);
  },
};

async function supervise(input: z.infer<typeof request>, deps: SupervisorDeps): Promise<void> {
  const observed = deps.probe(deps.pid);
  if (observed.status !== "alive" || observed.identity.groupId !== deps.pid) throw new Error("supervisor identity unavailable");
  const self = observed.identity;
  const entry = deps.register(input.root, input.owner, self);
  let stopping = false;
  const stop = (): void => {
    if (stopping) return;
    stopping = true;
    signalGroup(self, "SIGTERM", deps);
    deps.escalate(() => signalGroup(self, "SIGKILL", deps));
  };
  deps.onSignal(stop);
  const check = (): void => {
    if (sameProcess(input.owner, deps) === false) stop();
  };
  check();
  if (stopping) return;
  const cancel = deps.watch(check);
  const acknowledged = deps.receive();
  if (!(await deps.send({ type: "registered", entry }))) {
    stop();
    return;
  }
  const ack = z.object({ type: z.literal("ack"), id: z.literal(entry.id) }).safeParse(await acknowledged);
  if (!ack.success) {
    stop();
    return;
  }
  if (sameProcess(input.owner, deps) !== true) {
    stop();
    return;
  }
  try {
    const child = deps.launch(input.command, { argv0: input.argv0, output: input.output, parent: self });
    const [exitCode] = await Promise.all([
      child.exited,
      deps.send({ type: "started" }).then((sent) => {
        if (!sent) stop();
      }),
    ]);
    const reported = await deps.send({ type: "completed", exitCode });
    if (!reported && !stopping) stop();
  } finally {
    cancel();
    signalGroup(self, "SIGKILL", deps);
  }
}

export async function processSupervisorMain(deps: SupervisorDeps = system): Promise<number> {
  const timer = setTimeout(() => process.exit(1), 5000);
  try {
    const input = await deps.receive();
    clearTimeout(timer);
    await supervise(request.parse(input), deps);
    return 0;
  } catch (error) {
    clearTimeout(timer);
    const reported = await deps.send({ type: "failed", error: error instanceof Error ? error.message : String(error) });
    if (!reported) process.stderr.write("arise: process supervisor failed before completion\n");
    return 1;
  }
}

export function processSupervisorArgv(): string[] {
  if (Bun.main.startsWith("/$bunfs/")) return [process.execPath, "__arise-process-supervisor"];
  const source = `import { processSupervisorMain } from ${JSON.stringify(join(import.meta.dir, "process-supervisor.ts"))}; process.exit(await processSupervisorMain());`;
  return [process.execPath, "-e", source];
}
