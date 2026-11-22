import { Hono } from "hono";
import { z } from "zod";
import type { TranscriptPort } from "@arise/sdk/ports";
import type { QuestService } from "../app/quest-service.js";
import { HttpError } from "../app/registry-store.js";
import { listWorktrees, switchWorktree } from "../app/worktrees.js";
import { requiredText, valid } from "./validate.js";

export interface QuestViewDeps {
  engine: QuestService;
  transcript?: TranscriptPort | undefined;
}

const worktreeBody = z.object({ target: requiredText("target"), confirm: z.boolean().optional() });

export function questViewRoutes(d: QuestViewDeps) {
  const { engine } = d;
  return new Hono()
    .get("/quests/:id/transcript", async (c) => {
      const q = engine.store.quests.get(c.req.param("id"));
      if (!q) return c.json({ error: "not found" }, 404);
      if (d.transcript === undefined) return c.json({ error: "transcript unavailable" }, 503);
      const named = engine.store.stepState.sessions(q.id).map((s) => s.sessionId);
      const known = [q.session_id, ...named].filter((s): s is string => s !== null);
      try {
        return c.json({ sessions: await d.transcript.transcript(q.id, known) }, 200);
      } catch (e) {
        return c.json({ error: e instanceof Error ? e.message : String(e) }, 502);
      }
    })
    .get("/quests/:id/worktrees", async (c) => c.json(await listWorktrees(engine, c.req.param("id"))))
    .post("/quests/:id/worktree", valid("json", worktreeBody), async (c) => {
      const body = c.req.valid("json");
      const plan = await switchWorktree(engine, c.req.param("id"), body.target, body.confirm === true);
      switch (plan.kind) {
        case "confirm":
          return c.json({ needsConfirm: true, reasons: plan.reasons }, 409);
        case "refuse":
          return c.json({ error: plan.reason }, 422);
        case "switch":
          return c.json({ ok: true, worktree: plan.dir, branch: plan.branch }, 200);
      }
    })
    .get("/quests/:id/timeline", (c) => {
      if (!engine.store.quests.get(c.req.param("id"))) throw new HttpError(404, "not found");
      return c.json({ transitions: engine.queries.timeline(c.req.param("id")) });
    })
    .get("/quests/:id/steps", (c) => {
      if (!engine.store.quests.get(c.req.param("id"))) throw new HttpError(404, "not found");
      return c.json(engine.queries.steps(c.req.param("id")));
    });
}
