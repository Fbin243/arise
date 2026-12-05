import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { analytics, sessions } from "../app/insights.js";
import { HttpError, targetOf } from "../app/registry-store.js";
import type { QuestService } from "../app/quest-service.js";
import { configJsonSchema, listKeys, readConfig, setKey, writeConfig } from "../app/settings.js";
import { writeConfigYaml } from "../app/config-yaml.js";
import { type FileLog, LEVELS, type LevelName, type PositionedLogEntry, levelRank } from "../infra/logger.js";
import { scopeQuery, valid } from "./validate.js";

export interface OpsRouteDeps {
  engine: QuestService;
  log?: FileLog | undefined;
  onChange?: (() => void) | undefined;
}

const level = z.enum(LEVELS, { error: (issue) => `bad level ${String(issue.input)}` });
const configBody = z.union(
  [
    z.object({ raw: z.string(), value: z.never().optional(), expectedRevision: z.string().optional() }),
    z.object({ raw: z.never().optional(), value: z.unknown() }),
  ],
  { error: "Provide exactly one of raw or value" },
);
const keyBody = z.object({
  value: z
    .string({ error: (issue) => (issue.input === undefined ? "value (non-empty string) required" : undefined) })
    .min(1, "value (non-empty string) required"),
});
const streamQuery = z.object({ level: z.union([level, z.literal("")]).optional(), cursor: z.string().optional() });
const logsQuery = streamQuery.omit({ cursor: true }).extend({ tail: z.string().optional(), replay: z.literal("1").optional() });
const REPLAY_LIMIT = 1000;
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

function logFrame(entry: PositionedLogEntry, positioned: boolean): string {
  const { id, ...legacy } = entry;
  const eventId = positioned ? `id: ${id}\n` : "";
  return `event: log\ndata: ${JSON.stringify(positioned ? entry : legacy)}\n${eventId}\n`;
}

function logRoutes(log: FileLog | undefined) {
  return new Hono()
    .get("/logs", valid("query", logsQuery), (c) => {
      const q = c.req.valid("query");
      const tail = Math.min(Math.max(Number(q.tail ?? 200) || 200, 1), 5000);
      const path = log?.path ?? null;
      const min = minLevel(q.level);
      const snapshot =
        q.replay === undefined ? undefined : (log?.snapshot(Math.min(tail, REPLAY_LIMIT), min) ?? { cursor: "0", entries: [] });
      return c.json({ path, entries: snapshot?.entries ?? log?.tail(tail, min) ?? [], cursor: snapshot?.cursor });
    })
    .get("/logs/stream", valid("query", streamQuery), (c) => {
      const q = c.req.valid("query");
      const rank = levelRank(minLevel(q.level));
      const cursor = q.cursor === undefined ? undefined : c.req.header("Last-Event-ID") || q.cursor;
      return streamSSE(c, (stream) => {
        const snapshot = cursor === undefined ? undefined : log?.snapshot(REPLAY_LIMIT, minLevel(q.level), cursor);
        const off = log?.subscribe((entry) => {
          if (levelRank(entry.level) >= rank) void stream.write(logFrame(entry, cursor !== undefined));
        });
        for (const entry of snapshot?.entries ?? []) void stream.write(logFrame(entry, true));
        const checkpoint = snapshot === undefined ? "" : `id: ${snapshot.cursor}\n`;
        void stream.write(`event: ready\ndata: {}\n${checkpoint}\n`);
        return new Promise<void>((resolve) => {
          const ping = setInterval(() => {
            void stream.writeSSE({ event: "ping", data: "{}" });
          }, 15000);
          stream.onAbort(() => {
            clearInterval(ping);
            off?.();
            resolve();
          });
        });
      });
    });
}

export function opsRoutes(d: OpsRouteDeps) {
  const { engine } = d;
  return new Hono()
    .get("/config/schema", (c) => c.json(configJsonSchema()))
    .get("/config", valid("query", scopeQuery), (c) => {
      const q = c.req.valid("query");
      return c.json(readConfig(engine, targetOf(engine, q.scope, q.repo)));
    })
    .put("/config", valid("query", scopeQuery), valid("json", configBody), (c) => {
      const q = c.req.valid("query");
      const t = targetOf(engine, q.scope, q.repo);
      const body = c.req.valid("json");
      const r = body.raw !== undefined ? writeConfigYaml(engine, t, body.raw, body.expectedRevision) : writeConfig(engine, t, body.value);
      if ("currentRevision" in r) {
        return c.json({ error: "Config YAML changed on disk", code: "config_conflict", currentRevision: r.currentRevision } as const, 409);
      }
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
    .route("/", logRoutes(d.log))
    .get("/analytics", valid("query", analyticsQuery), (c) => c.json(analytics(engine, c.req.valid("query"))))
    .get("/sessions", valid("query", sessionsQuery), (c) => c.json(sessions(engine, c.req.valid("query"))));
}
