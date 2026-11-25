import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { type StartRequest, startsOf } from "@arise/core";
import type { QuestService, RepoRuntime } from "./quest-service.js";

export const START_EVENT = "quest.start";

export interface StartReport {
  lines: string[];
  started: number;
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

async function repoOf(engine: QuestService, ref: string): Promise<RepoRuntime> {
  try {
    return engine.config.repoByRef(ref);
  } catch {
    if (!isAbsolute(ref) || !existsSync(join(ref, ".git"))) throw new Error(`unknown repository ${ref}`);
  }
  return await engine.connectRepo(ref);
}

function dedupeKey(req: StartRequest): string | undefined {
  return req.dedupeKey === undefined ? undefined : `${req.pipeline ?? "default"}:${req.dedupeKey}`;
}

function repoNameOf(engine: QuestService, id: string): string | null {
  const repoId = engine.store.quests.must(id).repo_id;
  return repoId === null ? null : (engine.store.repos.get(repoId)?.name ?? null);
}

function questId(payload: Record<string, unknown>): string | undefined {
  return typeof payload["quest"] === "string" ? payload["quest"] : undefined;
}

function chainActive(engine: QuestService, id: string, seen: Set<string>): boolean {
  if (seen.has(id)) return false;
  seen.add(id);
  const row = engine.store.quests.get(id);
  if (row === undefined) return false;
  if (row.terminated === 0 && row.completed === 0) return true;
  return engine.store.links.children(id).some((child) => chainActive(engine, child, seen));
}

function alreadyStarted(engine: QuestService, key: string): boolean {
  const prior = engine.store.events.bus([START_EVENT], 0).filter((e) => e.key === key);
  if (prior.length === 0) return false;
  const active = prior.some((e) => {
    const id = questId(e.payload);
    return id !== undefined && chainActive(engine, id, new Set());
  });
  if (!active) engine.store.events.remove(START_EVENT, key);
  return active;
}

async function startOne(engine: QuestService, source: string, req: StartRequest): Promise<string | undefined> {
  const key = dedupeKey(req);
  if (key !== undefined && alreadyStarted(engine, key)) return undefined;
  const rt = req.repo === undefined ? undefined : await repoOf(engine, req.repo);
  const id = await engine.requests.start({
    text: req.prompt,
    source,
    ...(rt === undefined ? {} : { repo: rt.id }),
    ...(req.pipeline === undefined ? {} : { pipeline: req.pipeline }),
    facts: req.facts,
    ...(Object.keys(req.labels).length === 0 ? {} : { labels: req.labels }),
  });
  engine.bus.emit(
    START_EVENT,
    { quest: id, pipeline: engine.store.quests.must(id).pipeline, repo: repoNameOf(engine, id) },
    { source, ...(key === undefined ? {} : { key }) },
  );
  return `quest ${id.slice(0, 8)} started on ${repoNameOf(engine, id) ?? "no repo"}`;
}

export async function startQuests(engine: QuestService, source: string, raw: unknown): Promise<StartReport> {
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
