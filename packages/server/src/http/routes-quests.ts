import { Hono } from "hono";
import { z } from "zod";
import { SignalSchema } from "@arise/sdk/plugin";
import type { TranscriptPort } from "@arise/sdk/ports";
import { legacySignal } from "@arise/core";
import type { ActivityHub } from "../infra/activity.js";
import { listWorktrees, switchWorktree } from "../app/worktrees.js";
import type { QuestService } from "../app/quest-service.js";
import { HttpError } from "../app/registry-store.js";
import { optionalText, record, requiredText, valid } from "./validate.js";

export interface QuestRouteDeps {
  engine: QuestService;
  activity: ActivityHub;
  transcript?: TranscriptPort | undefined;
}

const createBody = z.object({
  prompt: requiredText("prompt"),
  repo: optionalText,
  pipeline: optionalText,
  facts: record.optional(),
  labels: z.record(z.string()).optional(),
});

const decideBody = z.object({ choice: requiredText("choice"), note: z.string().optional() });
const messageBody = z.object({ text: requiredText("text") });
const retryBody = z.object({ fromStart: z.boolean().optional() });
const worktreeBody = z.object({ target: requiredText("target"), confirm: z.boolean().optional() });
const emptyBody = z.object({}).passthrough();

function blank(value: string | undefined): string | undefined {
  return value === undefined || value === "" ? undefined : value;
}

export function questRoutes(d: QuestRouteDeps) {
  const { engine } = d;
  const quests = engine.commands;
  return new Hono()
    .get("/repos", (c) => c.json(engine.store.repos.all()))
    .post("/repos", valid("json", z.object({ path: requiredText("path") })), async (c) => {
      const rt = await engine.connectRepo(c.req.valid("json").path);
      return c.json({ id: rt.id, name: rt.name });
    })
    .get("/quests", (c) => c.json(engine.queries.list()))
    .post("/quests", valid("json", createBody), async (c) => {
      const body = c.req.valid("json");
      const pipeline = blank(body.pipeline);
      const target = engine.config.resolveRepo(blank(body.repo), pipeline);
      const id = await quests.start(target?.id ?? null, body.prompt, {
        ...(body.facts === undefined ? {} : { facts: body.facts }),
        ...(body.labels === undefined ? {} : { labels: body.labels }),
        ...(pipeline === undefined ? {} : { pipeline }),
      });
      return c.json({ id });
    })
    .get("/quests/:id", (c) => {
      const detail = engine.queries.detail(c.req.param("id"));
      return detail ? c.json(detail) : c.json({ error: "not found" }, 404);
    })
    .get("/quests/:id/activity", valid("query", z.object({ limit: z.coerce.number().int().min(1).max(200).optional() })), (c) =>
      c.json(d.activity.recent(c.req.param("id"), c.req.valid("query").limit ?? 100)),
    )
    .post("/quests/:id/signal", valid("json", SignalSchema), async (c) => {
      await quests.signal(c.req.param("id"), c.req.valid("json"));
      return c.json({ ok: true });
    })
    .post("/quests/:id/decide", valid("json", decideBody), async (c) => {
      const { choice, note } = c.req.valid("json");
      await quests.decide(c.req.param("id"), choice, note);
      return c.json({ ok: true });
    })
    .post("/quests/:id/message", valid("json", messageBody), async (c) => {
      await quests.message(c.req.param("id"), c.req.valid("json").text);
      return c.json({ ok: true });
    })
    .post("/quests/:id/approve", async (c) => {
      await quests.signal(c.req.param("id"), legacySignal("approve"));
      return c.json({ ok: true });
    })
    .post("/quests/:id/reject", async (c) => {
      await quests.signal(c.req.param("id"), legacySignal("reject"));
      return c.json({ ok: true });
    })
    .post("/quests/:id/answer", valid("json", messageBody), async (c) => {
      await quests.signal(c.req.param("id"), legacySignal("answer", c.req.valid("json").text));
      return c.json({ ok: true });
    })
    .post("/quests/:id/feedback", valid("json", messageBody), async (c) => {
      await quests.signal(c.req.param("id"), legacySignal("feedback", c.req.valid("json").text));
      return c.json({ ok: true });
    })
    .post("/quests/:id/steer", valid("json", messageBody), async (c) => {
      await quests.message(c.req.param("id"), c.req.valid("json").text);
      return c.json({ ok: true });
    })
    .post("/quests/:id/resume", valid("json", messageBody), (c) => {
      quests.resume(c.req.param("id"), c.req.valid("json").text);
      return c.json({ ok: true });
    })
    .post("/quests/:id/stop", valid("json", emptyBody), async (c) => {
      await quests.stop(c.req.param("id"));
      return c.json({ ok: true });
    })
    .post("/quests/:id/retry", valid("json", retryBody), (c) => {
      quests.restart(c.req.param("id"), { fromStart: c.req.valid("json").fromStart === true });
      return c.json({ ok: true });
    })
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
    .get("/quests/:id/steps", (c) => {
      if (!engine.store.quests.get(c.req.param("id"))) throw new HttpError(404, "not found");
      return c.json(engine.queries.steps(c.req.param("id")));
    });
}
