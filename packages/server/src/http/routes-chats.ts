import { Hono } from "hono";
import { etag } from "hono/etag";
import { z } from "zod";
import type { TranscriptPort } from "@arise/sdk/ports";
import type { QuestService } from "../app/quest-service.js";
import { optionalText, requiredText, valid } from "./validate.js";

export interface ChatRouteDeps {
  engine: QuestService;
  transcript?: TranscriptPort | undefined;
}

const createBody = z.object({ agent: optionalText, text: optionalText, title: optionalText, quest: optionalText });
const sendBody = z.object({ text: requiredText("text") });
const markBody = z.object({ pinned: z.boolean().optional(), done: z.boolean().optional() });
const listQuery = z.object({ quest: z.string().optional() });
const pageQuery = z.object({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

function failure(error: unknown) {
  return { error: error instanceof Error ? error.message : String(error) };
}

export function chatRoutes(d: ChatRouteDeps) {
  const { engine } = d;
  const chats = engine.chats;
  return new Hono()
    .get("/chats", valid("query", listQuery), (c) => c.json({ items: chats.list(c.req.valid("query").quest) }))
    .post("/chats", valid("json", createBody), (c) => {
      const body = c.req.valid("json");
      try {
        return c.json(chats.create({ agent: body.agent, text: body.text, title: body.title, questId: body.quest }), 201);
      } catch (error) {
        return c.json(failure(error), 400);
      }
    })
    .get("/chats/:id", valid("query", pageQuery), (c) => {
      const chat = chats.get(c.req.param("id"));
      if (chat === undefined) return c.json({ error: "not found" }, 404);
      const page = c.req.valid("query");
      return c.json({ chat, messages: chats.messages(chat.id, page.before, page.limit) }, 200);
    })
    .patch("/chats/:id", valid("json", markBody), (c) => {
      const chat = chats.mark(c.req.param("id"), c.req.valid("json"));
      if (chat === undefined) return c.json({ error: "not found" }, 404);
      return c.json(chat, 200);
    })
    .post("/chats/:id/messages", valid("json", sendBody), (c) => {
      if (chats.get(c.req.param("id")) === undefined) return c.json({ error: "not found" }, 404);
      return c.json(chats.send(c.req.param("id"), c.req.valid("json").text), 200);
    })
    .post("/chats/:id/interrupt", async (c) => {
      if (chats.get(c.req.param("id")) === undefined) return c.json({ error: "not found" }, 404);
      return c.json(await chats.interrupt(c.req.param("id")), 200);
    })
    .post("/chats/:id/stop", async (c) => {
      if (chats.get(c.req.param("id")) === undefined) return c.json({ error: "not found" }, 404);
      return c.json(await chats.stop(c.req.param("id")), 200);
    })
    .delete("/chats/:id", async (c) => {
      if (!(await chats.remove(c.req.param("id")))) return c.json({ error: "not found" }, 404);
      return c.json({ ok: true }, 200);
    })
    .get("/chats/:id/transcript", etag(), async (c) => {
      const chat = chats.get(c.req.param("id"));
      if (chat === undefined) return c.json({ error: "not found" }, 404);
      if (d.transcript === undefined) return c.json({ error: "transcript unavailable" }, 503);
      c.header("Cache-Control", "private, no-cache");
      try {
        const known = chat.sessionId === null ? [] : [chat.sessionId];
        return c.json({ sessions: await d.transcript.transcript(chat.id, known) }, 200);
      } catch (error) {
        return c.json(failure(error), 502);
      }
    });
}
