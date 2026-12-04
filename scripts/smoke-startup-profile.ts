import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { arch, cpus, loadavg, platform, release } from "node:os";
import { join } from "node:path";
import { startupClockNs } from "../packages/server/src/boot/startup-clock.ts";

const MAX_PROBES = 800;
export const POLL_INTERVAL_MS = 25;
export const PROBE_TIMEOUT_MS = 1000;

function procData(pid: number | "self", file: string): string | null {
  if (platform() !== "linux") return null;
  try {
    return readFileSync(`/proc/${pid}/${file}`, "utf8").trim();
  } catch {
    return null;
  }
}

function counters(pid: number | "self") {
  return { scheduling: procData(pid, "schedstat"), io: procData(pid, "io") };
}

function breakdown(path: string | undefined, launchNs: bigint | null) {
  if (path === undefined || launchNs === null) return [];
  const rows = readFileSync(path, "utf8").trim().split("\n");
  let previous = { ns: launchNs, cpuUs: 0 };
  return rows.flatMap((row) => {
    const match = /^\{"phase":"([a-z-]+)","ns":"(\d+)","cpuUs":\{"user":(\d+),"system":(\d+)\}\}$/.exec(row);
    if (match?.[1] === undefined || match[2] === undefined) return [];
    const point = { ns: BigInt(match[2]), cpuUs: Number(match[3]) + Number(match[4]) };
    const result = {
      phase: match[1],
      sinceLaunchMs: Number(point.ns - launchNs) / 1e6,
      sincePreviousMs: Number(point.ns - previous.ns) / 1e6,
      cpuSincePreviousMs: (point.cpuUs - previous.cpuUs) / 1000,
    };
    previous = point;
    return [result];
  });
}

export class SmokeStartupProfile {
  readonly childPath: string | undefined;
  private readonly probes: { startMs: number; endMs: number; outcome: string | number }[] = [];
  private parentBefore: ReturnType<typeof counters> | null = null;
  private parentCpuBefore: NodeJS.CpuUsage | undefined;
  private health: { parent: ReturnType<typeof counters>; child: ReturnType<typeof counters>; parentCpuUs: NodeJS.CpuUsage } | null = null;
  private launchNs: bigint | null = null;
  private observationMs: number | null = null;
  versionMs: number | null = null;
  startupMs: number | null = null;
  spawnReturnedMs: number | null = null;

  constructor(
    private readonly directory: string,
    private readonly label: string,
    traceChild: boolean,
  ) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.childPath = traceChild ? join(directory, `${label}-child.jsonl`) : undefined;
    if (this.childPath !== undefined) writeFileSync(this.childPath, "", { flag: "wx", mode: 0o600 });
  }

  beforeLaunch(): void {
    this.parentBefore = counters("self");
    this.parentCpuBefore = process.cpuUsage();
    this.launchNs = startupClockNs();
  }

  elapsedMs(): number {
    if (this.launchNs === null) throw new Error("startup diagnostic launch clock has not started");
    return Number(startupClockNs() - this.launchNs) / 1e6;
  }

  probe(begin: number, end: number, outcome: string | number): void {
    if (this.probes.length < MAX_PROBES) {
      this.probes.push({ startMs: begin, endMs: end, outcome });
    }
  }

  observed(pid: number, elapsed: number): void {
    this.startupMs = elapsed;
    this.observationMs = this.elapsedMs();
    this.health = {
      parentCpuUs: process.cpuUsage(this.parentCpuBefore),
      parent: counters("self"),
      child: counters(pid),
    };
  }

  save(): void {
    const raw = {
      runner: {
        platform: platform(),
        arch: arch(),
        kernel: release(),
        cpu: cpus()[0]?.model,
        cores: cpus().length,
        loadavg: loadavg(),
        image: Bun.env["ImageOS"],
        imageVersion: Bun.env["ImageVersion"],
        workflowSha: Bun.env["GITHUB_SHA"],
        run: Bun.env["GITHUB_RUN_ID"],
        attempt: Bun.env["GITHUB_RUN_ATTEMPT"],
        bun: Bun.version,
      },
      clock: "CLOCK_MONOTONIC",
      launchNs: this.launchNs?.toString() ?? null,
      spawnReturnedMs: this.spawnReturnedMs,
      startupMs: this.startupMs,
      observationMs: this.observationMs,
      precedingVersionMs: this.versionMs,
      pollIntervalMs: POLL_INTERVAL_MS,
      probeTimeoutMs: PROBE_TIMEOUT_MS,
      parentBefore: this.parentBefore,
      health: this.health,
      probes: this.probes,
      phases: breakdown(this.childPath, this.launchNs),
    };
    writeFileSync(join(this.directory, `${this.label}-parent.json`), `${JSON.stringify(raw, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  }
}
