import { Hono } from "hono";
import { z } from "zod";
import type { TranscriptPageErrorCode, TranscriptPageResult, TranscriptPagesPort } from "@arise/sdk/ports";
import type { QuestService } from "../app/quest-service.js";
import { valid } from "./validate.js";

export interface TranscriptPageRouteDeps {
  engine: Pick<QuestService, "store">;
  transcriptPages?: TranscriptPagesPort | undefined;
  ownsSession?: ((questId: string, sessionId: string) => boolean) | undefined;
}

const query = z
  .object({
    sessionId: z.string().min(1).max(256),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    maxBytes: z.coerce.number().int().min(1024).max(262144).default(65536),
    deadlineMs: z.coerce.number().int().min(100).max(5000).default(3000),
    cursor: z.string().min(1).max(4096).optional(),
  })
  .strict();

function status(code: TranscriptPageErrorCode) {
  switch (code) {
    case "transcript_page_unsupported":
      return 501;
    case "transcript_page_invalid_cursor":
      return 400;
    case "transcript_page_too_large":
      return 413;
    case "transcript_page_cancelled":
      return 504;
    case "transcript_page_upstream_error":
      return 502;
  }
}

async function boundedRead(reading: Promise<TranscriptPageResult>, signal: AbortSignal): Promise<TranscriptPageResult> {
  let abort: (() => void) | undefined;
  const cancelled = new Promise<TranscriptPageResult>((resolve) => {
    abort = () => resolve({ ok: false, code: "transcript_page_cancelled", error: "Transcript read cancelled or deadline exceeded" });
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
  try {
    return await Promise.race([reading, cancelled]);
  } finally {
    if (abort !== undefined) signal.removeEventListener("abort", abort);
  }
}

export function transcriptPageRoutes(d: TranscriptPageRouteDeps) {
  return new Hono().get("/quests/:id/transcript-page", valid("query", query), async (c) => {
    c.header("cache-control", "no-store");
    const id = c.req.param("id");
    const quest = d.engine.store.quests.get(id);
    if (!quest) return c.json({ error: "not found" }, 404);
    const input = c.req.valid("query");
    if (quest.session_id !== input.sessionId && d.ownsSession?.(id, input.sessionId) !== true) {
      return c.json({ error: "session not linked to quest" }, 404);
    }
    if (d.transcriptPages === undefined) {
      return c.json(
        {
          error: "Bounded transcript reads unavailable",
          code: "transcript_page_unsupported",
          actionNeeded: "Connect a runtime with the optional transcriptPage capability; legacy transcript reads are not a bounded fallback",
        },
        501,
      );
    }
    const signal = AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(input.deadlineMs)]);
    try {
      const reading = d.transcriptPages.transcriptPage({
        questId: id,
        sessionId: input.sessionId,
        limit: input.limit,
        maxBytes: input.maxBytes,
        cursor: input.cursor,
        signal,
      });
      const result = await boundedRead(reading, signal);
      if (result.ok) return c.json(result.page);
      return c.json(
        {
          error: result.error,
          code: result.code,
          actionNeeded: result.actionNeeded,
          truncated: result.code === "transcript_page_too_large",
          completeness: "unknown",
        },
        status(result.code),
      );
    } catch {
      return c.json(
        { error: "Unable to read bounded transcript page", code: "transcript_page_upstream_error", completeness: "unknown" },
        502,
      );
    }
  });
}
