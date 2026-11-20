import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { type StartRequest, startsOf } from "@arise/core";
import type { Engine, RepoRuntime } from "./engine.js";

export const START_EVENT = "quest.start";

export interface StartReport {
  lines: string[];
  started: number;
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

async function repoOf(engine: Engine, ref: string): Promise<RepoRuntime> {
  try {
    return engine.repoByRef(ref);
  } catch {
    if (!isAbsolute(ref) || !existsSync(join(ref, ".git"))) throw new Error(`unknown repository ${ref}`);
  }
  const rt = engine.addRepo(ref);
  await engine.reconcileIntegrations();
  await engine.repoAdded(ref);
  return rt;
}

function dedupeKey(req: StartRequest): string | undefined {
  return req.dedupeKey === undefined ? undefined : `${req.pipeline ?? "default"}:${req.dedupeKey}`;
}

function questId(payload: Record<string, unknown>): string | undefined {
  return typeof payload.quest === "string" ? payload.quest : undefined;
}

function chainActive(engine: Engine, id: string, seen: Set<string>): boolean {
  if (seen.has(id)) return false;
  seen.add(id);
  const row = engine.store.quests.get(id);
  if (row === undefined) return false;
  if (row.terminated === 0 && row.completed === 0) return true;
  return engine.store.links.children(id).some((child) => chainActive(engine, child, seen));
}

function alreadyStarted(engine: Engine, key: string): boolean {
  const prior = engine.store.events.bus([START_EVENT], 0).filter((e) => e.key === key);
  if (prior.length === 0) return false;
  const active = prior.some((e) => {
    const id = questId(e.payload);
    return id !== undefined && chainActive(engine, id, new Set());
  });
  if (!active) engine.store.events.remove(START_EVENT, key);
  return active;
}

async function startOne(engine: Engine, source: string, req: StartRequest): Promise<string | undefined> {
  const key = dedupeKey(req);
  if (key !== undefined && alreadyStarted(engine, key)) return undefined;
  const rt = req.repo === undefined ? engine.resolveRepo(undefined, req.pipeline) : await repoOf(engine, req.repo);
  const facts = req.pipeline === undefined ? { "intake.mode": "autonomous", ...req.facts } : req.facts;
  const id = await engine.quest(rt?.id ?? null, req.prompt, {
    ...(req.pipeline === undefined ? {} : { pipeline: req.pipeline }),
    facts,
    ...(Object.keys(req.labels).length === 0 ? {} : { labels: req.labels }),
  });
  engine.bus.emit(
    START_EVENT,
    { quest: id, pipeline: engine.store.quests.must(id).pipeline, repo: rt?.name ?? null },
    { source, ...(key === undefined ? {} : { key }) },
  );
  return `quest ${id.slice(0, 8)} started on ${rt?.name ?? "no repo"}`;
}

export async function startQuests(engine: Engine, source: string, raw: unknown): Promise<StartReport> {
  const lines: string[] = [];
  let started = 0;
  for (const req of startsOf(raw)) {
    try {
      const line = await startOne(engine, source, req);
      if (line === undefined) continue;
      started++;
      lines.push(line);
    } catch (e) {
      lines.push(`start ${req.dedupeKey ?? req.pipeline ?? "request"} failed: ${message(e)}`);
    }
  }
  return { lines, started };
}
