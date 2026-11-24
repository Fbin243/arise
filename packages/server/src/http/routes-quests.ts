import { Hono } from "hono";
import { z } from "zod";
import { SignalSchema } from "@arise/sdk/plugin";
import { legacySignal } from "@arise/core";
import type { ActivityHub } from "../infra/activity.js";
import type { QuestService } from "../app/quest-service.js";
import { optionalText, record, requiredText, valid } from "./validate.js";

export interface QuestRouteDeps {
  engine: QuestService;
  activity: ActivityHub;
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
const stopBody = z.object({ reason: z.string().optional() });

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
    .post("/quests/:id/stop", valid("json", stopBody), async (c) => {
      await quests.stop(c.req.param("id"), c.req.valid("json").reason);
      return c.json({ ok: true });
    })
    .post("/quests/:id/retry", valid("json", retryBody), (c) => {
      quests.restart(c.req.param("id"), { fromStart: c.req.valid("json").fromStart === true });
      return c.json({ ok: true });
    });
}
