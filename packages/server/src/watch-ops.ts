import { type WatchInstance, type WatchOrigin, resolveEvery, resolveParams } from "@arise/core";
import { BUILTIN_TARGETS } from "@arise/sdk/protocol";
import type { Engine } from "./engine.js";
import { HttpError } from "./registry-store.js";
import { findWatcher } from "./watch-defs.js";

export interface WatchRequest {
  watcher: string;
  params: Record<string, string>;
  ttlMin?: number;
  every?: string;
  quest?: string;
  session?: string;
  deliver?: string[];
  origin: WatchOrigin;
}

function questOf(engine: Engine, ref: string): string {
  const matches = engine.store.quests.all().filter((q) => q.id === ref || q.id.startsWith(ref));
  const only = matches.length === 1 ? matches[0] : undefined;
  if (only === undefined) throw new HttpError(404, matches.length === 0 ? `unknown quest ${ref}` : `ambiguous quest ${ref}`);
  if (only.completed === 1 || only.terminated === 1) throw new HttpError(409, `quest ${ref} has already ended`);
  return only.id;
}

function checkDeliver(engine: Engine, targets: string[]): void {
  for (const t of targets) {
    const known = BUILTIN_TARGETS.includes(t) || [...engine.baseRegistries.notifiers.keys()].includes(t);
    if (!known) throw new HttpError(400, `unknown deliver target ${t}`);
  }
}

export function addWatch(engine: Engine, req: WatchRequest): { instance: WatchInstance; created: boolean } {
  if (req.quest !== undefined && req.session !== undefined) throw new HttpError(400, "bind to a quest or a session, not both");
  const questId = req.quest === undefined ? undefined : questOf(engine, req.quest);
  const found = findWatcher(engine, req.watcher, questId);
  if (found === undefined) throw new HttpError(404, `unknown watcher ${req.watcher}`);
  if (!found.entry.enabled) throw new HttpError(409, `watcher ${req.watcher} is disabled`);
  const def = found.def;
  const params = resolveParams(def, req.params);
  if (!params.ok) throw new HttpError(400, params.error);
  const every = resolveEvery(req.every ?? def.every);
  if (!every.ok) throw new HttpError(400, every.error);
  const ttlMin = req.ttlMin ?? def.ttlMin;
  if (!(ttlMin > 0)) throw new HttpError(400, "ttl must be positive minutes");
  if (req.session !== undefined && req.session.trim() === "") throw new HttpError(400, "session must not be empty");
  if (req.deliver !== undefined) checkDeliver(engine, req.deliver);
  return engine.watches.add({
    watcherId: def.id,
    params: params.params,
    origin: req.origin,
    everyMs: every.ms,
    expiresAt: Date.now() + ttlMin * 60_000,
    ...(questId === undefined ? {} : { questId }),
    ...(req.session === undefined ? {} : { sessionId: req.session.trim() }),
    ...(req.deliver === undefined ? {} : { deliver: req.deliver }),
  });
}

export function watchView(engine: Engine, i: WatchInstance) {
  const last = engine.watches.records.runs(i.id, 1)[0];
  const quest = i.questId === null ? undefined : engine.store.quests.get(i.questId);
  const nextRunAt = i.status === "active" ? (i.lastRunAt ?? Date.now()) + (i.lastRunAt === null ? 0 : i.everyMs) : null;
  return {
    ...i,
    short: i.id.slice(0, 8),
    watcherKnown: findWatcher(engine, i.watcherId, i.questId) !== undefined,
    questTitle: quest?.title ?? null,
    running: engine.watches.isRunning(i.id),
    nextRunAt,
    lastRun: last ?? null,
    health: engine.watches.health(i, Date.now(), engine.baseConfig.recovery.watcherStaleFactor),
  };
}
