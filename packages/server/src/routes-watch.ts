import type { Hono } from "hono";
import { WATCH_ORIGINS, type WatchInstance, type WatchOrigin, type WatchStatus } from "@arise/core";
import type { Engine } from "./engine.js";
import { HttpError } from "./registry-store.js";
import { jsonBody } from "./routes-registry.js";
import { watcherEntries } from "./watch-defs.js";
import { addWatch, watchView } from "./watch-ops.js";

const STATUSES: readonly WatchStatus[] = ["active", "stopped", "expired", "failed"];

function stringMap(v: unknown): Record<string, string> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === "string" ? x : JSON.stringify(x)]));
}

function optionalString(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
}

function originOf(v: unknown): WatchOrigin {
  return WATCH_ORIGINS.find((o) => o === v && o !== "background") ?? "user";
}

function statusOf(v: string | undefined): WatchStatus | undefined {
  if (v === undefined || v === "") return undefined;
  const found = STATUSES.find((s) => s === v);
  if (found === undefined) throw new HttpError(400, `status must be one of ${STATUSES.join(", ")}`);
  return found;
}

function find(engine: Engine, ref: string): WatchInstance {
  const found = engine.watches.records.find(ref);
  if (found === undefined) throw new HttpError(404, `unknown watch ${ref}`);
  return found;
}

export function mountWatches(api: Hono, engine: Engine): void {
  api.get("/watchers", (c) => {
    const items = watcherEntries(engine).map(({ entry, def, repoId, repoName, problems }) => ({
      id: def.id,
      source: entry.source,
      enabled: entry.enabled,
      repoId,
      repoName,
      problems,
      value: {
        id: def.id,
        description: def.description,
        every: def.every,
        ttlMin: def.ttlMin,
        deliver: def.deliver,
        params: def.params,
        background: def.background,
      },
    }));
    return c.json({ items });
  });
  api.get("/watches", (c) => {
    const status = statusOf(c.req.query("status"));
    const questId = optionalString(c.req.query("quest"));
    const watcherId = optionalString(c.req.query("watcher"));
    const items = engine.watches.records.list({
      ...(status === undefined ? {} : { status }),
      ...(questId === undefined ? {} : { questId }),
      ...(watcherId === undefined ? {} : { watcherId }),
    });
    return c.json({ items: items.map((i) => watchView(engine, i)) });
  });
  api.post("/watches", async (c) => {
    const body = await jsonBody(c);
    const watcher = optionalString(body.watcher);
    if (watcher === undefined) throw new HttpError(400, "watcher required");
    const ttl = typeof body.ttlMin === "number" ? body.ttlMin : undefined;
    const quest = optionalString(body.quest);
    const session = optionalString(body.session);
    const every = optionalString(body.every);
    const deliver = Array.isArray(body.deliver) ? body.deliver.filter((x): x is string => typeof x === "string") : undefined;
    const r = addWatch(engine, {
      watcher,
      params: stringMap(body.params),
      origin: originOf(body.origin),
      ...(ttl === undefined ? {} : { ttlMin: ttl }),
      ...(quest === undefined ? {} : { quest }),
      ...(session === undefined ? {} : { session }),
      ...(every === undefined ? {} : { every }),
      ...(deliver === undefined ? {} : { deliver }),
    });
    return c.json({ ok: true, created: r.created, watch: watchView(engine, r.instance) });
  });
  api.get("/watches/:id", (c) => c.json(watchView(engine, find(engine, c.req.param("id")))));
  api.delete("/watches/:id", (c) => {
    const found = find(engine, c.req.param("id"));
    engine.watches.remove(found.id);
    return c.json({ ok: true });
  });
  api.post("/watches/:id/run", async (c) => {
    const found = find(engine, c.req.param("id"));
    if (engine.watches.isRunning(found.id)) throw new HttpError(409, "a run is already in progress");
    const { runId, done } = engine.watches.trigger(found);
    const settled = await Promise.race([done, new Promise<null>((r) => setTimeout(() => r(null), 3000))]);
    return c.json({ ok: true, runId, run: settled ?? engine.watches.records.runs(found.id, 5).find((r) => r.id === runId) ?? null });
  });
  api.post("/watches/:id/resume", async (c) => {
    const found = find(engine, c.req.param("id"));
    const body = await jsonBody(c);
    const ttl = typeof body.ttlMin === "number" ? body.ttlMin : 120;
    const resumed = engine.watches.resume(found.id, Date.now() + ttl * 60_000);
    return c.json({ ok: true, watch: watchView(engine, resumed) });
  });
  api.post("/watches/:id/reset", (c) => {
    const found = find(engine, c.req.param("id"));
    engine.watches.records.resetState(found.id, Date.now());
    return c.json({ ok: true, watch: watchView(engine, engine.watches.records.must(found.id)) });
  });
  api.get("/watches/:id/runs", (c) => {
    const found = find(engine, c.req.param("id"));
    const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 50) || 50, 1), 500);
    return c.json({ id: found.id, runs: engine.watches.records.runs(found.id, limit) });
  });
}
