import type { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { Engine } from "./engine.js";
import { analytics, schedules, sessions } from "./insights.js";
import { type FileLog, isLevel, type LevelName, levelRank } from "./logger.js";
import { HttpError, targetOf } from "./registry-store.js";
import { jsonBody } from "./routes-registry.js";
import type { Scheduler } from "./scheduler.js";
import { configJsonSchema, listKeys, readConfig, setKey, writeConfig } from "./settings.js";

export interface OpsRouteDeps {
  engine: Engine;
  log?: FileLog;
  scheduler?: Scheduler;
  onChange?: () => void;
}

function homeOf(engine: Engine): string {
  const home = engine.home;
  if (home === null) throw new HttpError(503, "no arise home configured");
  return home;
}

function levelOf(v: string | undefined): LevelName {
  if (v === undefined || v === "") return "trace";
  if (!isLevel(v)) throw new HttpError(400, `bad level ${v}`);
  return v;
}

function mountConfig(api: Hono, d: OpsRouteDeps): void {
  api.get("/config/schema", (c) => c.json(configJsonSchema()));
  api.get("/config", (c) => c.json(readConfig(d.engine, targetOf(d.engine, c.req.query("scope"), c.req.query("repo")))));
  api.put("/config", async (c) => {
    const body = await jsonBody(c);
    const t = targetOf(d.engine, c.req.query("scope"), c.req.query("repo"));
    const r = writeConfig(d.engine, t, body.value);
    d.onChange?.();
    return c.json({ ok: true, ...r, config: readConfig(d.engine, t) });
  });
}

function mountKeys(api: Hono, d: OpsRouteDeps): void {
  api.get("/keys", (c) => c.json(listKeys(homeOf(d.engine))));
  api.put("/keys/:name", async (c) => {
    const body = await jsonBody(c);
    if (typeof body.value !== "string" || body.value === "") throw new HttpError(400, "value (non-empty string) required");
    const existed = setKey(homeOf(d.engine), c.req.param("name"), body.value);
    return c.json({ ok: true, name: c.req.param("name"), created: !existed });
  });
  api.delete("/keys/:name", (c) => {
    const existed = setKey(homeOf(d.engine), c.req.param("name"), null);
    if (!existed) throw new HttpError(404, `no key ${c.req.param("name")}`);
    return c.json({ ok: true, name: c.req.param("name") });
  });
}

function mountLogs(api: Hono, d: OpsRouteDeps): void {
  api.get("/logs", (c) => {
    if (d.log === undefined) return c.json({ path: null, entries: [] });
    const tail = Math.min(Math.max(Number(c.req.query("tail") ?? 200) || 200, 1), 5000);
    return c.json({ path: d.log.path, entries: d.log.tail(tail, levelOf(c.req.query("level"))) });
  });
  api.get("/logs/stream", (c) => {
    const min = levelOf(c.req.query("level"));
    const log = d.log;
    return streamSSE(c, async (stream) => {
      const off = log?.subscribe((e) => {
        if (levelRank(e.level) >= levelRank(min)) void stream.writeSSE({ event: "log", data: JSON.stringify(e) });
      });
      stream.onAbort(() => off?.());
      await stream.writeSSE({ event: "ready", data: "{}" });
      while (!stream.aborted) {
        await stream.sleep(15000);
        await stream.writeSSE({ event: "ping", data: "{}" });
      }
    });
  });
}

export function mountOps(api: Hono, d: OpsRouteDeps): void {
  mountConfig(api, d);
  mountKeys(api, d);
  mountLogs(api, d);
  api.get("/analytics", (c) =>
    c.json(
      analytics(d.engine, { from: c.req.query("from"), to: c.req.query("to"), groupBy: c.req.query("groupBy"), repo: c.req.query("repo") }),
    ),
  );
  api.get("/sessions", (c) =>
    c.json(
      sessions(d.engine, { q: c.req.query("q"), questId: c.req.query("questId"), repo: c.req.query("repo"), limit: c.req.query("limit") }),
    ),
  );
  api.get("/schedules", (c) => c.json(schedules(d.engine, d.scheduler)));
  api.get("/quests/:id/steps", (c) => {
    if (!d.engine.store.quest(c.req.param("id"))) throw new HttpError(404, "not found");
    return c.json(d.engine.steps(c.req.param("id")));
  });
}
