import { stat } from "node:fs/promises";
import { Hono } from "hono";
import { z } from "zod";
import { SignalSchema } from "@arise/sdk/plugin";
import type { ActivityHub } from "../infra/activity.js";
import type { QuestService } from "../app/quest-service.js";
import { optionalText, record, requiredText, valid } from "./validate.js";
import { askAgent, dialogueResult } from "../app/agent-dialogue.js";
import { requireQuest } from "./quest-guard.js";
import { chatHistory, submitChat } from "../app/step-chat.js";

export interface QuestRouteDeps {
  engine: QuestService;
  activity: ActivityHub;
}

const requestBody = z.object({
  text: requiredText("text"),
  source: requiredText("source"),
  channel: optionalText,
  repo: optionalText,
  labels: z.record(z.string(), z.string()).optional(),
  actor: optionalText,
  pipeline: optionalText,
  mode: z.enum(["interactive", "autonomous"]).optional(),
  facts: record.optional(),
  body: z.unknown().optional(),
  headers: z.record(z.string(), z.string()).optional(),
  query: z.record(z.string(), z.string()).optional(),
  key: optionalText,
});

const decideBody = z.object({ choice: requiredText("choice"), note: z.string().optional() });
const messageBody = z.object({ text: requiredText("text") });
const stopBody = z.object({ reason: z.string().optional() });
const askBody = z.object({
  quest: requiredText("quest"),
  agent: requiredText("agent"),
  message: z.string().trim().min(1).max(16000),
  key: z.string().trim().min(1).max(120),
});

function requestInput(body: z.infer<typeof requestBody>) {
  const { channel, repo, actor, pipeline, key, ...rest } = body;
  return {
    ...rest,
    ...(blank(channel) === undefined ? {} : { channel: blank(channel) }),
    ...(blank(repo) === undefined ? {} : { repo: blank(repo) }),
    ...(blank(actor) === undefined ? {} : { actor: blank(actor) }),
    ...(blank(pipeline) === undefined ? {} : { pipeline: blank(pipeline) }),
    ...(blank(key) === undefined ? {} : { key: blank(key) }),
  };
}

function blank(value: string | undefined): string | undefined {
  return value === undefined || value === "" ? undefined : value;
}

async function repoPathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR")) return false;
    throw error;
  }
}

export function questRoutes(d: QuestRouteDeps) {
  const { engine } = d;
  const quests = engine.commands;
  const guard = requireQuest(engine);
  return new Hono()
    .post("/agents/ask", valid("json", askBody), async (c) => c.json(await askAgent(engine, c.req.valid("json")), 201))
    .get("/agents/ask/:id", (c) => c.json(dialogueResult(engine, c.req.param("id"))))
    .get("/repos", (c) => c.json(engine.store.repos.all()))
    .post("/repos", valid("json", z.object({ path: requiredText("path") })), async (c) => {
      const { path } = c.req.valid("json");
      if (!(await repoPathExists(path))) return c.json({ error: `Repository path does not exist: ${path}` }, 400);
      const rt = await engine.connectRepo(path);
      return c.json({ id: rt.id, name: rt.name });
    })
    .get("/quests", (c) => c.json(engine.queries.list()))
    .get(
      "/quests/:id/chat",
      valid("query", z.object({ step: optionalText, before: z.coerce.number().int().positive().optional() })),
      (c) => {
        const query = c.req.valid("query");
        return c.json(chatHistory(engine, c.req.param("id"), query.step, query.before));
      },
    )
    .post("/quests/:id/chat", valid("json", z.object({ step: optionalText, text: z.string().trim().min(1).max(16000) })), (c) =>
      c.json(submitChat(engine, c.req.param("id"), c.req.valid("json")), 202),
    )
    .post("/quests/:id/chat/apply", valid("json", z.object({ step: optionalText })), (c) =>
      c.json(submitChat(engine, c.req.param("id"), { ...c.req.valid("json"), text: "", apply: true }), 202),
    )
    .post("/requests", valid("json", requestBody), async (c) => {
      const outcome = await engine.requests.submit(requestInput(c.req.valid("json")));
      if (!outcome.ok) return c.json({ error: outcome.error, suggestions: outcome.suggestions, problems: outcome.problems }, 422);
      return c.json({ id: outcome.id, pipeline: outcome.pipeline, route: outcome.route }, outcome.duplicate ? 200 : 201);
    })
    .post("/routes/test", valid("json", requestBody), async (c) => {
      const preview = await engine.requests.preview(requestInput(c.req.valid("json")));
      return c.json(preview);
    })
    .get("/routes", valid("query", z.object({ repo: optionalText })), (c) =>
      c.json(engine.requests.routes(blank(c.req.valid("query").repo))),
    )
    .get("/quests/:id", (c) => {
      const detail = engine.queries.detail(c.req.param("id"));
      if (detail?.runtimeForms !== undefined) c.header("Cache-Control", "no-store");
      return detail ? c.json(detail) : c.json({ error: "not found" }, 404);
    })
    .get("/quests/:id/steps/:step/output", (c) => {
      c.header("Cache-Control", "no-store");
      const id = c.req.param("id");
      const step = engine.store.steps.list(id).find((row) => row.step_id === c.req.param("step"));
      if (step?.output_file === null || step === undefined) return c.json({ error: "output file not recorded" }, 404);
      try {
        const text = engine.life.outputFiles.read(id, step.output_file);
        return c.json({ text, reference: step.output_file });
      } catch (error) {
        const missing = error instanceof Error && "code" in error && error.code === "ENOENT";
        return c.json({ error: missing ? "output file missing" : "output file unavailable" }, missing ? 404 : 403);
      }
    })
    .get("/quests/:id/activity", valid("query", z.object({ limit: z.coerce.number().int().min(1).max(200).optional() })), (c) => {
      const id = c.req.param("id");
      if (engine.store.quests.get(id) === undefined) return c.json({ error: "quest not found", code: "QUEST_NOT_FOUND" }, 404);
      return c.json(d.activity.recent(id, c.req.valid("query").limit ?? 100));
    })
    .post("/quests/:id/signal", valid("json", SignalSchema), async (c) => {
      await quests.signal(c.req.param("id"), c.req.valid("json"));
      return c.json({ ok: true });
    })
    .post("/quests/:id/decide", valid("json", decideBody), guard, async (c) => {
      const id = c.req.param("id");
      if (engine.store.quests.must(id).completed !== 0) {
        return c.json({ error: "Quest is already complete and no longer awaiting approval." }, 409);
      }
      const { choice, note } = c.req.valid("json");
      await quests.decide(id, choice, note);
      return c.json({ ok: true });
    })
    .post("/quests/:id/message", valid("json", messageBody), guard, async (c) => {
      await quests.message(c.req.param("id"), c.req.valid("json").text);
      return c.json({ ok: true });
    })
    .post("/quests/:id/stop", valid("json", stopBody), guard, async (c) => {
      await quests.stop(c.req.param("id"), c.req.valid("json").reason);
      return c.json({ ok: true });
    });
}
