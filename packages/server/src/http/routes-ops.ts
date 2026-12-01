import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { analytics, sessions } from "../app/insights.js";
import { HttpError, targetOf } from "../app/registry-store.js";
import type { QuestService } from "../app/quest-service.js";
import { configJsonSchema, listKeys, readConfig, setKey, writeConfig } from "../app/settings.js";
import { writeConfigYaml } from "../app/config-yaml.js";
import { type FileLog, LEVELS, type LevelName, levelRank } from "../infra/logger.js";
import { scopeQuery, valid } from "./validate.js";

export interface OpsRouteDeps {
  engine: QuestService;
  log?: FileLog | undefined;
  onChange?: (() => void) | undefined;
}

const level = z.enum(LEVELS, { error: (issue) => `bad level ${String(issue.input)}` });
const configBody = z.union([z.object({ raw: z.string() }), z.object({ value: z.unknown() })]);
const keyBody = z.object({
  value: z
    .string({ error: (issue) => (issue.input === undefined ? "value (non-empty string) required" : undefined) })
    .min(1, "value (non-empty string) required"),
});
const logsQuery = z.object({ tail: z.string().optional(), level: z.union([level, z.literal("")]).optional() });
const streamQuery = z.object({ level: z.union([level, z.literal("")]).optional() });
const analyticsQuery = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  groupBy: z.string().optional(),
  repo: z.string().optional(),
});
const sessionsQuery = z.object({
  q: z.string().optional(),
  questId: z.string().optional(),
  repo: z.string().optional(),
  limit: z.string().optional(),
});

function homeOf(engine: QuestService): string {
  const home = engine.home;
  if (home === null) throw new HttpError(503, "no arise home configured");
  return home;
}

function minLevel(v: LevelName | "" | undefined): LevelName {
  return v === undefined || v === "" ? "trace" : v;
}

export function opsRoutes(d: OpsRouteDeps) {
  const { engine } = d;
  return new Hono()
    .get("/config/schema", (c) => c.json(configJsonSchema()))
    .get("/config/approval-policy", (c) => {
      c.header("Cache-Control", "no-store");
      return c.json(engine.config.approvalPolicy());
    })
    .get("/config", valid("query", scopeQuery), (c) => {
      const q = c.req.valid("query");
      return c.json(readConfig(engine, targetOf(engine, q.scope, q.repo)));
    })
    .put("/config", valid("query", scopeQuery), valid("json", configBody), (c) => {
      const q = c.req.valid("query");
      const t = targetOf(engine, q.scope, q.repo);
      const body = c.req.valid("json");
      const r = "raw" in body ? writeConfigYaml(engine, t, body.raw) : writeConfig(engine, t, body.value);
      d.onChange?.();
      return c.json({ ok: true, ...r, config: readConfig(engine, t) });
    })
    .get("/keys", (c) => c.json(listKeys(homeOf(engine))))
    .put("/keys/:name", valid("json", keyBody), (c) => {
      const existed = setKey(homeOf(engine), engine.secrets, c.req.param("name"), c.req.valid("json").value);
      return c.json({ ok: true, name: c.req.param("name"), created: !existed });
    })
    .delete("/keys/:name", (c) => {
      const existed = setKey(homeOf(engine), engine.secrets, c.req.param("name"), null);
      if (!existed) throw new HttpError(404, `no key ${c.req.param("name")}`);
      return c.json({ ok: true, name: c.req.param("name") });
    })
    .get("/logs", valid("query", logsQuery), (c) => {
      if (d.log === undefined) return c.json({ path: null, entries: [] });
      const q = c.req.valid("query");
      const tail = Math.min(Math.max(Number(q.tail ?? 200) || 200, 1), 5000);
      return c.json({ path: d.log.path, entries: d.log.tail(tail, minLevel(q.level)) });
    })
    .get("/logs/stream", valid("query", streamQuery), (c) => {
      const min = minLevel(c.req.valid("query").level);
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
    })
    .get("/analytics", valid("query", analyticsQuery), (c) => c.json(analytics(engine, c.req.valid("query"))))
    .get("/sessions", valid("query", sessionsQuery), (c) => c.json(sessions(engine, c.req.valid("query"))));
}
