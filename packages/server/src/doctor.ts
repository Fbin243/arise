import { statfsSync } from "node:fs";
import { PAUSE_KEY, evaluateHealth, parsePause, scanQuests } from "@arise/core";
import type { Engine } from "./engine.js";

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

const GB = 1024 ** 3;
const RANK: Record<CheckStatus, number> = { ok: 0, warn: 1, fail: 2 };

function check(id: string, label: string, status: CheckStatus, detail: string): DoctorCheck {
  return { id, label, status, detail };
}

function worst(checks: DoctorCheck[]): CheckStatus {
  return checks.reduce<CheckStatus>((acc, c) => (RANK[c.status] > RANK[acc] ? c.status : acc), "ok");
}

function database(engine: Engine): DoctorCheck {
  try {
    const row = engine.store.db.prepare("PRAGMA quick_check").get() as { quick_check?: string } | undefined;
    return row?.quick_check === "ok"
      ? check("database", "Database", "ok", "integrity ok")
      : check("database", "Database", "fail", String(row?.quick_check ?? "no answer"));
  } catch (e) {
    return check("database", "Database", "fail", e instanceof Error ? e.message : String(e));
  }
}

function disk(engine: Engine): DoctorCheck {
  const dir = engine.home ?? process.cwd();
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

async function runtime(engine: Engine): Promise<DoctorCheck> {
  const ping = engine.ports.runtime.ping?.bind(engine.ports.runtime);
  if (ping === undefined) return check("runtime", "Agent runtime", "ok", "no probe available");
  try {
    await ping();
    return check("runtime", "Agent runtime", "ok", "reachable");
  } catch (e) {
    return check("runtime", "Agent runtime", "fail", e instanceof Error ? e.message : String(e));
  }
}

function quests(engine: Engine, now: number): DoctorCheck[] {
  const stuck: string[] = [];
  const old: string[] = [];
  for (const rt of engine.repos.values()) {
    const { findings } = scanQuests({ store: engine.store, config: rt.config, pipeline: rt.pipeline, repoId: rt.id, now, dry: true });
    for (const f of findings) (f.kind === "stuck" ? stuck : old).push(`${f.questId.slice(0, 8)} ${f.detail}`);
  }
  const paused = engine.store.db.prepare("SELECT value FROM quest_facts WHERE key = ?").all(PAUSE_KEY) as { value: string }[];
  const quota = paused.filter((r) => parsePause(JSON.parse(r.value))?.reason === "quota").length;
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

function watchers(engine: Engine, now: number): DoctorCheck {
  const factor = engine.baseConfig.recovery.watcherStaleFactor;
  const bad = engine.watches.records
    .list()
    .map((i) => ({ i, h: evaluateHealth(i, engine.watches.records.lastOkAt(i.id), now, factor, engine.watches.isActive(i)) }))
    .filter((x) => x.h.unhealthy);
  if (bad.length === 0) return check("watchers", "Watchers", "ok", "all healthy");
  return check("watchers", "Watchers", "warn", bad.map((x) => `${x.i.watcherId} ${x.i.id.slice(0, 8)}: ${x.h.detail}`).join("; "));
}

export async function runDoctor(engine: Engine, ctx: DoctorContext, now = Date.now()): Promise<DoctorReport> {
  const checks: DoctorCheck[] = [
    check("daemon", "Daemon", "ok", `up ${String(Math.round((now - ctx.startedAt) / 60000))} min`),
    database(engine),
    disk(engine),
    await runtime(engine),
    ...quests(engine, now),
    watchers(engine, now),
  ];
  const problems = engine.baseProblems.length;
  checks.push(
    problems > 0
      ? check("registry", "Registries", "warn", `${String(problems)} problems; see the pipelines and bots pages`)
      : check("registry", "Registries", "ok", "valid"),
  );
  checks.push(
    ctx.exists(ctx.stopFile)
      ? check("stop", "Global stop", "warn", "STOP file present; quests are halted")
      : check("stop", "Global stop", "ok", "not engaged"),
  );
  return { status: worst(checks), at: now, checks };
}
