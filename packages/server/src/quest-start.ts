import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { type StartRequest, startsOf } from "@arise/core";
import type { Engine, RepoRuntime } from "./engine.js";
import { defaultRepo } from "./workspace-repo.js";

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

function alreadyStarted(engine: Engine, key: string): boolean {
  return engine.store.busEvents([START_EVENT], 0).some((e) => e.key === key);
}

async function startOne(engine: Engine, source: string, req: StartRequest): Promise<string | undefined> {
  const key = dedupeKey(req);
  if (key !== undefined && alreadyStarted(engine, key)) return undefined;
  const rt = req.repo === undefined ? defaultRepo(engine) : await repoOf(engine, req.repo);
  const facts = req.pipeline === undefined ? { "intake.mode": "autonomous", ...req.facts } : req.facts;
  const id = await engine.quest(rt.id, req.prompt, { ...(req.pipeline === undefined ? {} : { pipeline: req.pipeline }), facts });
  engine.bus.emit(
    START_EVENT,
    { quest: id, pipeline: engine.store.mustQuest(id).pipeline, repo: rt.name },
    { source, ...(key === undefined ? {} : { key }) },
  );
  return `quest ${id.slice(0, 8)} started on ${rt.name}`;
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
