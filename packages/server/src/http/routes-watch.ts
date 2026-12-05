import { Hono } from "hono";
import { z } from "zod";
import { WATCH_ORIGINS, type WatchInstance, type WatchOrigin } from "@arise/core";
import type { QuestService } from "../app/quest-service.js";
import { HttpError } from "../app/registry-store.js";
import { watcherEntries } from "../app/watch-defs.js";
import { addWatch, watchView } from "../app/watch-ops.js";
import { requiredText, valid } from "./validate.js";

const userOrigins = WATCH_ORIGINS.filter((o): o is Exclude<WatchOrigin, "background"> => o !== "background");

const listQuery = z.object({
  status: z
    .enum(["active", "stopped", "expired", "failed"], {
      error: () => "status must be one of active, stopped, expired, failed",
    })
    .optional(),
  quest: z.string().optional(),
  watcher: z.string().optional(),
});

const addBody = z.object({
  watcher: requiredText("watcher"),
  params: z.record(z.string(), z.unknown()).optional(),
  origin: z.string().optional(),
  ttlMin: z.number().optional(),
  quest: z.string().optional(),
  session: z.string().optional(),
  every: z.string().optional(),
  deliver: z.array(z.unknown()).optional(),
});

const resumeBody = z.object({ ttlMin: z.number().positive("ttlMin must be positive minutes").optional() });

function stringMap(v: Record<string, unknown> | undefined): Record<string, string> {
  return Object.fromEntries(Object.entries(v ?? {}).map(([k, x]) => [k, typeof x === "string" ? x : JSON.stringify(x)]));
}

function present(v: string | undefined): string | undefined {
  return v !== undefined && v.trim() !== "" ? v.trim() : undefined;
}

function originOf(v: string | undefined): Exclude<WatchOrigin, "background"> {
  return userOrigins.find((o) => o === v) ?? "user";
}

function find(engine: QuestService, ref: string): WatchInstance {
  const found = engine.automation.watches.records.find(ref);
  if (found === undefined) throw new HttpError(404, `unknown watch ${ref}`);
  return found;
}

const WAIT_MS = 3000;

export function watchRoutes(engine: QuestService) {
  const watches = engine.automation.watches;
  return new Hono()
    .get("/watchers", (c) => {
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
    })
    .get("/watches", valid("query", listQuery), (c) => {
      const q = c.req.valid("query");
      const questId = present(q.quest);
      const watcherId = present(q.watcher);
      const items = watches.records.list({
        ...(q.status === undefined ? {} : { status: q.status }),
        ...(questId === undefined ? {} : { questId }),
        ...(watcherId === undefined ? {} : { watcherId }),
      });
      return c.json({ items: items.map((i) => watchView(engine, i)) });
    })
    .post("/watches", valid("json", addBody), (c) => {
      const body = c.req.valid("json");
      const quest = present(body.quest);
      const session = present(body.session);
      const every = present(body.every);
      const deliver = body.deliver?.filter((x): x is string => typeof x === "string");
      const r = addWatch(engine, {
        watcher: body.watcher,
        params: stringMap(body.params),
        origin: originOf(body.origin),
        ...(body.ttlMin === undefined ? {} : { ttlMin: body.ttlMin }),
        ...(quest === undefined ? {} : { quest }),
        ...(session === undefined ? {} : { session }),
        ...(every === undefined ? {} : { every }),
        ...(deliver === undefined ? {} : { deliver }),
      });
      return c.json({ ok: true, created: r.created, watch: watchView(engine, r.instance) });
    })
    .get("/watches/:id", (c) => c.json(watchView(engine, find(engine, c.req.param("id")))))
    .delete("/watches/:id", (c) => {
      watches.remove(find(engine, c.req.param("id")).id);
      return c.json({ ok: true });
    })
    .post("/watches/:id/run", async (c) => {
      const found = find(engine, c.req.param("id"));
      if (watches.isRunning(found.id)) throw new HttpError(409, "a run is already in progress");
      const { runId, done } = watches.trigger(found);
      const settled = await Promise.race([done, new Promise<null>((r) => setTimeout(() => r(null), WAIT_MS))]);
      return c.json({ ok: true, runId, run: settled ?? watches.records.runs(found.id, 5).find((r) => r.id === runId) ?? null });
    })
    .post("/watches/:id/resume", valid("json", resumeBody), (c) => {
      const found = find(engine, c.req.param("id"));
      const ttl = c.req.valid("json").ttlMin ?? 120;
      return c.json({ ok: true, watch: watchView(engine, watches.resume(found.id, Date.now() + ttl * 60_000)) });
    })
    .post("/watches/:id/reset", (c) => {
      const found = find(engine, c.req.param("id"));
      watches.records.resetState(found.id, Date.now());
      return c.json({ ok: true, watch: watchView(engine, watches.records.must(found.id)) });
    })
    .get("/watches/:id/runs", valid("query", z.object({ limit: z.string().optional() })), (c) => {
      const found = find(engine, c.req.param("id"));
      const limit = Math.min(Math.max(Number(c.req.valid("query").limit ?? 50) || 50, 1), 500);
      return c.json({ id: found.id, runs: watches.records.runs(found.id, limit) });
    });
}
