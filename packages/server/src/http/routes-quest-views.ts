import { Hono } from "hono";
import { etag } from "hono/etag";
import { z } from "zod";
import type { RuntimeFormsPort, TranscriptPort } from "@arise/sdk/ports";
import type { QuestService } from "../app/quest-service.js";
import { HttpError } from "../app/registry-store.js";
import { listWorktrees, switchWorktree } from "../app/worktrees.js";
import { requiredText, valid } from "./validate.js";

export interface QuestViewDeps {
  engine: QuestService;
  transcript?: TranscriptPort | undefined;
  forms?: RuntimeFormsPort | undefined;
}

const worktreeBody = z.object({ target: requiredText("target"), confirm: z.boolean().optional() });
const replyBody = z.object({ answer: z.record(z.string(), z.unknown()) });

function formError(error: unknown) {
  if (error instanceof Error && "status" in error) {
    switch (error.status) {
      case 400:
      case 404:
      case 409:
      case 503:
        return error.status;
      default:
        return 502;
    }
  }
  return 502;
}

function formRoutes(d: QuestViewDeps) {
  const { engine } = d;
  return new Hono()
    .get("/quests/:id/sessions/:session/forms", async (c) => {
      if (!engine.store.quests.get(c.req.param("id"))) return c.json({ error: "not found" }, 404);
      if (!d.forms) return c.json({ error: "forms unavailable" }, 503);
      c.header("cache-control", "no-store");
      try {
        return c.json({ forms: await d.forms.list(c.req.param("id"), c.req.param("session")) });
      } catch (error) {
        return c.json({ error: "Unable to load runtime questions" }, formError(error));
      }
    })
    .post("/quests/:id/sessions/:session/forms/:form/reply", valid("json", replyBody), async (c) => {
      if (!engine.store.quests.get(c.req.param("id"))) return c.json({ error: "not found" }, 404);
      if (!d.forms) return c.json({ error: "forms unavailable" }, 503);
      try {
        await d.forms.reply({
          questId: c.req.param("id"),
          sessionId: c.req.param("session"),
          formId: c.req.param("form"),
          answer: c.req.valid("json").answer,
        });
        return c.json({ ok: true });
      } catch (error) {
        return c.json({ error: "Unable to answer runtime question" }, formError(error));
      }
    });
}

export function questViewRoutes(d: QuestViewDeps) {
  const { engine } = d;
  return new Hono()
    .route("/", formRoutes(d))
    .get("/quests/:id/transcript", etag(), async (c) => {
      const q = engine.store.quests.get(c.req.param("id"));
      if (!q) return c.json({ error: "not found" }, 404);
      if (d.transcript === undefined) return c.json({ error: "transcript unavailable" }, 503);
      const named = engine.store.stepState.sessions(q.id);
      const known = [q.session_id, ...named.map((s) => s.sessionId)].filter((s): s is string => s !== null);
      c.header("Cache-Control", "private, no-cache");
      try {
        const sessions = (await d.transcript.transcript(q.id, known)).map((session) => {
          const origin = named.find((entry) => entry.sessionId === session.sessionId);
          return origin ? { ...session, sessionName: origin.name, step: origin.step, agent: origin.agent ?? session.agent } : session;
        });
        return c.json({ sessions }, 200);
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
      return c.json({ transitions: engine.queries.timeline(c.req.param("id")), costs: engine.store.costs.list(c.req.param("id")) });
    })
    .get("/quests/:id/steps", (c) => {
      if (!engine.store.quests.get(c.req.param("id"))) throw new HttpError(404, "not found");
      return c.json(engine.queries.steps(c.req.param("id")));
    });
}
