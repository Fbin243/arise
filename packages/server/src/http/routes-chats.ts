import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { etag } from "hono/etag";
import { z } from "zod";
import type { TranscriptPort } from "@arise/sdk/ports";
import type { QuestService } from "../app/quest-service.js";
import { CHAT_FILE_LIMITS, ChatFileError, isFileId, isInlineImage } from "../app/chat-files.js";
import { optionalText, requiredText, valid } from "./validate.js";

export interface ChatRouteDeps {
  engine: QuestService;
  transcript?: TranscriptPort | undefined;
}

const markBody = z.object({ pinned: z.boolean().optional(), done: z.boolean().optional() });
const fileBody = z.object({ name: requiredText("file name").max(255), mime: z.string().max(255).optional(), data: z.string() });
const files = z.array(fileBody).max(CHAT_FILE_LIMITS.count, `attach at most ${CHAT_FILE_LIMITS.count} files per message`).optional();
const createBody = z.object({ agent: optionalText, text: optionalText, title: optionalText, quest: optionalText, files });
const sendBody = z
  .object({ text: optionalText, files })
  .refine((body) => (body.text ?? "") !== "" || (body.files?.length ?? 0) > 0, { message: "text required", path: ["text"] });
const MAX_BODY = Math.ceil(CHAT_FILE_LIMITS.total / 3) * 4 + 1_048_576;
const limited = () =>
  bodyLimit({ maxSize: MAX_BODY, onError: (c) => c.json({ error: "attached files exceed the request size limit" }, 413) });
const listQuery = z.object({ quest: z.string().optional() });
const pageQuery = z.object({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

function failure(error: unknown) {
  return { error: error instanceof Error ? error.message : String(error) };
}

function rejected(error: unknown): 400 | 413 {
  return error instanceof ChatFileError && error.tooLarge ? 413 : 400;
}

function disposition(name: string, inline: boolean): string {
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

export function chatRoutes(d: ChatRouteDeps) {
  const { engine } = d;
  const chats = engine.chats;
  return new Hono()
    .get("/chats", valid("query", listQuery), (c) => c.json({ items: chats.list(c.req.valid("query").quest) }))
    .post("/chats", limited(), valid("json", createBody), (c) => {
      const body = c.req.valid("json");
      try {
        return c.json(chats.create({ agent: body.agent, text: body.text, title: body.title, questId: body.quest, files: body.files }), 201);
      } catch (error) {
        return c.json(failure(error), rejected(error));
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
    .post("/chats/:id/messages", limited(), valid("json", sendBody), (c) => {
      if (chats.get(c.req.param("id")) === undefined) return c.json({ error: "not found" }, 404);
      const body = c.req.valid("json");
      try {
        return c.json(chats.send(c.req.param("id"), body.text ?? "", body.files), 200);
      } catch (error) {
        if (!(error instanceof ChatFileError)) throw error;
        return c.json(failure(error), rejected(error));
      }
    })
    .get("/chats/:id/files/:file", async (c) => {
      const id = c.req.param("id");
      const fileId = c.req.param("file");
      const file = isFileId(fileId) ? engine.store.chats.files(id).find((item) => item.id === fileId) : undefined;
      if (file === undefined) return c.json({ error: "not found" }, 404);
      const blob = Bun.file(chats.files.pathOf(id, file));
      if (!(await blob.exists())) return c.json({ error: "not found" }, 404);
      const inline = isInlineImage(file.mime);
      c.header("Content-Type", inline ? file.mime : "application/octet-stream");
      c.header("Content-Disposition", disposition(file.name, inline));
      c.header("X-Content-Type-Options", "nosniff");
      c.header("Cache-Control", "private, max-age=86400, immutable");
      return c.body(await blob.arrayBuffer(), 200);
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
