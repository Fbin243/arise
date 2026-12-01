import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

export interface ProcessIdentity {
  pid: number;
  startId: string;
  groupId: number;
}

export type ProcessObservation = { status: "alive"; identity: ProcessIdentity } | { status: "dead" | "unknown" };

export interface ProcessProbeDeps {
  platform: string;
  signal(pid: number): void;
  read(path: string): string;
  query(pid: number): string;
}

const system: ProcessProbeDeps = {
  platform: process.platform,
  signal: (pid) => process.kill(pid, 0),
  read: (path) => readFileSync(path, "utf8"),
  query: (pid) =>
    execFileSync("/bin/ps", ["-o", "pgid=,lstart=", "-p", String(pid)], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 1000,
      env: { LC_ALL: "C", TZ: "UTC" },
    }),
};

function positiveInteger(value: string | undefined): number | undefined {
  if (value === undefined || !/^\d+$/.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function linuxIdentity(pid: number, stat: string): ProcessIdentity | undefined {
  if (!stat.startsWith(`${String(pid)} (`)) return undefined;
  const fields = stat
    .slice(stat.lastIndexOf(")") + 2)
    .trim()
    .split(/\s+/);
  const groupId = positiveInteger(fields[2]);
  const startId = fields[19];
  if (groupId === undefined || startId === undefined || !/^\d+$/.test(startId)) return undefined;
  return { pid, groupId, startId };
}

function darwinIdentity(pid: number, output: string): ProcessIdentity | undefined {
  const match = /^\s*(\d+)\s+([A-Z][a-z]{2} [A-Z][a-z]{2}\s+\d{1,2} \d{2}:\d{2}:\d{2} \d{4})\s*$/.exec(output);
  const groupId = positiveInteger(match?.[1]);
  const startId = match?.[2];
  if (groupId === undefined || startId === undefined) return undefined;
  return { pid, groupId, startId: `utc:${startId}` };
}

function readIdentity(pid: number, deps: ProcessProbeDeps): ProcessIdentity | undefined {
  if (deps.platform === "linux") return linuxIdentity(pid, deps.read(`/proc/${String(pid)}/stat`));
  if (deps.platform === "darwin") return darwinIdentity(pid, deps.query(pid));
  return undefined;
}

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && Reflect.get(error, "code") === code;
}

export function probeProcess(pid: number, deps: ProcessProbeDeps = system): ProcessObservation {
  if (!Number.isSafeInteger(pid) || pid < 1) return { status: "unknown" };
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      deps.signal(pid);
    } catch (error) {
      const dead = hasCode(error, "ESRCH");
      return { status: dead ? "dead" : "unknown" };
    }
    try {
      const identity = readIdentity(pid, deps);
      return identity === undefined ? { status: "unknown" } : { status: "alive", identity };
    } catch (error) {
      if (!hasCode(error, "ETIMEDOUT")) return { status: "unknown" };
    }
  }
  return { status: "unknown" };
}

export function probeProcessGroup(groupId: number, signal: (pid: number) => void = system.signal): "present" | "empty" | "unknown" {
  if (!Number.isSafeInteger(groupId) || groupId <= 1) return "unknown";
  try {
    signal(-groupId);
    return "present";
  } catch (error) {
    return hasCode(error, "ESRCH") ? "empty" : "unknown";
  }
}
