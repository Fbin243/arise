import { Hono } from "hono";
import { etag } from "hono/etag";
import { z } from "zod";
import type { QuestService } from "../app/quest-service.js";
import { revertWorkdir, undoWorkdir, workdirSnapshots } from "../app/workdir-revert.js";
import { workdirChanges, workdirDiff, workdirFile, workdirTree } from "../app/workdir-view.js";
import { valid } from "./validate.js";
import { workdirExtraRoutes } from "./routes-workdir-extra.js";

const SNAPSHOT_ID = /^\d{14}-[0-9a-f]{8}$/;

const pathQuery = z.object({ path: z.string().default("") });
const rangeQuery = z.object({ range: z.string().min(1).optional() });
const fileQuery = z.object({
  path: z.string().min(1),
  rev: z.enum(["work", "head", "base"]).default("work"),
  range: z.string().min(1).optional(),
});
const diffQuery = z.object({
  path: z.string().min(1),
  from: z.string().min(1).optional(),
  context: z.coerce.number().int().min(0).max(50).default(3),
  ws: z.enum(["0", "1"]).default("0"),
  range: z.string().min(1).optional(),
});
const revertBody = z.object({
  files: z
    .array(z.object({ path: z.string().min(1), from: z.string().min(1).nullable().optional() }))
    .min(1)
    .max(500),
  to: z.enum(["head", "base"]),
  hunks: z.array(z.string().min(1)).max(500).optional(),
  context: z.number().int().min(0).max(50).optional(),
  notify: z.boolean().optional(),
  confirm: z.boolean().optional(),
});
const undoBody = z.object({ snapshot: z.string().regex(SNAPSHOT_ID, "invalid snapshot id"), notify: z.boolean().optional() });

export function workdirRoutes(engine: QuestService) {
  return new Hono()
    .route("/", workdirExtraRoutes(engine))
    .get("/quests/:id/workdir/changes", etag(), valid("query", rangeQuery), async (c) => {
      c.header("Cache-Control", "private, no-cache");
      return c.json(await workdirChanges(engine, c.req.param("id"), c.req.valid("query").range), 200);
    })
    .get("/quests/:id/workdir/tree", etag(), valid("query", pathQuery), async (c) => {
      c.header("Cache-Control", "private, no-cache");
      return c.json(await workdirTree(engine, c.req.param("id"), c.req.valid("query").path), 200);
    })
    .get("/quests/:id/workdir/diff", etag(), valid("query", diffQuery), async (c) => {
      const q = c.req.valid("query");
      c.header("Cache-Control", "private, no-cache");
      const patch = await workdirDiff(engine, c.req.param("id"), {
        path: q.path,
        from: q.from ?? null,
        context: q.context,
        ignoreWhitespace: q.ws === "1",
        range: q.range,
      });
      return c.json(patch, 200);
    })
    .get("/quests/:id/workdir/file", etag(), valid("query", fileQuery), async (c) => {
      const q = c.req.valid("query");
      c.header("Cache-Control", "private, no-cache");
      return c.json(await workdirFile(engine, c.req.param("id"), q.path, q), 200);
    })
    .get("/quests/:id/workdir/snapshots", async (c) => c.json({ snapshots: await workdirSnapshots(engine, c.req.param("id")) }, 200))
    .post("/quests/:id/workdir/revert", valid("json", revertBody), async (c) => {
      const outcome = await revertWorkdir(engine, c.req.param("id"), c.req.valid("json"));
      switch (outcome.kind) {
        case "done":
          return c.json({ ok: true, snapshot: outcome.snapshot, paths: outcome.paths }, 200);
        case "busy":
          return c.json({ needsPause: true, error: "pause the quest before restoring files" }, 409);
        case "confirm":
          return c.json({ needsConfirm: true, deletes: outcome.deletes }, 409);
        case "stale":
          return c.json({ stale: true, missing: outcome.missing, error: "the diff changed; reload it" }, 409);
        case "conflict":
          return c.json({ conflict: true, error: outcome.message }, 409);
      }
    })
    .post("/quests/:id/workdir/undo", valid("json", undoBody), async (c) => {
      const body = c.req.valid("json");
      const outcome = await undoWorkdir(engine, c.req.param("id"), body.snapshot, body.notify === true);
      switch (outcome.kind) {
        case "done":
          return c.json({ ok: true, snapshot: outcome.snapshot }, 200);
        case "busy":
          return c.json({ needsPause: true, error: "pause the quest before undoing" }, 409);
        case "conflict":
          return c.json({ conflict: true, error: outcome.message }, 409);
      }
    });
}
