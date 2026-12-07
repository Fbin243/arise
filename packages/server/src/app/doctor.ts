import { existsSync, statfsSync } from "node:fs";
import { OPENCODE_UNAVAILABLE } from "@arise/adapters";
import { evaluateHealth, parsePause, probeRuntimes, scanQuests } from "@arise/core";
import type { RuntimeScope, Store, WatchService } from "@arise/core";
import type { ConfigRuntime } from "./config-runtime.js";
import { healthFindings } from "./quest-health.js";

export interface DoctorScope {
  store: Store;
  home: string | null;
  runtimes: RuntimeScope;
  config: ConfigRuntime;
  watches: WatchService;
}

export type CheckStatus = "ok" | "warn" | "fail";

export interface DoctorCheck {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
}

export interface DoctorReport {
  status: CheckStatus;
  at: number;
  checks: DoctorCheck[];
}

export interface DoctorContext {
  stopFile: string;
  startedAt: number;
  exists: (path: string) => boolean;
}

export function defaultDoctorContext(stopFile: string): DoctorContext {
  return { stopFile, startedAt: Date.now(), exists: existsSync };
}

const GB = 1024 ** 3;
const RANK: Record<CheckStatus, number> = { ok: 0, warn: 1, fail: 2 };

function check(id: string, label: string, status: CheckStatus, detail: string): DoctorCheck {
  return { id, label, status, detail };
}

function worst(checks: DoctorCheck[]): CheckStatus {
  return checks.reduce<CheckStatus>((acc, c) => (RANK[c.status] > RANK[acc] ? c.status : acc), "ok");
}

function database(scope: DoctorScope): DoctorCheck {
  try {
    const answer = scope.store.integrity();
    return answer === "ok"
      ? check("database", "Database", "ok", "integrity ok")
      : check("database", "Database", "fail", String(answer ?? "no answer"));
  } catch (e) {
    return check("database", "Database", "fail", e instanceof Error ? e.message : String(e));
  }
}

function disk(scope: DoctorScope): DoctorCheck {
  const dir = scope.home ?? process.cwd();
  try {
    const s = statfsSync(dir);
    const free = Number(s.bavail) * Number(s.bsize);
    const detail = `${(free / GB).toFixed(1)} GB free`;
    if (free < GB) return check("disk", "Disk", "fail", detail);
    return check("disk", "Disk", free < 5 * GB ? "warn" : "ok", detail);
  } catch (e) {
    return check("disk", "Disk", "warn", e instanceof Error ? e.message : String(e));
  }
}

export const OPENCODE_HINT = "install the shared arise-managed OpenCode runtime to run agent steps";

async function runtime(scope: DoctorScope): Promise<DoctorCheck> {
  const probes = await probeRuntimes(scope.runtimes);
  if (probes.length === 0) return check("runtime", "Agent runtime", "ok", "no probe available");
  const down = probes.filter((p) => !p.ok);
  if (down.length === 0) return check("runtime", "Agent runtime", "ok", "reachable");
  if (down.every((p) => p.detail === OPENCODE_UNAVAILABLE))
    return check("runtime", "Agent runtime", "warn", `${OPENCODE_UNAVAILABLE}; ${OPENCODE_HINT}`);
  return check(
    "runtime",
    "Agent runtime",
    "fail",
    down.map((p) => (probes.length === 1 ? p.detail : `${p.runtime}: ${p.detail}`)).join("; "),
  );
}

function quests(scope: DoctorScope, now: number): DoctorCheck[] {
  const stuck: string[] = [];
  const old: string[] = [];
  for (const rt of scope.config.repos.values()) {
    const { findings } = scanQuests({ store: scope.store, config: rt.config, pipeline: rt.pipeline, repoId: rt.id, now, dry: true });
    for (const f of findings) (f.kind === "stuck" ? stuck : old).push(`${f.questId.slice(0, 8)} ${f.detail}`);
  }
  for (const item of healthFindings(scope.store)) {
    stuck.push(...item.stuck.map((f) => `${item.quest.slice(0, 8)} ${f.detail}`));
  }
  const quota = scope.store.stepState.pausedQuests().filter((r) => parsePause(r.pause)?.reason === "quota").length;
  const out: DoctorCheck[] = [];
  out.push(stuck.length > 0 ? check("stuck", "Stuck quests", "fail", stuck.join("; ")) : check("stuck", "Stuck quests", "ok", "none"));
  const waiting = [...old, ...(quota > 0 ? [`${String(quota)} paused on quota`] : [])];
  out.push(
    waiting.length > 0
      ? check("waiting", "Quests waiting for you", "warn", waiting.join("; "))
      : check("waiting", "Quests waiting for you", "ok", "none"),
  );
  return out;
}

function watchers(scope: DoctorScope, now: number): DoctorCheck {
  const factor = scope.config.baseConfig.recovery.watcherStaleFactor;
  const bad = scope.watches.records
    .list()
    .map((i) => ({
      i,
      h: evaluateHealth(i, {
        lastOkAt: scope.watches.records.lastOkAt(i.id),
        at: now,
        staleFactor: factor,
        runnable: scope.watches.isActive(i),
      }),
    }))
    .filter((x) => x.h.unhealthy);
  if (bad.length === 0) return check("watchers", "Watchers", "ok", "all healthy");
  return check("watchers", "Watchers", "warn", bad.map((x) => `${x.i.watcherId} ${x.i.id.slice(0, 8)}: ${x.h.detail}`).join("; "));
}

export async function runDoctor(scope: DoctorScope, ctx: DoctorContext, now = Date.now()): Promise<DoctorReport> {
  const checks: DoctorCheck[] = [
    check("daemon", "Daemon", "ok", `up ${String(Math.round((now - ctx.startedAt) / 60000))} min`),
    database(scope),
    disk(scope),
    await runtime(scope),
    ...quests(scope, now),
    watchers(scope, now),
  ];
  const problems = scope.config.baseProblems.length;
  checks.push(
    problems > 0
      ? check("registry", "Registries", "warn", `${String(problems)} problems:\n${scope.config.baseProblems.join("\n")}`)
      : check("registry", "Registries", "ok", "valid"),
  );
  checks.push(
    ctx.exists(ctx.stopFile)
      ? check("stop", "Global stop", "warn", "STOP file present; quests are halted")
      : check("stop", "Global stop", "ok", "not engaged"),
  );
  return { status: worst(checks), at: now, checks };
}
