import { closeSync, constants, copyFileSync, fstatSync, mkdirSync, openSync, readSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { processLockDeps } from "../packages/server/src/boot/home-lock.ts";
import { journalDir, readEvents } from "../packages/server/src/upgrade/journal.ts";

interface Fixture {
  home: string;
  dest: string;
  evidence: string;
  operation: string | undefined;
  redactions: readonly string[];
  write?: (text: string) => void;
}

function tail(path: string): string {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error("not a regular fixture file");
    const buffer = Buffer.alloc(Math.min(stat.size, 4096));
    const count = readSync(fd, buffer, 0, buffer.length, Math.max(0, stat.size - buffer.length));
    const text = buffer.subarray(0, count).toString("utf8");
    if (stat.size > buffer.length) {
      const newline = text.indexOf("\n");
      return newline < 0 ? "" : text.slice(newline + 1);
    }
    return text;
  } finally {
    closeSync(fd);
  }
}

function redact(text: string, redactions: readonly string[]): string {
  let result = text;
  for (const value of redactions) {
    if (value !== "") result = result.replaceAll(value, "[redacted]");
  }
  return result
    .split("\n")
    .map((line) =>
      /token|nonce|password|authorization|secret|private.key|bearer/i.test(line) ? "[sensitive fixture line redacted]" : line,
    )
    .join("\n");
}

function capture<T>(work: () => T): T | { diagnosticError: string; code: string | null } {
  try {
    return work();
  } catch (error) {
    return {
      diagnosticError: error instanceof Error ? error.name : "unknown diagnostic error",
      code: error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : null,
    };
  }
}

function owner(path: string) {
  const parsed: unknown = JSON.parse(tail(path));
  if (typeof parsed !== "object" || parsed === null) throw new Error("invalid fixture owner");
  const fields = Object.fromEntries(Object.entries(parsed));
  const pid: unknown = fields["pid"];
  const startId: unknown = fields["startId"];
  return {
    pid: typeof pid === "number" ? pid : null,
    startId: typeof startId === "string" ? startId.slice(0, 128) : null,
  };
}

function operationState(fixture: Fixture) {
  if (fixture.operation === undefined) return null;
  const dir = journalDir(fixture.home, fixture.operation);
  const events = readEvents(dir);
  return {
    events: events.slice(-16).map((event) => ({ seq: event.seq, at: event.at, type: event.type })),
    result: capture(() => {
      const value: unknown = JSON.parse(tail(join(dir, "result.json")));
      if (typeof value !== "object" || value === null) throw new Error("invalid fixture result");
      const outcome: unknown = Object.entries(value).find(([key]) => key === "outcome")?.[1];
      return outcome === "committed" || outcome === "rolled-back" || outcome === "aborted" || outcome === "recovery-required"
        ? outcome
        : null;
    }),
    processes: events
      .filter((event) => event.type === "worker-ready" || event.type === "candidate-started")
      .slice(-8)
      .map((event) => {
        const pid = event.data["pid"];
        if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid < 1) return null;
        return {
          kind: event.type,
          pid,
          recordedStartId: typeof event.data["startId"] === "string" ? event.data["startId"].slice(0, 128) : null,
          alive: processLockDeps.alive(pid),
          startId: processLockDeps.startId(pid),
          ps: capture(() => {
            const result = Bun.spawnSync(["/bin/ps", "-o", "pid=,ppid=,pgid=,stat=,lstart=", "-p", String(pid)], {
              stdout: "pipe",
              stderr: "ignore",
              timeout: 1000,
            });
            return { exitCode: result.exitCode, text: result.stdout.toString().slice(0, 512) };
          }),
        };
      }),
  };
}

function snapshot(fixture: Fixture) {
  return {
    diagnosis: "upgrade fixture cleanup root cause UNPROVEN",
    at: Date.now(),
    operation: capture(() => operationState(fixture)),
    transaction: capture(() => owner(join(fixture.home, "state/upgrade.lock"))),
    installation: capture(() => owner(join(dirname(fixture.dest), ".arise-upgrade.lock"))),
    homeOwner: capture(() => owner(join(fixture.home, "state/home.lock"))),
    workerLog: capture(() => redact(tail(join(fixture.home, "logs/upgrade-worker.log")), fixture.redactions)),
  };
}

function preserve(fixture: Fixture, text: string): void {
  mkdirSync(fixture.evidence, { recursive: true, mode: 0o700 });
  writeFileSync(join(fixture.evidence, "cleanup-diagnostics.json"), text, { mode: 0o600 });
  const source = join(fixture.home, "logs/upgrade-worker.log");
  const fd = openSync(source, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if (!fstatSync(fd).isFile()) throw new Error("not a regular fixture log");
    copyFileSync(source, join(fixture.evidence, "upgrade-worker.log"));
  } finally {
    closeSync(fd);
  }
}

export function retainCleanupEvidence(fixture: Fixture): void {
  preserve(fixture, JSON.stringify(snapshot(fixture)));
}

export function cleanupFailure(error: unknown, fixture: Fixture): unknown {
  const text = JSON.stringify(snapshot(fixture));
  const saved = capture(() => preserve(fixture, text));
  try {
    const write = fixture.write ?? ((value: string) => process.stderr.write(value));
    write(`[upgrade fixture cleanup failure] ${text.slice(0, 16_384)}\n[private evidence] ${JSON.stringify(saved ?? "saved")}\n`);
    return error;
  } catch (diagnosticError) {
    return new AggregateError([error, diagnosticError], "fixture cleanup failed; diagnostic output also failed", { cause: error });
  }
}
